/**
 * Stages the same app tree the deploy workflow builds, without GitHub Actions or the Liara CLI.
 *
 * Release-backed apps (content-creator, zaban) are downloaded from their GitHub releases, verified
 * against the published `.sha256` and extracted. Source-local apps (cafe) are copied from
 * `apps/<name>/app`. Node payloads are archived into `production-deps.tar.gz` exactly as the
 * workflow does, then the Dockerfile extracts them during the image build.
 *
 * Usage:
 *   node cafe-work/stage-image.mjs [--dir cafe-work/stage-image] [--cache cafe-work/release-test]
 *                                 [--only cafe,content-creator] [--dry-run] [--force]
 *
 * `--dry-run` prints the plan, including the docker build and run commands.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '..');

const flags = new Map();
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const key = args[i].replace(/^--/, '');
  const next = args[i + 1];
  if (next === undefined || next.startsWith('--')) flags.set(key, 'true');
  else { flags.set(key, next); i += 1; }
}
const dryRun = flags.has('dry-run');
const force = flags.has('force');
const stage = resolve(flags.get('dir') ?? join(here, 'stage-image'));
const cache = resolve(flags.get('cache') ?? join(here, 'release-test'));
const only = flags.has('only') ? new Set(String(flags.get('only')).split(',').map((name) => name.trim())) : null;

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

// Release archives are built on Linux and carry symlinks (npm's node_modules/.bin shims) that
// Windows bsdtar cannot create or stat. Run every tar that touches those trees inside a container
// so the staged payload matches what the deploy workflow produces. The container writes into the
// bind-mounted workspace, which Docker Desktop maps back to the current user on Windows.
const inContainer = (hostPath) => `/repo/${relative(workspace, hostPath).replace(/\\/g, '/')}`;
const dockerTar = (...args) =>
  execFileSync('docker', ['run', '--rm', '-v', `${workspace}:/repo`, '-w', '/repo', 'node:22-bookworm-slim', 'tar', ...args], { stdio: 'inherit' });

const lock = JSON.parse(readFileSync(join(workspace, 'deploy.lock.json'), 'utf8'));
const apps = readdirSync(join(workspace, 'apps'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(workspace, 'apps', entry.name, 'app.json')))
  .map((entry) => entry.name)
  .filter((name) => !only || only.has(name))
  .sort();

function globToRegExp(pattern) {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
}

async function releaseAssets(repo, version) {
  const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/v${version}`, {
    headers: { 'user-agent': 'bstage-local-stage', accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Error(`${repo} v${version}: GitHub HTTP ${response.status}`);
  return (await response.json()).assets ?? [];
}

async function download(url, file) {
  const response = await fetch(url, { headers: { 'user-agent': 'bstage-local-stage' }, redirect: 'follow' });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

/** Downloads one release asset into the cache once, then reuses it; returns the local path. */
async function cachedAsset(name, url) {
  const file = join(cache, name);
  if (existsSync(file) && !force) return file;
  mkdirSync(cache, { recursive: true });
  console.log(`  download ${name}`);
  await download(url, file);
  return file;
}

for (const app of apps) {
  const configPath = join(workspace, 'apps', app, 'app.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const appDir = join(stage, 'apps', app, 'app');
  const runtime = config.runtime ?? 'node';

  if (config.source_repo) {
    const version = lock[app];
    if (!version) throw new Error(`${app} is release-backed but has no entry in deploy.lock.json`);
    console.log(`${app}: release ${config.source_repo} v${version}`);
    const assets = await releaseAssets(config.source_repo, version);
    const matcher = globToRegExp(config.artifact.replace(/[^/]*$/, '*'));
    const archive = assets.find((asset) => matcher.test(asset.name) && asset.name.endsWith('.tar.gz'));
    const checksum = assets.find((asset) => asset.name === `${archive?.name}.sha256`);
    if (!archive || !checksum) throw new Error(`${app}: release assets do not match ${config.artifact}`);

    const archivePath = await cachedAsset(archive.name, archive.browser_download_url);
    const checksumPath = await cachedAsset(checksum.name, checksum.browser_download_url);
    const expected = readFileSync(checksumPath, 'utf8').split(/\s+/)[0].toLowerCase();
    const actual = sha256(archivePath);
    if (expected !== actual) throw new Error(`${app}: checksum mismatch for ${archive.name}`);
    console.log(`  ${archive.name} sha256 ok`);
    if (dryRun) continue;
    rmSync(appDir, { recursive: true, force: true });
    mkdirSync(appDir, { recursive: true });
    dockerTar('-xzf', inContainer(archivePath), '-C', inContainer(appDir));
  } else {
    console.log(`${app}: source-local apps/${app}/app`);
    if (dryRun) continue;
    rmSync(appDir, { recursive: true, force: true });
    mkdirSync(appDir, { recursive: true });
    cpSync(join(workspace, 'apps', app, 'app'), appDir, { recursive: true });
  }

  // The Dockerfile extracts production-deps.tar.gz during the image build; node_modules never
  // belongs in the build context as loose files.
  if (runtime === 'node') {
    const modules = join(appDir, 'node_modules');
    const archive = join(appDir, 'production-deps.tar.gz');
    if (existsSync(modules)) {
      console.log(`  archiving node_modules`);
      dockerTar('-czf', inContainer(archive), '-C', inContainer(appDir), 'node_modules');
      rmSync(modules, { recursive: true, force: true });
    } else if (!existsSync(archive)) {
      throw new Error(`${app}: neither node_modules nor production-deps.tar.gz is present`);
    }
  }
  mkdirSync(stage, { recursive: true });
  cpSync(configPath, join(stage, 'apps', app, 'app.json'));
}

if (!dryRun) {
  for (const file of ['launcher.mjs', 'index.html', 'liara.json', 'Dockerfile']) {
    cpSync(join(workspace, file), join(stage, file));
  }
}

const staged = apps.map((app) => {
  const archive = join(stage, 'apps', app, 'app', 'production-deps.tar.gz');
  const bytes = existsSync(archive) ? statSync(archive).size : 0;
  return `${app}${bytes ? ` (deps ${(bytes / 1048576).toFixed(1)}MB)` : ''}`;
});
console.log(`${dryRun ? 'plan' : 'staged'} ${stage}: ${staged.join(', ')}`);
console.log(`
docker build -f cafe-work/stage-image/Dockerfile.test -t bstage:cafe-test ${stage}
docker run -d --name bstage-cafe-test -p 18090:80 \\
  -e CAFE__PUBLIC_URL=http://localhost:18090/cafe \\
  -e CAFE__OWNER_EMAIL=owner@bstage.local -e CAFE__OWNER_PASSWORD=testpass \\
  -e ZABAN__ENVIRONMENT=production -e ZABAN__DATABASE_URL=sqlite:////data/zaban/zaban.db \\
  -e ZABAN__SECRET_KEY=<at-least-32-random-bytes> \\
  -e ZABAN__BASE_URL=http://localhost:18090/zaban -e ZABAN__ADMIN_PASSWORD=testpass \\
  -v "$PWD/${relative(workspace, stage).replace(/\\/g, '/')}/data/cafe:/data/cafe" \\
  -v "$PWD/${relative(workspace, stage).replace(/\\/g, '/')}/data/creator:/data/creator" \\
  -v "$PWD/${relative(workspace, stage).replace(/\\/g, '/')}/data/zaban:/data/zaban" bstage:cafe-test`);
