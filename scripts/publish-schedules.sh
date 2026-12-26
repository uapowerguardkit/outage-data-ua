#!/usr/bin/env bash
set -euo pipefail

if ! git diff --cached --quiet; then
  echo 'Unexpected staged changes before publishing schedules.' >&2
  exit 1
fi

git add -- data/ images/
if [[ -f STATUS.md ]]; then
  git add -- STATUS.md
fi
if git diff --cached --quiet; then
  echo 'No schedule files changed.'
  exit 0
fi

git -c user.name='github-actions[bot]' \
  -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -m "chore: update schedules and images — run #${GITHUB_RUN_ID:?}"

# Keep the publication together and let Git reject a conflicting update.
git push origin HEAD:refs/heads/main
