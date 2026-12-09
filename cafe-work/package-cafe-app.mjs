/**
 * Assembles apps/cafe/app — the payload bstage ships for the cafe-mohammad site.
 *
 * Inputs:
 *   cafe-work/app2/app                       compiled API + workspace packages (from the Liara export)
 *   cafe-work/pg-sqlite                      the pg-compatible driver that runs on node:sqlite
 *   cafe-work/schema.*.pg.sql                final control/tenant schemas dumped from PostgreSQL
 *   <export>/data                            site.sql, fix-sequences.sql, messaging.json, uploads.tar.gz
 *   <site>                                   the built web app (defaults to the export's site/)
 *
 * Output:
 *   apps/cafe/app/{start.mjs,lib,apps,packages,node_modules,restore,schema,site}
 *   apps/cafe/app/production-deps.tar.gz     node_modules archive extracted by the Dockerfile
 *
 * Usage: node cafe-work/package-cafe-app.mjs [site-dir]
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { translateSchema } from './pg-sqlite/pg-to-sqlite.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '..');
const SOURCE = join(here, 'app2', 'app');
const SHIM = join(here, 'pg-sqlite');
const EXPORT = 'E:/Projects/bonshad/site-builder/exports/cafe-mohammad-liara-20261117d';
const EXPORT_SITE = join(EXPORT, 'site');
const TARGET = join(workspace, 'apps', 'cafe', 'app');
const SITE = process.argv[2] ? resolve(process.argv[2]) : join(EXPORT, 'site');

// Refuse to delete anything that is not exactly the cafe app payload.
if (!TARGET.endsWith(join('apps', 'cafe', 'app')) || !TARGET.startsWith(workspace)) {
  throw new Error(`Refusing to clean ${TARGET}`);
}
for (const input of [SOURCE, SHIM, EXPORT, SITE, EXPORT_SITE]) {
  if (!existsSync(input)) throw new Error(`Missing input: ${input}`);
}
// The dependency closure is resolved from the unpacked Liara export; without it the payload would
// ship an API that cannot resolve its own imports. Restore it with:
//   tar -xzf <export>/app.tar.gz -C cafe-work/app2
if (!existsSync(join(SOURCE, 'node_modules'))) {
  throw new Error(`Missing ${SOURCE}/node_modules; unpack the export's app.tar.gz again`);
}

console.log(`packaging ${relative(workspace, TARGET)}`);
rmSync(TARGET, { recursive: true, force: true });
mkdirSync(TARGET, { recursive: true });

// 1. compiled API + shared package ---------------------------------------------------------
cpSync(join(SOURCE, 'apps', 'api', 'dist'), join(TARGET, 'apps', 'api', 'dist'), { recursive: true });
cpSync(join(SOURCE, 'apps', 'api', 'package.json'), join(TARGET, 'apps', 'api', 'package.json'));
mkdirSync(join(TARGET, 'packages', 'shared'), { recursive: true });
cpSync(join(SOURCE, 'packages', 'shared', 'dist'), join(TARGET, 'packages', 'shared', 'dist'), { recursive: true });
cpSync(join(SOURCE, 'packages', 'shared', 'package.json'), join(TARGET, 'packages', 'shared', 'package.json'));

// 2. node_modules: only the API's production dependency closure -----------------------------
const nodeModules = join(TARGET, 'node_modules');
mkdirSync(nodeModules, { recursive: true });
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const rootOf = (name) => join(SOURCE, 'node_modules', name);

const queue = [];
const seen = new Set();
for (const pkg of ['apps/api', 'packages/shared']) {
  const manifest = readJson(join(SOURCE, pkg, 'package.json'));
  for (const name of Object.keys(manifest.dependencies ?? {})) queue.push(name);
}

/**
 * Queue dependencies from the package and any nested node_modules under it. npm uses nested
 * node_modules when the root cannot hold one version; their own deps still have to resolve from
 * a parent node_modules directory.
 */
function queueDependencies(root) {
  const walk = (dir) => {
    const manifestPath = join(dir, 'package.json');
    if (existsSync(manifestPath)) {
      const manifest = readJson(manifestPath);
      for (const field of ['dependencies', 'optionalDependencies']) {
        for (const dep of Object.keys(manifest[field] ?? {})) queue.push(dep);
      }
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name));
    }
  };
  walk(root);
}

while (queue.length) {
  const name = queue.shift();
  if (seen.has(name)) continue;
  seen.add(name);
  if (name === 'pg' || name === '@site-builder/shared' || name.startsWith('@site-builder/')) continue;
  const from = rootOf(name);
  if (!existsSync(from)) {
    console.warn(`  ! dependency not found, skipping: ${name}`);
    continue;
  }
  const to = join(nodeModules, name);
  mkdirSync(dirname(to), { recursive: true });
  // Keep nested node_modules: npm places a dependency there when the root copy cannot be used
  // (for example body-parser/raw-body carry their own iconv-lite).
  cpSync(from, to, { recursive: true, dereference: true });
  queueDependencies(from);
}
console.log(`  node_modules entries: ${seen.size}`);

// 3. the workspace package, resolved exactly as it is from the studio tree -----------------
mkdirSync(join(nodeModules, '@site-builder'), { recursive: true });
cpSync(join(SOURCE, 'packages', 'shared'), join(nodeModules, '@site-builder', 'shared'), { recursive: true });

// 4. the SQLite driver, published as `pg` ---------------------------------------------------
cpSync(SHIM, join(nodeModules, 'pg'), { recursive: true });

// 5. restore data ---------------------------------------------------------------------------
mkdirSync(join(TARGET, 'restore'), { recursive: true });
for (const file of ['site.sql', 'fix-sequences.sql', 'messaging.json', 'uploads.tar.gz']) {
  cpSync(join(EXPORT, 'data', file), join(TARGET, 'restore', file), { recursive: true });
}
console.log(`  restore files: ${readdirSync(join(TARGET, 'restore')).join(', ')}`);

// 6. translated SQLite schemas --------------------------------------------------------------
mkdirSync(join(TARGET, 'schema'), { recursive: true });
for (const [name, file] of [['control', 'schema.control.pg.sql'], ['tenant', 'schema.tenant.pg.sql']]) {
  const { statements } = translateSchema(readFileSync(join(here, file), 'utf8'));
  writeFileSync(join(TARGET, 'schema', `${name}.sqlite.sql`), statements.join(';\n') + ';\n');
}

// 7. sequence ownership from the PostgreSQL dump, used after the row import -------------------
for (const [name, file] of [['control', 'schema.control.pg.sql'], ['tenant', 'schema.tenant.pg.sql']]) {
  const sql = readFileSync(join(here, file), 'utf8');
  const sequences = [];
  for (const match of sql.matchAll(/ALTER\s+SEQUENCE\s+public\.([A-Za-z_][A-Za-z0-9_]*)\s+OWNED\s+BY\s+public\.([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/gi)) {
    sequences.push({ sequence: match[1], table: match[2], column: match[3] });
  }
  writeFileSync(join(TARGET, 'schema', `${name}.sequences.json`), JSON.stringify(sequences, null, 2) + '\n');
}

// 8. built web app --------------------------------------------------------------------------
cpSync(SITE, join(TARGET, 'site'), { recursive: true });

// 8b. origin-root files the site owns -------------------------------------------------------
// `vite build` produces the web app only. The export's origin-root extras are part of the
// delivery: the download pages with the signed APKs, the iPhone icon and the push worker.
const SITE_ROOT_FILES = ['downloads', 'apple-touch-icon.png', 'favicon.ico', 'manifest.webmanifest', 'kvn-push-sw.js'];
for (const entry of SITE_ROOT_FILES) {
  const from = join(EXPORT_SITE, entry);
  if (existsSync(from)) cpSync(from, join(TARGET, 'site', entry), { recursive: true });
}

/**
 * Text files can never bake a host-specific origin. The standalone deployment's pages pointed at
 * the production domain, so rewrite it to the placeholder that `lib/server.mjs` replaces with the
 * origin of each request; the deployed site keeps working behind /cafe on any host.
 */
const LEGACY_ORIGINS = ['https://cafemohammad.tibasoft.ir', 'http://cafemohammad.tibasoft.ir'];
const PLACEHOLDER_ORIGIN = 'http://sb-site-url.invalid/cafe';
const TEXT_FILES = new Set(['.html', '.txt', '.xml', '.json', '.js', '.css', '.mjs']);
function walkFiles(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(path, visit);
    else if (TEXT_FILES.has(extnameOf(path))) visit(path);
  }
}

const extnameOf = (path) => path.slice(path.lastIndexOf('.'));

// 8c. iPhone home-screen tags ---------------------------------------------------------------
// The exported tenant snapshot predates the icon tags that the live site head carried, so keep
// them in the prerendered HTML; the served icon lives at /cafe/apple-touch-icon.png.
const IPHONE_TAGS = [
  '<link rel="apple-touch-icon" sizes="180x180" href="/cafe/apple-touch-icon.png?v=cafe-20261110">',
  '<meta name="apple-mobile-web-app-title" content="\u06a9\u0627\u0641\u0647 \u0645\u062d\u0645\u062f">',
].join('\n    ');

const siteDir = join(TARGET, 'site');
let rewritten = 0;
let tagged = 0;
walkFiles(siteDir, (path) => {
  let text = readFileSync(path, 'utf8');
  const before = text;
  for (const origin of LEGACY_ORIGINS) text = text.split(origin).join(PLACEHOLDER_ORIGIN);
  if (extnameOf(path) === '.html' && !text.includes('apple-touch-icon') && text.includes('</head>')) {
    text = text.replace('</head>', `    ${IPHONE_TAGS}\n  </head>`);
    tagged += 1;
  }
  if (text !== before) {
    writeFileSync(path, text);
    rewritten += 1;
  }
});
console.log(`  site text files updated: ${rewritten} (${tagged} received the iPhone icon tags)`);

// 9. runtime code ---------------------------------------------------------------------------
for (const file of ['start.mjs']) {
  const from = join(workspace, 'apps', 'cafe', file);
  if (existsSync(from)) cpSync(from, join(TARGET, file));
}
for (const dir of ['lib']) {
  const from = join(workspace, 'apps', 'cafe', dir);
  if (existsSync(from)) cpSync(from, join(TARGET, dir), { recursive: true });
}

// 10. production-deps archive ---------------------------------------------------------------
const archive = join(TARGET, 'production-deps.tar.gz');
execFileSync('tar', ['-czf', archive, '-C', TARGET, 'node_modules'], { stdio: 'inherit' });
const size = (statSync(archive).size / 1048576).toFixed(1);
console.log(`  production-deps.tar.gz: ${size}MB`);

const total = (function walk(dir) {
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    bytes += entry.isDirectory() ? walk(path) : statSync(path).size;
  }
  return bytes;
})(TARGET);
console.log(`  payload: ${(total / 1048576).toFixed(1)}MB`);
