// Nginx serves HTTP on port 80; this process supervises the configured apps.
import { spawn } from 'node:child_process';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const ROUTE = /^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/;
const EXACT_PATH = /^\/[a-zA-Z0-9_.-]+$/;
const apps = [];
for (const name of await readdir(join(root, 'apps'))) {
  const configPath = join(root, 'apps', name, 'app.json');
  let config;
  try { config = JSON.parse(await readFile(configPath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  if (!ROUTE.test(config.route)
      || !Number.isInteger(config.port) || config.port < 1024 || config.port > 65535
      || !['node', 'python'].includes(config.runtime || 'node')) {
    throw Error('Invalid route or port for ' + name);
  }
  if (apps.some(app => app.port === config.port || app.route === config.route)) throw Error('Duplicate route or port: ' + name);
  apps.push({ ...config, name, dir: join(root, 'apps', name, 'app') });
}
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const template = await readFile(join(root, 'index.html'), 'utf8');
const cards = apps.map(app => '<a class="card" href="' + escapeHtml(app.route + '/') + '"><h2>' + escapeHtml(app.title || app.name.replace(/-/g, ' ')) + '</h2><code>' + escapeHtml(app.route + '/') + '</code><span class="open">Open application</span></a>').join('\n');
await writeFile('/usr/share/nginx/html/index.html', template.replace('<!-- APP_LINKS -->', cards));

/**
 * One Nginx location. `route` may be an exact match, a `^~` prefix or a regex. The requested
 * path is forwarded unchanged, unless the app asked for its own route prefix to be stripped.
 */
function proxyLocation(app, matcher, { strip = false } = {}) {
  const target = `http://127.0.0.1:${app.port}${strip ? '/' : ''}`;
  return `  location ${matcher} {
    proxy_pass ${target};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 300s;
  }`;
}

// Every generated location is unique, so a bad app.json fails the container immediately instead
// of letting Nginx reject a duplicate and serve nothing.
const claimed = new Map();
function claim(matcher, app) {
  const owner = claimed.get(matcher);
  if (owner && owner !== app.name) throw Error(`Nginx location ${matcher} is configured by both ${owner} and ${app.name}`);
  claimed.set(matcher, app.name);
}
for (const app of apps) {
  claim(`= ${app.route}`, app);
  claim(`^~ ${app.route}/`, app);
}

const locations = [];
for (const app of apps) {
  locations.push(`  location = ${app.route} { return 308 ${app.route}/; }`);
  locations.push(proxyLocation(app, `^~ ${app.route}/`, { strip: app.strip_prefix !== false }));
}

// Extra locations outside the app's own route: a site under /cafe/ still owns the origin paths it
// serves (API, uploaded files, downloads, sitemap, icons and verification files).
for (const app of apps) {
  for (const entry of app.extra_routes ?? []) {
    if (entry.prefix) {
      if (!ROUTE.test(entry.prefix)) throw Error(`Invalid extra route prefix for ${app.name}: ${entry.prefix}`);
      claim(`= ${entry.prefix}`, app);
      claim(`^~ ${entry.prefix}/`, app);
      locations.push(proxyLocation(app, `= ${entry.prefix}`));
      locations.push(proxyLocation(app, `^~ ${entry.prefix}/`));
    } else if (entry.exact) {
      if (!EXACT_PATH.test(entry.exact)) throw Error(`Invalid extra route path for ${app.name}: ${entry.exact}`);
      claim(`= ${entry.exact}`, app);
      locations.push(proxyLocation(app, `= ${entry.exact}`));
    } else if (entry.regex) {
      try { new RegExp(entry.regex); } catch { throw Error(`Invalid extra route regex for ${app.name}: ${entry.regex}`); }
      claim(`~ ${entry.regex}`, app);
      locations.push(proxyLocation(app, `~ ${entry.regex}`));
    } else {
      throw Error(`Invalid extra route for ${app.name}: expected prefix, exact or regex`);
    }
  }
}
await writeFile('/etc/nginx/conf.d/default.conf', `server {
  listen 80;
  server_name _;
  root /usr/share/nginx/html;
  index index.html;
  location / { try_files $uri $uri/ =404; }
${locations.join('\n')}
}\n`);

const children = new Set();
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => { for (const child of children) child.kill('SIGKILL'); process.exit(code); }, 5000).unref();
}
function runApp(app) {
  if (stopping) return;
  const env = app.environment;
  const command = app.runtime === 'python' ? 'python3.13' : process.execPath;
  const args = app.runtime === 'python'
    ? ['-m', 'uvicorn', app.entry, '--host', '127.0.0.1', '--port', String(app.port)]
    : [app.entry || 'server.js'];
  const child = spawn(command, args, { cwd: app.dir, env, stdio: 'inherit' });
  children.add(child);
  child.on('error', error => console.error('[' + app.name + '] spawn failed: ' + error.code));
  child.on('close', () => { children.delete(child); if (!stopping) setTimeout(() => runApp(app), 2000); });
}

/** The child environment: fixed values plus the app's prefixed allowlist. Missing required keys fail before Nginx starts. */
function appEnvironment(app) {
  const env = { PATH: process.env.PATH, HOME: app.data_dir, TMPDIR: '/tmp', NODE_ENV: 'production', PORT: String(app.port), BASE_URL: app.route, DATA_DIR: app.data_dir };
  for (const key of app.env_allowlist || []) {
    const value = process.env[(app.env_prefix || '') + key];
    if (value !== undefined) env[key] = value;
  }
  for (const key of app.required_env || []) {
    if (!process.env[(app.env_prefix || '') + key]) throw Error('Missing required environment variable for ' + app.name + ': ' + key);
  }
  return env;
}

for (const app of apps) app.environment = appEnvironment(app);

const nginx = spawn('/usr/sbin/nginx', ['-g', 'daemon off;'], { stdio: 'inherit' });
children.add(nginx);
nginx.on('error', error => { console.error('Nginx failed: ' + error.code); stop(1); });
nginx.on('exit', () => { children.delete(nginx); if (!stopping) stop(1); });
for (const app of apps) runApp(app);
process.on('SIGTERM', () => stop());
process.on('SIGINT', () => stop());
