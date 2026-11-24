#!/bin/sh
# Build the Puter editors from a checkout of HeyPuter/everything into editors/<name>/,
# loading our Nextcloud-backed puter shim instead of js.puter.com.
# usage: dev/build-editors.sh [editor...]   (EVERYTHING=path/to/everything)
set -eu
SRC="${EVERYTHING:-$HOME/Documents/tech/everything}/src"
APP="$(cd "$(dirname "$0")/.." && pwd)"
[ $# -gt 0 ] || set -- spreadsheet documents presentation

for e in "$@"; do
  out="$APP/editors/$e"
  (cd "$SRC/$e" && { [ -d node_modules ] || npm ci --no-audit --no-fund; } && npx vite build --outDir "$out" --emptyOutDir --logLevel warn)
  perl -0pi -e '
    s#src="https://js\.puter\.com/v2/"#src="../../js/puter-nextcloud.js"#;  # keeps defer/async/onload: presentation waits on them
    s#<script async src="https://plausible\.io/[^"]*"></script>\s*##;
  ' "$out/index.html"
  rm -rf "$out/fixtures" "$out/playground.html"  # documents' dev playground and its sample files
  grep -q 'puter-nextcloud.js' "$out/index.html" || { echo "$e: Puter SDK tag not found, shim not injected" >&2; exit 1; }
  git -C "$SRC" rev-parse HEAD > "$out/.source-commit"
  echo "built $e ($(du -sh "$out" | cut -f1)) from $(cat "$out/.source-commit")"
done
sh "$APP/dev/stamp-shim.sh"
