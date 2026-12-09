# Cafe delivery workflow

Everything that turns the site-builder export into `apps/cafe/app`, the payload bstage ships for the
cafe site. The runtime contract is in `apps/cafe/app.json` and `apps/cafe/lib/`.

## Pieces

- `pg-sqlite/` — the `pg`-compatible driver the compiled API loads; it runs on `node:sqlite` and
  translates PostgreSQL SQL and DDL at runtime. `test-translate.mjs` exercises it, `probe.mjs` checks
  which SQLite features the Node build exposes.
- `app2/` — the compiled API and workspace packages unpacked from the Liara export's `app.tar.gz`.
  Its `node_modules` is not committed; unpack the export again (`tar -xzf <export>/app.tar.gz -C
  cafe-work/app2`) before re-running `package-cafe-app.mjs`.
- `schema.control.pg.sql`, `schema.tenant.pg.sql` — the search schemas dumped from the source
  deployment; `gen-schema.mjs` regenerates them from the migrations.
- `package-cafe-app.mjs` — assembles `apps/cafe/app`: API, dependency closure, driver, SQLite schemas,
  restore data, built site, runtime and `production-deps.tar.gz`.
- `build-site.mjs` — rebuilds the web bundle with the `/cafe` base and prerenders it against a
  running API. `web-overrides/` holds the only site-builder sources this delivery changes.
- `verify-site.mjs`, `verify-bstage.mjs` — endpoint checks against a running cafe container, without
  and with the Nginx launcher in front.
- `check-site-origins.mjs` — fails if the built site still contains a host-specific origin.
- `check-workflow-shell.mjs` — extracts every `run:` block from `.github/workflows/deploy.yml` and
  syntax-checks it with `bash -n` (inside Docker when the local `bash` is the WSL shim).
- `stage-image.mjs` — builds the same staged tree the deploy workflow produces, straight from
  `deploy.lock.json` and the local payload, and prints the `docker build` / `docker run` commands.
  On Windows it runs release extraction and `node_modules` archiving inside a container, because
  bsdtar cannot create or stat the symlinks those archives carry.

## Rebuilding the site bundle

The site-builder checkout must have its dependencies installed (`npm install` in its root), and a
cafe API must be running with the exported data — a container started from `apps/cafe/app` is the
easiest one:

```powershell
docker run -d --name cafe-build -e DATA_DIR=/data/cafe -e PORT=3003 `
  -e OWNER_EMAIL=owner@bstage.local -e OWNER_PASSWORD=testpass `
  -e PUBLIC_URL=http://sb-site-url.invalid/cafe `
  -v "$PWD/apps/cafe/app:/app" -v "$PWD/cafe-work/build-data:/data/cafe" `
  -p 18080:3003 node:22-bookworm-slim node /app/start.mjs

node cafe-work/build-site.mjs --api http://127.0.0.1:18080 --package
```

`build-site.mjs` copies the site-builder web app, overlays `web-overrides/`, links the checkout's
`node_modules`, builds with `--base=/cafe`, then runs the prerender step with
`PRERENDER_HOST=sb-site-url.invalid` so the generated HTML keeps the placeholder origin instead of
the local preview port. `--package` then reruns `package-cafe-app.mjs` on the fresh `dist`, which also
copies the origin-root extras (download pages, signed APKs, iPhone icon, push worker), rewrites the
old standalone origin to the placeholder and adds the iPhone home-screen tags.

Without `--package`, run it yourself:

```powershell
node cafe-work/package-cafe-app.mjs cafe-work/web-build/apps/web/dist
```

## Verifying

```powershell
node cafe-work/verify-site.mjs http://127.0.0.1:18080        # a cafe container on its own port
node cafe-work/verify-bstage.mjs http://127.0.0.1:18090      # a full launcher image
node cafe-work/check-site-origins.mjs                        # no baked host in the shipped site
node cafe-work/test-translate.mjs                            # SQL translation smoke test
node cafe-work/check-workflow-shell.mjs                      # workflow run blocks parse in bash
```

Give a freshly started container a few seconds before the first check: a cafe container imports the
exported tenant rows and restores uploads on first boot.

## Local image test

`Dockerfile.test` mirrors the repository Dockerfile for machines that cannot reach `deb.debian.org`
or `pypi.org`: it takes the Debian packages, the Python runtime and the Zaban dependencies from
images already present locally. Build and run the same three-app container the deploy workflow
produces:

```powershell
node cafe-work/stage-image.mjs        # downloads the pins from deploy.lock.json into stage-image/
docker build -f cafe-work/stage-image/Dockerfile.test -t bstage:cafe-test cafe-work/stage-image
docker run -d --name bstage-cafe-test -p 18090:80 ... # see the script output for the exact command
```

`/zaban/` returns 502 in that local image only: the copied Python runtime needs GLIBC 2.38 while the
local base is bookworm (2.36). The repository Dockerfile installs a matching `python:3.13-slim-bookworm`
runtime, so the deployed image serves it normally.
