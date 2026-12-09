# bstage

One Liara container, with Nginx serving the dashboard on port 80 and proxying
configured applications on their own internal ports.

## Runtime

- `/` and `/index.html`: Nginx serves the generated dashboard independently of child app availability.
- `/creator/`: Nginx proxies the complete path to content-creator on port 3001.
- `/cafe/`: Nginx proxies the complete path to the cafe site on port 3003. The same app also
  serves the origin paths it owns (`/api`, `/files`, `/downloads`, `/sitemap.xml`, `/robots.txt`,
  `/health`, the iPhone icon, the push worker and `/<number>.txt` verification files) through the
  `extra_routes` list in `apps/cafe/app.json`.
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

### Source-local apps

An app whose `app.json` has no `source_repo` is staged from `apps/<name>/app` in this repository
instead of a release archive; the workflow still stages every release-backed app at its pinned
version, so one deployment always ships the complete container. `deploy.lock.json` keeps no
version for these apps. Never commit an app's `node_modules`: the workflow archives it into
`production-deps.tar.gz`, exactly as it does for release payloads.

`configure-env.mjs` checks `required_env` for every app, including these source-local ones, before
the CLI runs, so a missing cafe variable fails the workflow instead of crash-looping the container.

## Adding an app

1. Add apps/<name>/app.json with the source repository, artifact pattern, route, port,
   runtime, entry, environment prefix and allowlist. Configure a disk when needed.
2. Publish the first release and deploy it manually or by dispatch. A successful first
   deployment adds its version to deploy.lock.json; other deployments omit it until then.
3. A dashboard link and Nginx route are generated automatically.

Routes use a path such as /creator. With strip_prefix:false, the full path is
forwarded; otherwise the route prefix is stripped. App route and port must be unique.
`extra_routes` adds Nginx locations outside the app's own route (`prefix`, `exact` or `regex`
matchers); every location must be unique across apps, and the launcher refuses duplicates.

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

### Cafe (cafe-mohammad)

Cafe has no release repository. Its prepared payload lives in `apps/cafe/app` and the deploy workflow
copies it into the image as a source-local app. The payload carries the exported web build, the
signed APKs with their download pages, the exported tenant rows and the uploaded files. Keep the
repository private: the payload contains the client's exported business data.

Cafe's data lives on the `cafe` disk mounted at `/data/cafe`. SQLite files, uploads and the generated
secrets are created there on first start; nothing else in the container is required.

Cafe sets `migrate_unprefixed: false`, so it never inherits container-level variables: only values
you set with the `CAFE__` prefix reach the app. A shared `PUBLIC_URL`, for example, would be the
wrong value for a site served under `/cafe`.

Create the persistent `cafe` disk in Liara before deploying and set these variables on `bstage`:

- `CAFE__PUBLIC_URL`: the full public HTTPS URL ending in `/cafe`, for example
  `https://bstage.liara.run/cafe`. The API uses it for sitemap and generated links.
- `CAFE__OWNER_EMAIL` and `CAFE__OWNER_PASSWORD`: the owner account created on first start. Without
  them the container refuses to start.
- `CAFE__TENANT_SECRETS_KEY`: the original cafe key from the standalone app, only when the exported
  encrypted messaging settings must stay readable. Without it the container generates its own key
  and the exported Kavenegar key can never be decrypted.
- `CAFE__KAVENEGAR_API_KEY`: the plain Kavenegar key. The exported settings carry that key encrypted
  with the standalone app's secret, so without this variable (or the original
  `CAFE__TENANT_SECRETS_KEY`) phone-code sign-in and OTP fail with "SMS is not set up yet". When it
  is set, the container stores it re-encrypted with its own key and sends through the provider
  directly; `CAFE__KAVENEGAR_OTP_TEMPLATE` defaults to the template recorded in the export
  (`verifycode`), and `CAFE__KAVENEGAR_SENDER` stays empty unless set.
- Optional: `CAFE__STORAGE_SIGNING_KEY`, `CAFE__GAPGPT_API_KEY`, `CAFE__LOG_LEVEL`.

The owner account is created as a platform admin, so `/cafe/admin` → Platform → Messaging works: the
same Kavenegar key can be saved there instead of through the environment.

Enamad domain verification and the trust seal come from the site settings, which the owner re-saves
in the live panel; the exported snapshot predates both.

## Rollback

The known-working static-only implementation is commit eb0c02c. Restore its
Dockerfile, index.html, liara.json and .github/workflows/deploy.yml in a new commit
and deploy it to return to the standalone Nginx page. Persistent app data remains
on the existing disk.
