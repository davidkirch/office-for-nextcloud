#!/bin/sh
# Point every editor at the current shim: ?v=<hash>. Nextcloud's .htaccess caches .js for 6 months,
# so an unversioned URL keeps serving an old shim after an update.
set -eu
cd "$(dirname "$0")/.."
v=$(shasum js/puter-nextcloud.js | cut -c1-12)
for f in editors/*/index.html; do
  perl -pi -e "s#puter-nextcloud\.js(\?v=[0-9a-f]*)?\"#puter-nextcloud.js?v=$v\"#" "$f"
  grep -q "puter-nextcloud.js?v=$v\"" "$f" || { echo "$f: shim not stamped" >&2; exit 1; }
done
echo "shim v=$v"
