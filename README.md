<img src="assets/icon.svg" width="64" height="64" alt="">

# Office for Nextcloud

Opens office files from Nextcloud Files in the Spreadsheet, Documents and Presentation editors from
[HeyPuter/everything](https://github.com/HeyPuter/everything), modified for Nextcloud. Not affiliated with or
endorsed by Puter Technologies Inc.
Spreadsheet (`.xlsx`), Documents (`.docx`) and Presentation (`.pptx`). Nextcloud 33 to 35.

## How it works

The Puter editors only talk to a global `window.puter`. `js/puter-nextcloud.js` provides one backed by
Nextcloud (WebDAV for files, the session for auth), and `dev/build-editors.sh` swaps it in for
`js.puter.com` at build time. The editors are not forked.

- `src/files.js` → `js/puteroffice-files.mjs`: the "Open in Office" default action in Files.
- "New spreadsheet / document / presentation" are Nextcloud template creators
  (`lib/Listener/TemplateListener.php`): they appear in the Files "+" menu (with Nextcloud's name prompt)
  and in the Office app. A new file gets the blank from `blank/`, which each editor saved itself.
- The editors' Open / Save as dialogs browse Nextcloud. They are drawn in an iframe: the editors were
  written for Puter's separate-window dialogs and treat a click in their own window as "dialog closed".
- Editor settings (`puter.kv`) are Nextcloud user preferences (`lib/Controller/KvController.php`), so
  they follow the user across browsers.
- `dev/stamp-shim.sh` versions the shim URL (`?v=<hash>`) in each editor. Apache serves the editors'
  `index.html` with `Cache-Control: no-cache`. Nextcloud caches `.js` for 6 months, so an unversioned shim never updates.
- `editors/<name>/`: the built editor, served statically. Opened as `index.html?path=/Folder/file.xlsx`.
- `dev/build-editors.sh` builds each editor from the everything checkout's committed `HEAD` (copied to
  `.build/`), applies `patches/<name>/*.patch` (the build stops if one no longer applies), and rewords
  "Puter" to "Nextcloud" before Vite hashes the assets. Patches: Open from Nextcloud (Documents), no "Ask AI" without an AI
  service (Presentation), Share in Nextcloud (all three), version help text (Spreadsheet, Documents).
- Files opens a document in the editor page `/apps/puteroffice/edit?fileId=…` (`EditorController`,
  `templates/editor.php`, `src/host.js`): Nextcloud's header, the editor in an iframe, and Files' own sidebar
  beside it. Share (Documents' Share menu, Spreadsheet's Share button, a Share button added to Presentation)
  opens that sidebar on Sharing; Back to Files goes to the document's folder. An editor opened on its own
  (`editors/<name>/index.html?path=…`) falls back to a popup of Files for sharing.
- Nextcloud 33-34 can't show Files' sidebar outside Files, so there `src/files.js` opens the editor over Files'
  file list instead (`edit?…&frame=1` redirects to the editor) and Share opens Files' sidebar beside it. Back
  to Files closes the editor; a reload shows Files, not the editor.
- Public links: on a share's page (Files' public view) the same action opens `/apps/puteroffice/s/{token}`
  (`PublicEditorController`, a `PublicShareController`: core's token and password checks). The editor reads
  and writes through the share's public WebDAV as "Guest"; a file link opens straight in the editor. Guests
  get no version history, Share or AI, and keep their settings in the browser.
- AI (Presentation's assistant, Spreadsheet's and Documents' AI tools) runs through Nextcloud's task
  processing: `lib/Controller/AiController.php` runs `core:text2text:chatwithtools` synchronously with
  whatever provider the admin configured (e.g. Assistant + OpenAI/LocalAI integration). Without one, the
  editors' AI features stay hidden. Replies come whole, not streamed.
- Each editor's back button runs the editor's own close flow (saves pending edits, asks when that fails)
  and returns to the open document's folder in Files (`puter.nextcloud.close()`, bound by the patches).
- Live co-editing (Documents): everyone who opens a `.docx` edits it together, with carets, names and
  avatars. The first to open it starts a room from the file (`lib/Controller/CollabController.php`, tables
  from `lib/Migration`); later openers join it. Access is the file's: who can change it edits, who can only
  read it follows. One tab saves for everyone (the editor's own election); when it leaves, another takes
  over. A room lasts while people are in it. The editor's collab client is unchanged: only its transport
  (`overrides/documents/src/collab/api.js`, polling once a second) and room lookup (`room-memory.js`) are
  Nextcloud's. The saving tab publishes each save's ETag in the room and the next saver adopts it, so a file
  changed outside the room gives a conflict, never an overwrite. Two people opening at once land in one room
  (unique `file_id`); an hourly job (`lib/BackgroundJob/CleanupRooms.php`) removes rooms nobody is in.
  Guests on public links edit alone, and open read-only while a room is open for the file.
- Saves use `If-Match` against the version the editor loaded or last saved (stats never move it), so a file
  changed elsewhere opens the editor's conflict dialog instead of being overwritten.
- Read-only files and view-only links open in each editor's viewer (`writable` from WebDAV permissions).
- Version history is Nextcloud's: `overrides/<editor>/src/lib/versions.js` replace the editors' snapshot
  files with Nextcloud's versions (the shim's `puter.nextcloud.versions`). Every save is a version; a named
  version is a Nextcloud version label; the editors' own labels ("Before restore") never replace a name.
- New files land in the editors' own folders in the user's home: `Spreadsheets/`, `Documents/`, `Presentations/`.
- `editors/.htaccess` lets Apache serve file types outside Nextcloud's static whitelist (`.dic`, `.json`, …).

## Install

Extract `puteroffice-<version>.tar.gz` into a Nextcloud 33-35 apps directory such as `custom_apps/`.
Ensure Nextcloud can read the extracted `puteroffice/` directory, then run `occ app:enable puteroffice`
as the web server user.

The [recommended Nextcloud nginx config](https://docs.nextcloud.com/server/latest/admin_manual/installation/nginx.html)
serves existing files in `custom_apps/puteroffice/editors/` directly. Its font location handles `.woff2`,
and its general `try_files` location handles `.html`, `.dic`, `.aff`, `.json`, `.txt` and `.ttf`.
Keep the config's MIME types enabled, including its explicit mapping for `.mjs`. The stock nginx MIME
table can serve `.dic`, `.aff` and `.ttf` as `application/octet-stream`. For a dedicated font type,
add `font/ttf ttf;` to the existing `types` block.

## Known issues

- Documents' File › Close and Spreadsheet's/Presentation's home screens are still reachable and show the
  editors' own file lists; "Back to Files" is the way out to Nextcloud.
- Version history from before 0.5.0 left snapshot files in hidden `Spreadsheets/.versions/` and
  `Documents/.versions*/` folders; they are no longer read or written and can be deleted.
- Documents opens files it can't round-trip exactly as read-only (its own safety check).
- Live co-editing is Documents only so far; Spreadsheet has its own (operation-based) room protocol still
  to port. Someone who leaves by closing the tab, without a goodbye, stays in others' avatars for up to 30 s,
  and saving waits for them to drop out. A room's update log is not compacted (rooms last one session).
- Documents shows "Connecting to the shared document…" for a moment after opening (at most 4 s) and ignores
  keys typed then; typing that starts before it clears loses its first characters.
- Disabling the app drops the co-editing tables (Nextcloud runs uninstall steps on disable); open rooms end.

## Develop

```sh
npm install
npm run build:editors      # needs ~/Documents/tech/everything (or EVERYTHING=…)
npm run build              # Files integration bundle
npm run check              # shim self-check, no server needed
npm run deploy             # copy into a local AIO container (nextcloud-aio-nextcloud) + enable
```

Run `npm run package` to build the app and write `dist/puteroffice-<version>.tar.gz`.
Packaging requires `xmllint` and uses the same `EVERYTHING` checkout as `build:editors`.
Use `npm run package -- --skip-editors` or `SKIP_EDITORS=1 npm run package` to reuse all three
editor builds when they share an upstream revision.

## License

AGPL-3.0-only (`LICENSE`); `NOTICE` has the copyright and modification notices.

The editors are [HeyPuter/everything](https://github.com/HeyPuter/everything)'s Spreadsheet, Documents and
Presentation (AGPL-3.0-only, Copyright Puter Technologies Inc.; the repository root's MIT license does not
cover them). Their corresponding source is the upstream commit in `editors/<name>/.source-commit` plus this
repository's `patches/`, `overrides/` and `dev/build-editors.sh`.

AGPL section 13 requires offering that source to everyone who uses the editors over the network. Each
package therefore ships `source/index.html` and `source/source.tar.gz` (this repository as packaged), and every
editor's About dialog links to `source/index.html` (`patches/<name>/source-code-link.patch`). Keep that link working when
changing the package or the About dialogs.

"Puter" is Puter Technologies' name: it appears only to say where the editors come from. The app's own name
(Office for Nextcloud) and its Files action (Open in Office) avoid it; the build renames "Puter" to
"Nextcloud" inside the editors.
