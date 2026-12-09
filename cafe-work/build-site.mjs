/**
 * Rebuilds the cafe web bundle for the shared container: the site-builder web app compiled with the
 * `/cafe` base path, then prerendered against a running cafe API.
 *
 * The three files in `cafe-work/web-overrides/apps/web` are the only site-builder sources this
 * delivery changes: router basenames in `src/lib/preferences.tsx` and `src/app/AppRoot.tsx`, and the
 * forwarded-host handling in `scripts/prerender.mjs`. Everything else comes from the checkout.
 *
 * Usage:
 *   node cafe-work/build-site.mjs --api http://127.0.0.1:18080 [--package]
 *
 * Flags:
 *   --source <dir>        site-builder checkout (default E:/Projects/bonshad/site-builder)
 *   --api <url>           base URL of a running cafe site server used for prerender
 *   --site <slug>         tenants slug (default cafe-mohammad)
 *   --site-url <url>      canonical origin written into the HTML (default http://sb-site-url.invalid/cafe)
 *   --prerender-host      forwarded host for prerender requests (default sb-site-url.invalid)
 *   --prerender-proto     forwarded protocol (default http)
 *   --skip-prerender      build only
 *   --package             run package-cafe-app.mjs afterwards
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '..');
const BUILD = join(here, 'web-build', 'apps', 'web');
const OVERRIDES = join(here, 'web-overrides', 'apps', 'web');

const flags = new Map();
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const key = args[i].replace(/^--/, '');
  const next = args[i + 1];
  if (next === undefined || next.startsWith('--')) {
    flags.set(key, 'true');
  } else {
    flags.set(key, next);
    i += 1;
  }
}
const source = resolve(flags.get('source') ?? 'E:/Projects/bonshad/site-builder');
const api = flags.get('api');
const site = flags.get('site') ?? 'cafe-mohammad';
const siteUrl = flags.get('site-url') ?? 'http://sb-site-url.invalid/cafe';
const prerenderHost = flags.get('prerender-host') ?? 'sb-site-url.invalid';
const prerenderProto = flags.get('prerender-proto') ?? 'http';
const skipPrerender = flags.has('skip-prerender');

const webSource = join(source, 'apps', 'web');
const viteBin = join(source, 'node_modules', 'vite', 'bin', 'vite.js');
if (!existsSync(webSource)) throw new Error(`Missing site-builder web app: ${webSource}`);
if (!existsSync(viteBin)) throw new Error(`Missing vite in ${source}/node_modules; install the site-builder dependencies first`);
if (!skipPrerender && !api) throw new Error('--api <url> is required unless --skip-prerender is set');

console.log(`copying ${webSource} -> ${BUILD}`);
rmSync(BUILD, { recursive: true, force: true });
mkdirSync(BUILD, { recursive: true });
cpSync(webSource, BUILD, {
  recursive: true,
  filter: (path) => !['node_modules', 'dist', '.env', 'tsconfig.tsbuildinfo'].includes(path.split(/[\\/]/).pop()),
});

// Overlay the /cafe changes on top of the copied sources.
for (const relative of ['src/lib/preferences.tsx', 'src/app/AppRoot.tsx', 'scripts/prerender.mjs']) {
  cpSync(join(OVERRIDES, relative), join(BUILD, relative));
}

// Vite resolves packages from the project directory upwards, so link the checkout's installed deps.
const link = join(BUILD, 'node_modules');
if (existsSync(link)) {
  try { unlinkSync(link); } catch { rmdirSync(link); }
}
symlinkSync(join(source, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');

console.log('building with base /cafe');
execFileSync(process.execPath, [viteBin, 'build', '--base=/cafe'], { cwd: BUILD, stdio: 'inherit' });

if (!skipPrerender) {
  console.log(`prerendering against ${api} as ${siteUrl}`);
  execFileSync(process.execPath, ['scripts/prerender.mjs'], {
    cwd: BUILD,
    stdio: 'inherit',
    env: {
      ...process.env,
      VITE_API_URL: api,
      VITE_SITE_ID: site,
      SITE_URL: siteUrl,
      PRERENDER_HOST: prerenderHost,
      PRERENDER_PROTO: prerenderProto,
    },
  });
}

const dist = join(BUILD, 'dist');
const pages = existsSync(dist) ? readdirSync(dist).length : 0;
console.log(`built ${dist} (${pages} top-level entries)`);

if (flags.has('package')) {
  execFileSync(process.execPath, [join(here, 'package-cafe-app.mjs'), dist], { cwd: workspace, stdio: 'inherit' });
}
