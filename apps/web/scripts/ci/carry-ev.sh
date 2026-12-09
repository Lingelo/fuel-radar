#!/usr/bin/env bash
# Fuel workflows (update-data.yml, deploy.yml): keep the charging layer in the
# site being built. data/ev is produced by update-ev.yml only and is not in
# git, so without this step a fuel deploy would erase it.
#   1. data/ev of the last Pages artifact (exact copy of what is online)
#   2. else a copy of the live site (scripts/ev-mirror.mjs, cache-busted)
#   3. else a warning: deployed without the layer until the next update-ev run
# Never fails (the fuel deploy must not depend on the charging layer).
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
web=$(cd "$here/../.." && pwd)
target="${FUEL_DATA_DIR:-$web/public/data}/ev" # FUEL_DATA_DIR: same override as the Node pipeline
site=$(mktemp -d)
trap 'rm -rf "$site"' EXIT

if bash "$here/last-pages-site.sh" "$site" && [ -f "$site/data/ev/meta.json" ]; then
  rm -rf "$target"
  mkdir -p "$(dirname "$target")"
  cp -R "$site/data/ev" "$target"
  echo "Charging layer carried over from the last Pages artifact ($(find "$target" -name '*.json' | wc -l) files)."
else
  echo "Last Pages artifact unusable for data/ev — copying the live site instead."
  node "$web/scripts/ev-mirror.mjs"
fi
exit 0
