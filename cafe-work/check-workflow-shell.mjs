/**
 * Extracts every `run:` block from .github/workflows/deploy.yml and syntax-checks it, so a broken
 * shell command fails here instead of halfway through a deployment.
 *
 * Usage: node cafe-work/check-workflow-shell.mjs
 *
 * The workflow always executes on a Linux runner, so `bash -n` is the right check. Local
 * Git-for-Windows bash is usable; the WSL shim that reports "no /bin/bash" is not, so the script
 * falls back to checking the blocks inside Docker.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const workflow = '.github/workflows/deploy.yml';
const blocks = [];
let stepName = null;
let current = null;
for (const line of readFileSync(workflow, 'utf8').split(/\r?\n/)) {
  const name = line.match(/^      - name: (.+)$/);
  if (name) {
    stepName = name[1];
    current = null;
    continue;
  }
  // A step may declare `env:` before `run: |`, so wait for the run header rather than ending the
  // step at the first step-level key.
  if (/^        run: \|$/.test(line)) {
    current = [];
    blocks.push({ name: stepName, lines: current });
    continue;
  }
  if (!current) continue;
  // A blank line or a step-level key (`env:`, `uses:`, ...) closes the run block.
  if (/^        \S/.test(line) || line.trim() === '') {
    current = null;
    continue;
  }
  current.push(line.replace(/^          /, ''));
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(repoRoot, 'cafe-work', '.workflow-check');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const files = [];
for (const block of blocks) {
  const file = `${block.name.replace(/\W+/g, '-').toLowerCase()}.sh`;
  writeFileSync(join(dir, file), block.lines.join('\n') + '\n');
  files.push(file);
}

const local = spawnSync('bash', ['-n', ...files.map((file) => join(dir, file))], { stdio: 'inherit' });
if (!local.error && local.status === 0) {
  console.log(`${files.length} workflow run block(s) pass bash -n`);
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
}

console.log('Local bash is unusable; checking with Docker instead.');
const docker = spawnSync(
  'docker',
  [
    'run', '--rm',
    '-v', `${repoRoot}:/repo`,
    '-w', '/repo',
    'node:22-bookworm-slim',
    'bash', '-n',
    ...files.map((file) => `/repo/cafe-work/.workflow-check/${file}`),
  ],
  { stdio: 'inherit' },
);
if (docker.error || docker.status !== 0) {
  console.error('Docker could not check the workflow either. Run this manually on a Linux host:');
  console.error(`  bash -n ${files.map((file) => `cafe-work/.workflow-check/${file}`).join(' ')}`);
  console.error(`(extracted scripts kept in ${dir})`);
  process.exit(docker.status ?? 1);
}
console.log(`${files.length} workflow run block(s) pass bash -n`);
rmSync(dir, { recursive: true, force: true });
