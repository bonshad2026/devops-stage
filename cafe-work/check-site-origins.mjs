/**
 * Fails when a built site still bakes an origin that belongs to a specific host: the standalone
 * domain, a Liara app domain or a developer port. Those URLs must go through the deployment
 * placeholder (`sb-site-url.invalid`) so `apps/cafe/lib/server.mjs` can rewrite them to the origin
 * of each request.
 *
 * Usage: node cafe-work/check-site-origins.mjs [dir ...]   (default apps/cafe/app/site)
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const roots = process.argv.slice(2).length ? process.argv.slice(2) : ['apps/cafe/app/site'];
const workspace = resolve(import.meta.dirname, '..');
const BAD = [
  ['standalone domain', /tibasoft\.ir/i],
  ['liara app domain', /liara\.run/i],
  ['developer port', /(?:localhost|127\.0\.0\.1):\d+/i],
];
const TEXT = new Set(['.html', '.txt', '.xml', '.json', '.js', '.css', '.mjs', '.svg']);

function walk(dir, visit) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, visit);
    else if (TEXT.has(path.slice(path.lastIndexOf('.'))) && statSync(path).size < 3_000_000) visit(path);
  }
}

const hits = [];
let files = 0;
let placeholders = 0;
for (const root of roots) {
  if (!existsSync(root)) throw new Error(`Missing directory: ${root}`);
  walk(root, (path) => {
    files += 1;
    const text = readFileSync(path, 'utf8');
    placeholders += (text.match(/sb-site-url\.invalid/g) ?? []).length;
    for (const [label, pattern] of BAD) {
      const matches = text.match(pattern);
      if (matches) hits.push(`${relative(workspace, path)}: ${label} ${matches.slice(0, 3).join(', ')}`);
    }
  });
}

if (hits.length) {
  console.error(`Baked origins found in ${hits.length} place(s):`);
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}
console.log(`No host-specific origins in ${files} text files (${placeholders} placeholder references).`);
