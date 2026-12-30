#!/usr/bin/env bash
# Replaces phips28/gh-action-bump-version: the commit messages since the last bump decide the size.
# Prints the new version. With DRY_RUN other than "false" nothing is changed.
set -euo pipefail
base="$(git log -1 --format=%H --grep='^CI: bumps version to' || true)"
if [ -n "$base" ]; then messages="$(git log "$base..HEAD" --format=%B)"; else messages="$(git log -1 --format=%B)"; fi
current="$(node -p "require('./package.json').version")"
IFS=. read -r major minor patch <<< "$current"
if grep -Eq 'BREAKING CHANGE|(^|[^a-zA-Z])major([^a-zA-Z]|$)|!:' <<< "$messages"; then
  next="$((major + 1)).0.0"
elif grep -Eq '(^|[^a-zA-Z])(feat|feature|minor)([^a-zA-Z]|$)' <<< "$messages"; then
  next="$major.$((minor + 1)).0"
else
  next="$major.$minor.$((patch + 1))"
fi
if [ "${DRY_RUN:-true}" = "false" ]; then
  npm version "$next" --no-git-tag-version >&2
  git add package.json package-lock.json
  git commit -qm "CI: bumps version to $next [skip ci]"
  git push -q origin "HEAD:refs/heads/${BRANCH:?}" >&2
  git tag "$next"
  git push -q origin "refs/tags/$next" >&2
fi
echo "$next"
