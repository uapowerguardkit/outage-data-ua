#!/usr/bin/env bash
set -euo pipefail

repository="${1:?Supply owner/repository}"
size=$(gh api "repos/$repository" --jq .size)
if [[ ! "$size" =~ ^[0-9]+$ ]]; then
  echo '::warning::GitHub did not return a numeric repository size.'
  exit 1
fi

size_gib=$(awk -v size="$size" 'BEGIN { printf "%.1f", size / 1048576 }')
if (( size >= 80 * 1024 * 1024 )); then
  echo "::warning title=Repository size::GitHub reports $size_gib GiB. Review PNG history and schedule compaction before reaching the GitHub quota."
else
  echo "GitHub reports $size_gib GiB."
fi
