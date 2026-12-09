set -euo pipefail
node scripts/configure-env.mjs
npm i -g @liara/cli@9
liara deploy --app bstage --path stage --platform docker \
  --port 80 --no-app-logs --api-token "$LIARA_API_TOKEN"
