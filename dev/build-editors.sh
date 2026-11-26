#!/bin/sh
# Build the Puter editors from a checkout of HeyPuter/everything into editors/<name>/:
#  1. copy the editor as committed at HEAD into .build/ (the checkout's uncommitted changes never ship),
#  2. apply patches/<name>/*.patch (fails loudly when upstream moved on and a patch no longer fits),
#  3. vite build, then swap js.puter.com for our Nextcloud shim and reword "Puter" to "Nextcloud".
# usage: dev/build-editors.sh [editor...]   (EVERYTHING=path/to/everything)
set -eu
EVERYTHING="${EVERYTHING:-$HOME/Documents/tech/everything}"
APP="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="${BUILD:-$APP/.build}"  # separate BUILD dirs let editors build in parallel
[ $# -gt 0 ] || set -- spreadsheet documents presentation

for e in "$@"; do
  out="$APP/editors/$e"
  (cd "$EVERYTHING/src/$e" && { [ -d node_modules ] || npm ci --no-audit --no-fund; })
  rm -rf "$BUILD/src/$e" "$BUILD/dev" && mkdir -p "$BUILD"
  git -C "$EVERYTHING" archive HEAD dev "src/$e" | tar -x -C "$BUILD"
  ln -s "$EVERYTHING/src/$e/node_modules" "$BUILD/src/$e/node_modules"
  for p in "$APP/patches/$e"/*.patch; do
    [ -e "$p" ] || continue
    patch -s -p1 -N -d "$BUILD" < "$p" || { echo "$e: $(basename "$p") does not apply to this checkout" >&2; exit 1; }
  done
  # Whole-file replacements (overrides/<name>/<path>), e.g. version history on Nextcloud's versions. Each must
  # replace a file upstream still has; the build then fails on any export upstream's callers need and it lacks.
  if [ -d "$APP/overrides/$e" ]; then
    (cd "$APP/overrides/$e" && find . -type f) | while read -r f; do
      [ -f "$BUILD/src/$e/$f" ] || { echo "$e: override $f replaces nothing upstream" >&2; exit 1; }
      cp "$APP/overrides/$e/$f" "$BUILD/src/$e/$f"
    done
  fi
  # Speak of Nextcloud, in the source copy (before the build, so the hashed asset names change with the
  # text; rewriting built assets would leave browsers on their cached copies). Only the whole word "Puter":
  # identifiers like openFromPuter and lowercase puter.com URLs stay. The back buttons get one label the
  # shim knows.
  find "$BUILD/src/$e" -path '*/node_modules' -prune -o -type f \( -name '*.js' -o -name '*.json' -o -name '*.html' \) -print \
    | xargs perl -pi -e 's#Back to all spreadsheets|Back to presentations|All Documents#Back to Files#g; s#\bPuter\b#Nextcloud#g'
  (cd "$BUILD/src/$e" && npx vite build --outDir "$out" --emptyOutDir --logLevel warn)
  rm -rf "$out/fixtures" "$out/playground.html"  # documents' dev playground and its sample files

  # index.html is not hashed (and served no-cache): load our shim instead of Puter's SDK (keeping
  # defer/async/onload: presentation waits on them) and drop the remote analytics.
  perl -0pi -e '
    s#src="https://js\.puter\.com/v2/"#src="../../js/puter-nextcloud.js"#;
    s#<script async src="https://plausible\.io/[^"]*"></script>\s*##;
  ' "$out/index.html"
  grep -q 'puter-nextcloud.js' "$out/index.html" || { echo "$e: Puter SDK tag not found, shim not injected" >&2; exit 1; }
  git -C "$EVERYTHING" rev-parse HEAD > "$out/.source-commit"
  echo "built $e ($(du -sh "$out" | cut -f1)) from $(cat "$out/.source-commit")"
done
sh "$APP/dev/stamp-shim.sh"
