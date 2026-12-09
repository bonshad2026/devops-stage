import { readFile, writeFile, access } from 'node:fs/promises';

const project = process.env.DEPLOY_PROJECT;
const version = process.env.DEPLOY_VERSION?.replace(/^v/, '');
if (!project || !/^[a-zA-Z0-9_-]+$/.test(project)) {
  throw Error('project must be a configured app name');
}
const lockPath = 'deploy.lock.json';
const lock = JSON.parse(await readFile(lockPath, 'utf8'));
const configPath = `apps/${project}/app.json`;
await access(configPath);
const config = JSON.parse(await readFile(configPath, 'utf8'));

if (config.source_repo) {
  if (!version || !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
    throw Error('version must be a release version such as 0.1.5 or v0.1.5');
  }
  lock[project] = version;
  await writeFile(lockPath, JSON.stringify(lock, null, 2) + '\n');
  console.log(`Deploying ${project} v${version}; other apps retain their pinned versions.`);
} else {
  // Source-local apps are staged from apps/<name>/app; there is no release to pin.
  console.log(`Deploying ${project} from apps/${project}/app; deploy.lock.json stays unchanged.`);
}
