/**
 * Public HTTP surface for the cafe site.
 *
 * bstage's Nginx forwards /cafe/ and a small set of root paths here (see apps/cafe/app.json).
 * Everything else is decided in this process:
 *   /cafe                   permanent redirect to /cafe/ (Nginx does this in the full image)
 *   /cafe/**                the built site (base path /cafe/), with SPA fallback
 *   /api/**, /files/**      reverse proxy to the compiled API on the loopback port
 *   /health                 container health check answered by the compiled API
 *   /sitemap.xml            rewritten to the API's live sitemap
 *   /<number>.txt           rewritten to the API's verification files
 *   /downloads/**, robots.txt, apple-touch-icon.png, kvn-push-sw.js   files from the site root
 *
 * Origins baked into the exported build (and used by the API when PUBLIC_URL is not configured)
 * are rewritten to the origin of the current request while text responses are passed through.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { BASE_PATH, PLACEHOLDER_ORIGINS, SLUG } from './config.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

/** Files served straight from the site root, outside /cafe/ — the paths the export used. */
const ROOT_FILES = /^(?:\/downloads\/|\/robots\.txt$|\/apple-touch-icon\.png$|\/kvn-push-sw\.js$|\/favicon\.ico$|\/manifest\.webmanifest$)/;
const isTextual = (path) => ['.html', '.xml', '.txt', '.json', '.js', '.css', '.svg'].includes(extname(path));

export function requestOrigin(request) {
  const forwarded = String(request.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const host = String(request.headers['x-forwarded-host'] ?? request.headers.host ?? 'localhost').split(',')[0].trim();
  const proto = forwarded || (host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export function rewriteOrigins(text, origin) {
  let out = text;
  for (const placeholder of PLACEHOLDER_ORIGINS) out = out.split(placeholder).join(origin);
  return out;
}

function sendStatic(request, response, file, { fallback = false } = {}) {
  const extension = extname(file).toLowerCase();
  const type = MIME[extension] ?? 'application/octet-stream';
  const immutable = /\/assets\//.test(request.url) || extension === '.apk';
  const headers = {
    'Content-Type': type,
    'Cache-Control': fallback || !immutable ? 'no-cache' : 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (isTextual(file) && statSync(file).size < 2_000_000) {
    const body = rewriteOrigins(readFileSync(file, 'utf8'), requestOrigin(request));
    response.writeHead(200, { ...headers, 'Content-Length': Buffer.byteLength(body) });
    response.end(request.method === 'HEAD' ? undefined : body);
    return;
  }
  const { size } = statSync(file);
  response.writeHead(200, { ...headers, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
  if (request.method === 'HEAD') { response.end(); return; }
  createReadStream(file).pipe(response);
}

function proxy(request, response, config, targetPath, log) {
  const origin = requestOrigin(request);
  const upstream = httpRequest({
    host: '127.0.0.1',
    port: config.apiPort,
    method: request.method,
    path: targetPath,
    headers: { ...request.headers, host: `127.0.0.1:${config.apiPort}`, 'x-forwarded-proto': origin.split('://')[0], 'x-forwarded-host': origin.split('://')[1] },
  }, (up) => {
    const type = String(up.headers['content-type'] ?? '');
    const textual = /(?:json|xml|html|text|javascript)/i.test(type);
    const headers = { ...up.headers };
    if (!textual) {
      response.writeHead(up.statusCode ?? 502, headers);
      up.pipe(response);
      return;
    }
    const chunks = [];
    up.on('data', (chunk) => chunks.push(chunk));
    up.on('end', () => {
      const body = rewriteOrigins(Buffer.concat(chunks).toString('utf8'), origin);
      delete headers['content-length'];
      response.writeHead(up.statusCode ?? 502, { ...headers, 'Content-Length': Buffer.byteLength(body) });
      response.end(body);
    });
  });
  upstream.on('error', (error) => {
    log(`api proxy failed: ${error.message}`);
    if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: { code: 'upstream_unavailable', message: 'The site API is not responding' } }));
  });
  request.pipe(upstream);
}

/** Resolves a request path to a file under the site directory, or null. */
function siteFile(config, requestPath) {
  const underBase = requestPath === BASE_PATH || requestPath.startsWith(`${BASE_PATH}/`);
  const relative = underBase ? requestPath.slice(BASE_PATH.length) : requestPath;
  if (relative.includes('..')) return null;
  const clean = normalize(relative).replace(/^([/\\])+/, '');
  const candidate = resolve(join(config.siteDir, clean));
  if (!candidate.startsWith(resolve(config.siteDir) + sep) && resolve(config.siteDir) !== candidate) return null;
  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    const index = join(candidate, 'index.html');
    return existsSync(index) ? index : null;
  }
  return existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
}

export function createAppServer(config, log) {
  return createServer((request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      const pathname = url.pathname;

      // bstage's Nginx 308s /cafe to /cafe/ before this process sees it; repeat the redirect here so
      // the standalone container (and any client that reaches the app directly) behaves the same.
      if (pathname === BASE_PATH) {
        response.writeHead(308, { Location: `${BASE_PATH}/${url.search}` });
        return response.end();
      }
      if (pathname.startsWith('/api/') || pathname === '/api' || pathname.startsWith('/files/')) {
        return proxy(request, response, config, request.url, log);
      }
      if (pathname === '/health' || pathname === `${BASE_PATH}/health`) {
        return proxy(request, response, config, '/health', log);
      }
      if (pathname === '/sitemap.xml' || pathname === `${BASE_PATH}/sitemap.xml`) {
        return proxy(request, response, config, `/api/v1/public/sites/${SLUG}/sitemap.xml${url.search}`, log);
      }
      if (/^\/\d{1,30}\.txt$/.test(pathname)) {
        return proxy(request, response, config, `/api/v1/public/sites/${SLUG}/verification-files${pathname}`, log);
      }

      if (ROOT_FILES.test(pathname) || pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`)) {
        const direct = siteFile(config, pathname);
        if (direct) return sendStatic(request, response, direct, { fallback: !/\/index\.html$/.test(direct) && pathname.includes('.') === false });
        // SPA fallback: unknown paths without an extension render the site shell.
        if (!pathname.includes('.')) {
          const shell = join(config.siteDir, 'index.html');
          if (existsSync(shell)) return sendStatic(request, response, shell, { fallback: true });
        }
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return response.end('Not found');
      }

      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return response.end('Not found');
    } catch (error) {
      log(`request failed: ${error.message}`);
      if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'internal_error', message: 'Request failed' } }));
    }
  });
}
