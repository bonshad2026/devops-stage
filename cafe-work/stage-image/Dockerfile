FROM docker-mirror.liara.ir/library/node:22-bookworm-slim AS node-runtime
FROM docker-mirror.liara.ir/library/python:3.13-slim-bookworm AS python-runtime
FROM docker-mirror.liara.ir/library/nginx:stable-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libbz2-1.0 libexpat1 libffi8 libgdbm6 liblzma5 libreadline8 libsqlite3-0 libssl3 zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY --from=python-runtime /usr/local /usr/local
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
WORKDIR /stage
COPY launcher.mjs index.html ./
COPY apps ./apps
RUN set -eu; for app in /stage/apps/*/app; do \
      if [ -f "$app/production-deps.tar.gz" ]; then \
        tar -xzf "$app/production-deps.tar.gz" -C "$app"; rm "$app/production-deps.tar.gz"; \
      elif [ -f "$app/pyproject.toml" ]; then \
        python3.13 -m pip install --no-cache-dir "$app"; \
      else echo "Unsupported application package: $app" >&2; exit 1; fi; \
    done; find /stage/apps -type f -name ffmpeg -exec chmod +x {} +
EXPOSE 80
CMD ["node", "/stage/launcher.mjs"]
