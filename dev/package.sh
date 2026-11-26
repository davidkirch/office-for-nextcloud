#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

fail() { echo "$*" >&2; exit 1; }
case "${1:-}" in
	--skip-editors) SKIP_EDITORS=1; shift ;;
esac
[ "$#" -eq 0 ] || fail "Usage: $0 [--skip-editors]"
version=$(xmllint --xpath 'string(/info/version)' appinfo/info.xml)
case "$version" in
	''|*[!a-zA-Z0-9.+-]*) fail "Invalid version in appinfo/info.xml: $version" ;;
esac

npm ci
[ "${SKIP_EDITORS:-0}" = 1 ] || npm run build:editors
npm run build

revision=
for editor in spreadsheet documents presentation; do
	dir=editors/$editor
	[ -f "$dir/index.html" ] || fail "Missing $dir/index.html"
	[ -f "$dir/.source-commit" ] || fail "Missing $dir/.source-commit"
	commit=$(cat "$dir/.source-commit")
	case "$commit" in
		*[!0-9a-f]*) fail "Invalid $dir/.source-commit" ;;
	esac
	[ "${#commit}" -eq 40 ] || fail "Invalid $dir/.source-commit"
	[ "${revision:-$commit}" = "$commit" ] || fail "$dir was built from $commit, expected $revision"
	revision=$commit
done
sh dev/stamp-shim.sh
shim=$(shasum js/puter-nextcloud.js | cut -c1-12)
for editor in spreadsheet documents presentation; do
	page=editors/$editor/index.html
	grep -Fq "src=\"../../js/puter-nextcloud.js?v=$shim\"" "$page" || fail "$page does not reference the stamped shim"
done
for bundle in js/puteroffice-files.mjs js/puteroffice-host.mjs; do
	[ -s "$bundle" ] || fail "Missing or empty $bundle"
done
if [ -d js/chunks ]; then
	find js/chunks -type f | while IFS= read -r chunk; do
		references=$(find js -name '*.mjs' -type f ! -path "$chunk" \
			-exec grep -lF "/${chunk##*/}" {} + || :)
		[ -n "$references" ] || fail "Unreferenced Vite chunk: $chunk"
	done
fi
echo "Editor source revision: $revision"

mkdir -p dist
stage=$(mktemp -d dist/.package.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
trap 'exit 1' HUP INT TERM
mkdir "$stage/puteroffice"
cp -R appinfo lib js editors blank templates LICENSE README.md "$stage/puteroffice/"
archive=puteroffice-$version.tar.gz
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$stage/$archive" -C "$stage" puteroffice
mv "$stage/$archive" "dist/$archive"
echo "Wrote dist/$archive"
