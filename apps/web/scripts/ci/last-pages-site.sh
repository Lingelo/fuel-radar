#!/usr/bin/env bash
# Extracts the site as last uploaded for GitHub Pages into <dest>: the newest
# unexpired `github-pages` artifact, whatever the workflow (update-data.yml,
# deploy.yml, update-ev.yml). Pages publishes a whole site per deploy, so this
# is how a workflow updates one part (data/ev) without rebuilding the rest.
#
#   GH_TOKEN (actions: read) and GITHUB_REPOSITORY required.
#   Exit 1 when there is no usable artifact (first deploy, or none uploaded
#   within the artifacts' retention-days) — callers decide the fallback.
set -euo pipefail

dest="${1:?usage: last-pages-site.sh <dest-dir>}"
repo="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"

run_id=$(gh api "repos/$repo/actions/artifacts?name=github-pages&per_page=50" \
  --jq '[.artifacts[] | select(.expired == false)] | sort_by(.created_at) | last | .workflow_run.id // empty')
if [ -z "$run_id" ]; then
  echo "::warning::No unexpired github-pages artifact found"
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gh run download "$run_id" --repo "$repo" -n github-pages -D "$tmp"
tar_file=$(find "$tmp" -name 'artifact.tar' -print -quit)
if [ -z "$tar_file" ]; then
  echo "::warning::artifact.tar not found in the github-pages artifact of run $run_id"
  exit 1
fi
rm -rf "$dest"
mkdir -p "$dest"
tar -xf "$tar_file" -C "$dest"
echo "Base site: github-pages artifact of run $run_id ($(du -sh "$dest" | cut -f1))"
