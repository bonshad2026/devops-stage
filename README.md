# bstage

One Liara container, with Nginx serving the dashboard on port 80 and proxying
configured applications on their own internal ports.

## Runtime

- `/` and `/index.html`: Nginx serves the generated dashboard independently of child app availability.
- `/creator/`: Nginx proxies the complete path to content-creator on port 3001.
- `launcher.mjs`: reads `apps/*/app.json`, generates Nginx routes and dashboard links, starts Nginx and supervises app processes.
- `liara.json`: port 80 and existing persistent disk mounts. No custom health command.
- Child environment variables come only from the explicit per-app allowlist and prefix.
- Child exits trigger a restart after two seconds. Container shutdown stops Nginx and children.

The image uses Debian Nginx and the Node 22 binary from the matching Debian Node
image. App dependencies travel in an archive because Liara's uploader excludes
node_modules. Docker extracts that archive and restores ffmpeg permissions.

## Deploy

Use Actions > deploy > Run workflow > main with `project` (for example,
`content-creator`) and `version` (for example, `0.1.5` or `v0.1.5`).
Another repository can trigger the same deployment with a `repository_dispatch`
event of type `release` and `client_payload.project` / `client_payload.version`:

```sh
gh api --method POST repos/bonshad2026/devops-stage/dispatches \
  --input - <<'JSON'
{"event_type":"release","client_payload":{"project":"content-creator","version":"0.1.5"}}
JSON
```

The caller needs a token authorized to dispatch events to this repository;
its own repository's default `GITHUB_TOKEN` does not grant cross-repository access.
The workflow validates the inputs and overrides that project's version in the
runner's copy of `deploy.lock.json`. Other apps retain their pinned versions.
It downloads the releases, verifies checksums, packages them, and deploys on
port 80. After Liara deployment succeeds, the workflow commits and pushes
`deploy.lock.json` to main using its `GITHUB_TOKEN`, so future deployments retain
the deployed versions. Failed deployments do not update the checked-in pins;
deploying an already-pinned version creates no commit. A persistence push failure
fails the workflow visibly even though the Liara deployment has completed.

Deploying restarts all apps in this shared container. The existing creator disk
is mounted at /data/creator. No app data or secrets belong in the source archive.

## Adding an app

1. Add apps/<name>/app.json with the source repository, artifact pattern, route, port,
   runtime, entry, environment prefix and allowlist. Configure a disk when needed.
2. Publish the first release and deploy it manually or by dispatch. A successful first
   deployment adds its version to deploy.lock.json; other deployments omit it until then.
3. A dashboard link and Nginx route are generated automatically.

Routes use a path such as /creator. With strip_prefix:false, the full path is
forwarded; otherwise the route prefix is stripped. App route and port must be unique.

### Zaban

Zaban uses Python 3.13, port 3002 and `/zaban/`. Before deploying this configuration, create
the persistent `zaban` disk in Liara and mount it at `/data/zaban`. Keep the existing `creator`
disk. Set these Liara environment variables on `bstage`:

- `ZABAN__ENVIRONMENT=production`
- `ZABAN__DATABASE_URL=sqlite:////data/zaban/zaban.db`
- `ZABAN__SECRET_KEY`: a stable, long random secret.
- `ZABAN__ADMIN_PASSWORD`: a strong administrator password.
- `ZABAN__BASE_URL`: the full public HTTPS URL ending in `/zaban`.

Optional variables are listed in `apps/zaban/app.json`. Configure Zaban's own prefixed values;
they are never copied from another application's unprefixed settings. Back up the SQLite database
independently using SQLite's backup API or while the application is stopped. Run only one Zaban
process against this database. Service keys and prices are configured in Zaban's admin panel.
If the Zaban repository is private, the deploy workflow's token must be able to read its releases.

Publish the first Zaban release before dispatching it. A failed deployment does not persist the
new version; a successful first deployment adds Zaban to the lock file.

## Rollback

The known-working static-only implementation is commit eb0c02c. Restore its
Dockerfile, index.html, liara.json and .github/workflows/deploy.yml in a new commit
and deploy it to return to the standalone Nginx page. Persistent app data remains
on the existing disk.
