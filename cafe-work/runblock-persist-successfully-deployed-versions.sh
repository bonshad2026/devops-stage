set -euo pipefail
git add deploy.lock.json
if git diff --cached --quiet; then
  echo "Deployed versions are already pinned."
  exit 0
fi
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git commit -m "chore: persist deployed app versions"
git pull --rebase origin main
git push origin HEAD:main
