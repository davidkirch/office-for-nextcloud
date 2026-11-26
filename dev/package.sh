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
cp -R appinfo lib js editors blank templates LICENSE NOTICE README.md "$stage/puteroffice/"

# AGPL section 13: the editors' About dialogs link to source/index.html, which offers this repository as
# packaged (source.tar.gz: tracked and new files of the working tree) and the upstream editors at the built
# commit. Its own .htaccess, like editors/.htaccess: Nextcloud's root rules 404 .tar.gz and .txt here.
src=$stage/puteroffice/source
mkdir "$src"
printf '%s\n' '# Serve these files as-is (Nextcloud hands file types outside its whitelist to index.php).' 'RewriteEngine On' > "$src/.htaccess"
cp LICENSE "$src/LICENSE.txt"
cp NOTICE "$src/NOTICE.txt"
git ls-files -co --exclude-standard | while IFS= read -r f; do [ -f "$f" ] && printf '%s\n' "$f"; done \
	| COPYFILE_DISABLE=1 tar --no-xattrs -czf "$src/source.tar.gz" -T -
head=$(git rev-parse --short HEAD)$(git diff --quiet HEAD -- . 2>/dev/null || echo '+local changes')
up=https://github.com/HeyPuter/everything/tree/$revision/src
cat > "$src/index.html" <<EOF
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Office for Nextcloud: source code</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:42rem;margin:2rem auto;padding:0 16px;color:#222;background:#fff}
@media (prefers-color-scheme:dark){body{color:#ddd;background:#171717}a{color:#8ab4f8}}code{font-size:.9em}</style></head>
<body>
<h1>Office for Nextcloud: source code</h1>
<p>Version $version (build of $head). Licensed under the
<a href="https://www.gnu.org/licenses/agpl-3.0.html">GNU Affero General Public License v3.0</a>; you may
download, change and share it under that license.</p>
<h2>Corresponding source</h2>
<ul>
<li><a href="source.tar.gz">source.tar.gz</a>: this app as packaged: the Nextcloud integration, the
<code>patches/</code> and <code>overrides/</code> applied to the editors, and the build scripts
(<code>dev/build-editors.sh</code>, <code>dev/package.sh</code>).</li>
<li>The upstream editors at commit <code>$revision</code> of HeyPuter/everything:
<a href="$up/spreadsheet">Spreadsheet</a>, <a href="$up/documents">Documents</a>,
<a href="$up/presentation">Presentation</a> (AGPL-3.0-only, Copyright Puter Technologies Inc.).</li>
</ul>
<p>The editors were modified for Nextcloud: see <a href="NOTICE.txt">NOTICE</a>, and README.md in source.tar.gz.
Office for Nextcloud is not affiliated with or endorsed by Puter Technologies Inc.</p>
<p><a href="LICENSE.txt">License text</a></p>
</body></html>
EOF
archive=puteroffice-$version.tar.gz
COPYFILE_DISABLE=1 tar --no-xattrs -czf "$stage/$archive" -C "$stage" puteroffice
mv "$stage/$archive" "dist/$archive"
echo "Wrote dist/$archive"
