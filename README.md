<img src="assets/icon.svg" width="64" height="64" alt="">

# Puter Office for Nextcloud

Opens office files from Nextcloud Files in the [Puter](https://github.com/HeyPuter/everything) editors.
Spreadsheet (`.xlsx`), Documents (`.docx`) and Presentation (`.pptx`). Nextcloud 35.

## How it works

The Puter editors only talk to a global `window.puter`. `js/puter-nextcloud.js` provides one backed by
Nextcloud (WebDAV for files, the session for auth), and `dev/build-editors.sh` swaps it in for
`js.puter.com` at build time. The editors are not forked.

- `src/files.js` → `js/puteroffice-files.mjs`: the "Open with Puter" default action in Files.
- "New spreadsheet / document / presentation" are Nextcloud template creators
  (`lib/Listener/TemplateListener.php`): they appear in the Files "+" menu (with Nextcloud's name prompt)
  and in the Office app. A new file gets the blank from `blank/`, which each editor saved itself.
- The editors' Open / Save as dialogs browse Nextcloud. They are drawn in an iframe: the editors were
  written for Puter's separate-window dialogs and treat a click in their own window as "dialog closed".
- Editor settings (`puter.kv`) are Nextcloud user preferences (`lib/Controller/KvController.php`), so
  they follow the user across browsers.
- `dev/stamp-shim.sh` versions the shim URL (`?v=<hash>`) in each editor; the editors' `index.html` is
  served `no-cache`. Nextcloud caches `.js` for 6 months, so an unversioned shim never updates.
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
- Public links: on a share's page (Files' public view) the same action opens `/apps/puteroffice/s/{token}`
  (`PublicEditorController`, a `PublicShareController`: core's token and password checks). The editor reads
  and writes through the share's public WebDAV as "Guest"; a file link opens straight in the editor. Guests
  get no version history, Share or AI, and keep their settings in the browser.
- AI (Presentation's assistant, Spreadsheet's and Documents' AI tools) runs through Nextcloud's task
  processing: `lib/Controller/AiController.php` runs `core:text2text:chatwithtools` synchronously with
  whatever provider the admin configured (e.g. Assistant + OpenAI/LocalAI integration). Without one, the
  editors' AI features stay hidden. Replies come whole, not streamed.
- Each editor's top-left back button reads "Back to Files": it runs the editor's own close flow (saves
  pending edits, asks when that fails) and returns to the document's folder in Files.
- Live co-editing (Documents): everyone who opens a `.docx` edits it together, with carets, names and
  avatars. The first to open it starts a room from the file (`lib/Controller/CollabController.php`, tables
  from `lib/Migration`); later openers join it. Access is the file's: who can change it edits, who can only
  read it follows. One tab saves for everyone (the editor's own election); when it leaves, another takes
  over. A room lasts while people are in it. The editor's collab client is unchanged: only its transport
  (`overrides/documents/src/collab/api.js`, polling once a second) and room lookup (`room-memory.js`) are
  Nextcloud's. Guests on public links edit alone.
- Saves use `If-Match`, so a file changed elsewhere is never silently overwritten.
- Version history is Nextcloud's: `overrides/<editor>/src/lib/versions.js` replace the editors' snapshot
  files with Nextcloud's versions (the shim's `puter.nextcloud.versions`). Every save is a version; a named
  version is a Nextcloud version label; the editors' own labels ("Before restore") never replace a name.
- New files land in the editors' own folders in the user's home: `Spreadsheets/`, `Documents/`, `Presentations/`.
- `editors/.htaccess` lets Apache serve file types outside Nextcloud's static whitelist (`.dic`, `.json`, …).
  nginx needs nothing.

## Known issues

- Documents' File › Close and Spreadsheet's/Presentation's home screens are still reachable and show the
  editors' own file lists; "Back to Files" is the way out to Nextcloud.
- Translated UIs (e.g. Chinese) keep their own back-button label, so there it opens the editor's home.
- Version history from before 0.5.0 left snapshot files in hidden `Spreadsheets/.versions/` and
  `Documents/.versions*/` folders; they are no longer read or written and can be deleted.
- Documents opens files it can't round-trip exactly as read-only (its own safety check).
- Live co-editing is Documents only so far; Spreadsheet has its own (operation-based) room protocol still
  to port. Someone who leaves by closing the tab, without a goodbye, stays in others' avatars for up to 30 s,
  and saving waits for them to drop out. A room's update log is not compacted (rooms last one session).

## Develop

```sh
npm install
npm run build:editors      # needs ~/Documents/tech/everything (or EVERYTHING=…)
npm run build              # Files integration bundle
npm run check              # shim self-check, no server needed
DOCKER_CONFIG=$PWD/.docker npm run deploy   # copy into the local AIO container + enable
```

## Local Nextcloud (AIO on Kiri)

- Nextcloud: https://nextcloud-aio-apache.kiri.local (user `admin`)
- AIO admin: https://aio.kiri.local (a Caddy container `aio` fronting the mastercontainer's self-signed :8080)
- AI: `integration_openai` points at OpenRouter (`openai/gpt-4o-mini`); the key is in Nextcloud's
  sensitive app config.
- Admin password: `docker exec nextcloud-aio-mastercontainer php -r '$c=json_decode(file_get_contents("/mnt/docker-aio-config/data/configuration.json"),true); echo $c["secrets"]["NEXTCLOUD_PASSWORD"];'`
- `.docker/` is a copy of the Docker config without `credsStore` (no credential helper installed).
- Kiri answers "already connected to network" with 409 where Docker uses 403, which AIO doesn't expect.
  `DockerActionManager.php` in the mastercontainer is patched (`kiri-dev-patch`); an AIO image update
  drops the patch: re-apply with the `sed` in git history / this README if `/containers` errors again:
  `docker exec -u root nextcloud-aio-mastercontainer sed -i 's/if (\$e->getCode() !== 403) {/if (!in_array($e->getCode(), [403, 409], true)) {/' /var/www/docker-aio/php/src/Docker/DockerActionManager.php`
