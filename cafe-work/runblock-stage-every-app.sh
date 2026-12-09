set -euo pipefail
mkdir -p stage/apps
for cfg in apps/*/app.json; do
  app=$(basename "$(dirname "$cfg")")
  repo=$(jq -r '.source_repo // ""' "$cfg")
  runtime=$(jq -r '.runtime // "node"' "$cfg")
  mkdir -p "stage/apps/$app/app"
  if [ -n "$repo" ]; then
    ver=$(jq -r --arg app "$app" '.[$app] // ""' deploy.lock.json)
    if [ -z "$ver" ]; then
      echo "$app is release-backed but has no version in deploy.lock.json" >&2
      exit 1
    fi
    pattern=$(jq -r .artifact "$cfg")
    echo "staging $app $ver from $repo"
    gh release download "v$ver" --repo "$repo" --dir "/tmp/art-$app" --pattern "$pattern"
    (cd "/tmp/art-$app" && sha256sum -c *.sha256)
    tar -xzf "/tmp/art-$app/"*.tar.gz -C "stage/apps/$app/app"
  else
    # Source-local apps (cafe) ship their prepared payload in this repository, because
    # they have no release repository to download from.
    echo "staging $app from apps/$app"
    cp -R "apps/$app/app/." "stage/apps/$app/app/"
  fi
  if [ "$runtime" = node ]; then
    if [ -d "stage/apps/$app/app/node_modules" ]; then
      (cd "stage/apps/$app/app" && tar -czf production-deps.tar.gz node_modules && rm -rf node_modules)
    elif [ ! -f "stage/apps/$app/app/production-deps.tar.gz" ]; then
      echo "$app ships neither node_modules nor production-deps.tar.gz" >&2
      exit 1
    fi
  elif [ "$runtime" != python ]; then
    echo "Unsupported runtime: $runtime" >&2
    exit 1
  fi
  cp "$cfg" "stage/apps/$app/app.json"
done
cp launcher.mjs index.html liara.json Dockerfile stage/
ls stage
du -sh stage
