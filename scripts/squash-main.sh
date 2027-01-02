#!/usr/bin/env bash
set -euo pipefail

usage() { echo 'Usage: INITIAL_COMMIT=<sha> bash scripts/squash-main.sh [--apply]' >&2; }
if (( $# > 1 )) || { (( $# == 1 )) && [[ "$1" != '--apply' ]]; }; then
  usage
  exit 2
fi

initial="${INITIAL_COMMIT:?Supply the expected initial commit SHA}"
if [[ ! "$initial" =~ ^[0-9a-f]{40}$ ]]; then
  usage
  exit 2
fi

ref=refs/heads/main
fetch_args=(--no-tags)
if [[ $(git rev-parse --is-shallow-repository) == true ]]; then
  fetch_args+=(--unshallow)
fi
git fetch "${fetch_args[@]}" origin "$ref"
head=$(git rev-parse FETCH_HEAD)
if [[ $(git rev-list --max-parents=0 "$head") != "$initial" ]]; then
  echo 'The remote main is not rooted at the expected initial commit.' >&2
  exit 1
fi

count=$(git rev-list --count "$head")
if (( count <= 2 )); then
  echo "No squash needed. main already has $count commit(s)."
  exit 0
fi

tree=$(git rev-parse "$head^{tree}")
snapshot=$(
  git -c user.name='github-actions[bot]' \
    -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
    commit-tree "$tree" -p "$initial" -m "chore: squash main to its initial commit" \
    -m "Previous main: $head"
)
if [[ $(git rev-parse "$snapshot^{tree}") != "$tree" || $(git rev-list --parents -n 1 "$snapshot") != "$snapshot $initial" ]]; then
  echo 'The new commit does not match the current tree and expected parent.' >&2
  exit 1
fi

printf 'main %s → %s. %s commits → 2. Tree %s is identical.\n' "$head" "$snapshot" "$count" "$tree"
if [[ ${1:-} == '--apply' ]]; then
  git push --force-with-lease="$ref:$head" origin "$snapshot:$ref"
fi
