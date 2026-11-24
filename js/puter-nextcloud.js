/**
 * window.puter for the Puter office editors, backed by Nextcloud.
 *
 * The editors only ever talk to the global `puter` (see src/lib/puter.js /
 * src/cloud.js in HeyPuter/everything). This file implements the slice of it
 * they use: fs over WebDAV, auth from the Nextcloud session, kv in user
 * preferences, Open/Save dialogs, "Open with" launches and closing back to
 * Files. Anything left out (ai, workers, hosting, sharing) the editors
 * feature-detect and hide.
 *
 * Paths: Puter speaks `/<user>/<path>` (absolute) or `<path>` (relative to the
 * app's data folder). Both map to the user's Nextcloud home, so a relative
 * `Spreadsheets/x.xlsx` lands in Files as /Spreadsheets/x.xlsx.
 *
 * The editor is served as a static file from <webroot>/<apps dir>/puteroffice/editors/<name>/,
 * so the webroot is read off our own URL (never from the query string: it decides where the
 * request token goes). The session comes from Nextcloud's own /csrftoken and OCS user endpoints.
 * ?path=/Documents/x.xlsx is the file to open (relative to the user's home).
 */
(() => {
  const webroot = location.pathname.split('/puteroffice/editors/')[0].replace(/\/[^/]*$/, '');
  const params = new URLSearchParams(location.search);
  const launch = params.get('path');
  // A public link (PublicEditorController): read and write through the share's public WebDAV, as a guest.
  const shareToken = /^[A-Za-z0-9]+$/.test(params.get('share') || '') ? params.get('share') : null;
  // A file link is the one file: its WebDAV root stands for it, under the file's own name (`launch`).
  const shareFile = shareToken && params.get('file') === '1' ? String(launch || '').replace(/^\/+/, '') || null : null;
  const cfg = { webroot, ...(shareToken ? { uid: 'share' } : {}) };
  let DAV;
  // rel path -> etag of the version this page last saw (read, stat or wrote). The editors stat before an
  // explicit "overwrite theirs", so that still goes through; a change landing after that is refused.
  const etags = new Map();

  const ready = (async () => {
    if (shareToken) {
      const tok = await fetch(`${webroot}/index.php/csrftoken`, { credentials: 'same-origin' });
      Object.assign(cfg, { requesttoken: (await tok.json()).token, displayName: 'Guest', email: '' });
      DAV = `${webroot}/public.php/dav/files/${shareToken}`;
      return;
    }
    const [tok, me] = await Promise.all([
      fetch(`${webroot}/index.php/csrftoken`, { credentials: 'same-origin' }),
      fetch(`${webroot}/ocs/v2.php/cloud/user?format=json`, { credentials: 'same-origin', headers: { 'OCS-APIRequest': 'true' } }),
    ]);
    if (me.status === 401) {
      location.href = `${webroot}/index.php/login?redirect_url=${encodeURIComponent(location.pathname + location.search)}`;
      await new Promise(() => {}); // leaving the page
    }
    const user = (await me.json()).ocs.data;
    Object.assign(cfg, { requesttoken: (await tok.json()).token, uid: user.id, displayName: user['display-name'] || user.id, email: user.email });
    DAV = `${webroot}/remote.php/dav/files/${encodeURIComponent(cfg.uid)}`;
  })();

  /* ---------- Back to Nextcloud ----------
   * Leaving goes to the Files folder of the document last opened or saved. The build gives each editor's back
   * button one label (BACK); a click on it closes the way the Puter desktop's window button does: the editor's
   * onWindowClose handler saves what is pending (asking when that fails), then calls puter.exit(). */
  const BACK = 'Back to Files';
  let current = launch ? rel(launch) : null;
  const noteDocument = (r) => { if (!/(^|\/)\./.test(r)) current = r; }; // not .versions/… and the like
  let onClose = null;
  /** The editor page around this editor (src/host.js), when the editor runs in its iframe; looked up late: it loads after us. */
  const host = () => { try { return window.parent !== window ? window.parent.puterOfficeHost ?? null : null; } catch { return null; } };
  const exit = () => {
    const dir = `/${current ? parent(current) : ''}`;
    if (host()) return host().close(dir);
    // Literal slashes in dir: Files' router mangles %2F into a doubled /apps/files/index.php/… address.
    const where = `?dir=${encodeURIComponent(dir).replace(/%2F/g, '/')}`;
    // The whole page, also from inside the public editor's iframe: back to the share's page, or to Files.
    window.top.location.href = shareToken
      ? `${webroot}/index.php/s/${shareToken}${shareFile ? '' : where}`
      : `${webroot}/index.php/apps/files/files${where}`;
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button, a, [role=menuitem]');
    const label = (b?.getAttribute('aria-label') || b?.getAttribute('title') || b?.textContent || '').trim();
    if (!label.startsWith(BACK)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (onClose) onClose(); else exit();
  }, true);

  const fail = (code, message, status) => Object.assign(new Error(message), { code, status });
  const notFound = (p) => fail('subject_does_not_exist', `${p} does not exist`, 404);

  /** Any Puter spelling -> path relative to the Nextcloud home, no leading/trailing slash. */
  function rel(path) {
    let p = String(path ?? '');
    if (p === '~' || p.startsWith('~/')) p = p.slice(1);
    else if (p === `/${cfg.uid}` || p.startsWith(`/${cfg.uid}/`)) p = p.slice(cfg.uid.length + 1);
    return p.split('/').filter(Boolean).join('/');
  }
  const puterPath = (r) => `/${cfg.uid}${r ? `/${r}` : ''}`;
  const url = (r) => (shareFile && r === shareFile ? DAV : `${DAV}/${r.split('/').map(encodeURIComponent).join('/')}`);
  const parent = (r) => r.split('/').slice(0, -1).join('/');

  async function dav(method, r, { headers = {}, body, ok = [] } = {}) {
    const res = await fetch(url(r), {
      method, body, credentials: 'same-origin',
      headers: { requesttoken: cfg.requesttoken, ...headers },
    });
    if (res.ok || ok.includes(res.status)) return res;
    if (res.status === 404) throw notFound(puterPath(r));
    if (res.status === 412) {
      throw headers['If-None-Match']
        ? fail('item_with_same_name_exists', `${puterPath(r)} already exists`, 412)
        : fail('file_changed', 'This file was changed somewhere else since it was opened. Save a copy to keep your edits.', 412);
    }
    throw fail(`http_${res.status}`, `${method} ${puterPath(r)} failed: ${res.status} ${res.statusText}`, res.status);
  }

  const PROPS = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:nc="http://nextcloud.org/ns"><d:prop>
    <d:getlastmodified/><d:getcontentlength/><d:getcontenttype/><d:resourcetype/><d:getetag/><oc:fileid/><oc:size/><nc:creation_time/>
  </d:prop></d:propfind>`;

  /** Multistatus XML -> FSItems (and remember etags). */
  function parse(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const davPath = decodeURIComponent(new URL(DAV, location.origin).pathname);
    return [...doc.getElementsByTagNameNS('DAV:', 'response')].map((resp) => {
      const href = decodeURIComponent(resp.getElementsByTagNameNS('DAV:', 'href')[0].textContent);
      const inShare = href.slice(href.indexOf(davPath) + davPath.length).split('/').filter(Boolean).join('/');
      const r = shareFile && !inShare ? shareFile : inShare; // a file link's root is the file
      const prop = (ns, n) => resp.getElementsByTagNameNS(ns, n)[0]?.textContent ?? null;
      const isDir = resp.getElementsByTagNameNS('DAV:', 'collection').length > 0;
      const etag = prop('DAV:', 'getetag');
      if (!isDir && etag) etags.set(r, etag);
      const modified = Math.floor(Date.parse(prop('DAV:', 'getlastmodified')) / 1000) || 0;
      const fileid = prop('http://owncloud.org/ns', 'fileid');
      return {
        id: fileid, uid: fileid, name: r.split('/').pop() || cfg.uid, path: puterPath(r), is_dir: isDir,
        size: Number(prop('DAV:', 'getcontentlength') ?? prop('http://owncloud.org/ns', 'size') ?? 0),
        type: isDir ? null : prop('DAV:', 'getcontenttype'),
        modified, created: Number(prop('http://nextcloud.org/ns', 'creation_time')) || modified,
      };
    });
  }

  const propfind = async (r, depth) => parse(await (await dav('PROPFIND', r, { headers: { Depth: String(depth), 'Content-Type': 'application/xml' }, body: PROPS })).text());

  async function byFileId(id) {
    const body = `<?xml version="1.0"?><d:searchrequest xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:basicsearch>
      <d:select><d:prop><oc:fileid/></d:prop></d:select>
      <d:from><d:scope><d:href>/files/${cfg.uid.replace(/[<&]/g, '')}</d:href><d:depth>infinity</d:depth></d:scope></d:from>
      <d:where><d:eq><d:prop><oc:fileid/></d:prop><d:literal>${Number(id)}</d:literal></d:eq></d:where>
    </d:basicsearch></d:searchrequest>`;
    const res = await fetch(`${cfg.webroot}/remote.php/dav/`, { method: 'SEARCH', body, credentials: 'same-origin', headers: { requesttoken: cfg.requesttoken, 'Content-Type': 'text/xml' } });
    const [hit] = res.ok ? parse(await res.text()) : [];
    if (!hit) throw notFound(`file #${id}`);
    return rel(hit.path);
  }

  async function exists(r) {
    return (await dav('PROPFIND', r, { headers: { Depth: '0' }, body: PROPS, ok: [404] })).status !== 404;
  }

  async function mkdirp(r) {
    const parts = r.split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) await dav('MKCOL', parts.slice(0, i).join('/'), { ok: [405] }); // 405 = already there
  }

  async function freeName(r) {
    if (!(await exists(r))) return r;
    const dot = r.lastIndexOf('.');
    const [stem, ext] = dot > r.lastIndexOf('/') ? [r.slice(0, dot), r.slice(dot)] : [r, ''];
    for (let n = 1; ; n++) if (!(await exists(`${stem} (${n})${ext}`))) return `${stem} (${n})${ext}`;
  }

  const fs = {
    async stat(path) {
      const r = path && typeof path === 'object' ? await byFileId(path.uid ?? path.id) : rel(path);
      return (await propfind(r, 0))[0];
    },
    async readdir(path) {
      return (await propfind(rel(path), 1)).slice(1);
    },
    async read(path) {
      if (isVersionUrl(path)) return versions.read(path); // the editors read a version like any file
      const r = rel(path);
      const res = await dav('GET', r);
      const etag = res.headers.get('ETag');
      if (etag) etags.set(r, etag);
      noteDocument(r);
      return res.blob();
    },
    async write(path, data, opts = {}) {
      let r = rel(path);
      if (opts.createMissingParents && parent(r)) await mkdirp(parent(r));
      if (opts.dedupeName) r = await freeName(r);
      const headers = {};
      // Never clobber: a new file must not exist yet; an overwrite must replace the version this page last saw.
      if (opts.overwrite === false && !opts.dedupeName) headers['If-None-Match'] = '*';
      else if (etags.has(r)) headers['If-Match'] = etags.get(r);
      const body = data instanceof Blob ? data : new Blob([data ?? '']);
      if (body.type) headers['Content-Type'] = body.type;
      await dav('PUT', r, { headers, body });
      noteDocument(r);
      return (await propfind(r, 0))[0];
    },
    async mkdir(path, opts = {}) {
      const r = rel(path);
      if (opts.createMissingParents) await mkdirp(r);
      else await dav('MKCOL', r, { ok: [405] });
      return (await propfind(r, 0))[0];
    },
    async delete(path) {
      for (const p of Array.isArray(path) ? path : [path]) { await dav('DELETE', rel(p)); etags.delete(rel(p)); }
    },
    async rename(path, newName) {
      const r = rel(path);
      const to = [parent(r), newName].filter(Boolean).join('/');
      await dav('MOVE', r, { headers: { Destination: new URL(url(to), location.origin).href, Overwrite: 'F' } });
      etags.delete(r);
      return (await propfind(to, 0))[0];
    },
  };

  for (const [k, f] of Object.entries(fs)) fs[k] = async (...args) => { await ready; return f(...args); };

  /* ---------- Versions ----------
   * The editors' version history runs on Nextcloud's own versions (build overrides replace their
   * lib/versions.js): Nextcloud keeps a version on every save, follows the file through renames and
   * moves, and expires old ones. A version is addressed by its DAV URL; only this user's are accepted. */
  const versionsRoot = () => `${webroot}/remote.php/dav/versions/${encodeURIComponent(cfg.uid)}/versions/`;
  const isVersionUrl = (p) => typeof p === 'string' && cfg.uid != null && p.startsWith(versionsRoot()) && !p.includes('..');
  const VERSION_PROPS = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:nc="http://nextcloud.org/ns"><d:prop>
    <d:getlastmodified/><d:getcontentlength/><nc:version-label/><nc:version-author/></d:prop></d:propfind>`;
  const davAt = async (url, method, { headers = {}, body } = {}) => {
    const res = await fetch(url, { method, body, credentials: 'same-origin', headers: { requesttoken: cfg.requesttoken, ...headers } });
    if (!res.ok) throw fail(`http_${res.status}`, `${method} version failed: ${res.status}`, res.status);
    return res;
  };
  const versions = {
    /** The file's versions, newest first: { path (DAV URL), at (ms), size, label, author, current }. */
    async list(file) {
      await ready;
      if (shareToken) return []; // a public link's guest sees no version history
      const item = await fs.stat(file && typeof file === 'object' ? (file.uid ? { uid: file.uid } : file.path) : file);
      const url = `${versionsRoot()}${encodeURIComponent(item.uid)}`;
      const xml = await (await davAt(url, 'PROPFIND', { headers: { Depth: '1', 'Content-Type': 'application/xml' }, body: VERSION_PROPS })).text();
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      return [...doc.getElementsByTagNameNS('DAV:', 'response')].map((resp) => {
        const href = resp.getElementsByTagNameNS('DAV:', 'href')[0].textContent;
        const stamp = Number(href.replace(/\/$/, '').split('/').pop());
        if (!Number.isFinite(stamp) || href.endsWith('/')) return null; // the collection itself
        const prop = (ns, n) => resp.getElementsByTagNameNS(ns, n)[0]?.textContent ?? '';
        return {
          path: new URL(href, location.origin).pathname, at: stamp * 1000,
          size: Number(prop('DAV:', 'getcontentlength')) || 0,
          label: prop('http://nextcloud.org/ns', 'version-label'),
          author: prop('http://nextcloud.org/ns', 'version-author'),
          current: stamp === item.modified,
        };
      }).filter(Boolean).sort((a, b) => b.at - a.at);
    },
    async read(url) {
      await ready;
      if (!isVersionUrl(url)) throw fail('forbidden', 'Not a version of this user', 403);
      return (await davAt(url, 'GET')).blob();
    },
    async label(url, label) {
      await ready;
      if (!isVersionUrl(url)) throw fail('forbidden', 'Not a version of this user', 403);
      const text = String(label ?? '').replace(/[<&>]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[c]);
      await davAt(url, 'PROPPATCH', { headers: { 'Content-Type': 'application/xml' },
        body: `<?xml version="1.0"?><d:propertyupdate xmlns:d="DAV:" xmlns:nc="http://nextcloud.org/ns"><d:set><d:prop><nc:version-label>${text}</nc:version-label></d:prop></d:set></d:propertyupdate>` });
    },
    /**
     * Name the version the file is now (its last save): Nextcloud's way of "save a version now". `replace: false`
     * (the editors' own labels, like "Before restore") keeps a name the user already gave that version.
     */
    async labelCurrent(file, label, { replace = true } = {}) {
      const current = (await versions.list(file)).find((v) => v.current);
      if (!current || !label || (current.label && !replace)) return current;
      await versions.label(current.path, label);
      return { ...current, label };
    },
    async remove(url) {
      await ready;
      if (!isVersionUrl(url)) throw fail('forbidden', 'Not a version of this user', 403);
      await davAt(url, 'DELETE');
    },
  };

  /** puter.kv -> per-user Nextcloud preferences (KvController). Values travel as JSON strings. */
  async function kv(method, key, value) {
    await ready;
    if (shareToken) { // a public link's guest has no Nextcloud preferences: this browser keeps them
      const k = `puteroffice:guest:${key}`;
      try {
        if (method === 'GET') return { value: localStorage.getItem(k) };
        if (method === 'PUT') localStorage.setItem(k, JSON.stringify(value)); else localStorage.removeItem(k);
      } catch { if (method === 'GET') return { value: null }; }
      return { ok: true };
    }
    const q = method === 'PUT' ? '' : `?key=${encodeURIComponent(key)}`;
    const res = await fetch(`${webroot}/index.php/apps/puteroffice/kv${q}`, {
      method, credentials: 'same-origin',
      headers: { requesttoken: cfg.requesttoken, 'Content-Type': 'application/json' },
      body: method === 'PUT' ? JSON.stringify({ key, value: JSON.stringify(value) }) : undefined,
    });
    if (!res.ok) throw fail(`http_${res.status}`, `Settings ${method} failed: ${res.status}`, res.status);
    return res.json();
  }

  /* ---------- Open / Save dialogs ----------
   * Drawn inside an iframe on purpose: the editors were written for Puter's dialogs, which are separate
   * windows, and Documents takes a click or key in its own window to mean "the dialog has closed".
   * Events inside the iframe stay in the iframe's document. */
  const PICKER_HTML = `<!doctype html><style>
    :root{color-scheme:light dark;font:14px system-ui,sans-serif}
    body{margin:0;height:100vh;display:grid;place-items:center;background:#0007}
    .box{background:Canvas;color:CanvasText;width:min(520px,94vw);height:min(560px,86vh);display:flex;flex-direction:column;border-radius:10px;box-shadow:0 10px 40px #0006}
    h2{font-size:16px;margin:16px 16px 2px}.where{padding:0 16px 10px;opacity:.7;word-break:break-all}
    ul{list-style:none;margin:0;padding:0;overflow:auto;flex:1;border-block:1px solid #8884}
    li button{all:unset;box-sizing:border-box;display:block;width:100%;padding:8px 16px;cursor:pointer}
    li button:hover,li button:focus-visible,li button[aria-pressed=true]{background:#8883}
    .msg{padding:16px;opacity:.7}footer{display:flex;gap:8px;padding:12px 16px}
    input{flex:1;padding:6px 8px;font:inherit}footer span{flex:1}
    button.b{padding:6px 14px;font:inherit}
  </style><div class="box" role="dialog" aria-modal="true" aria-labelledby="t"><h2 id="t"></h2><div class="where"></div>
  <ul></ul><footer><input aria-label="File name" hidden><span></span><button class="b cancel">Cancel</button><button class="b ok"></button></footer></div>`;

  /** Resolves the chosen (open) or written (save) FSItem, or undefined when cancelled. */
  function picker({ title, accept = [], save = null }) {
    return new Promise((settle) => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483647';
      const close = (item) => { frame.remove(); settle(item); };
      document.body.append(frame);
      {
        const d = frame.contentDocument;
        d.open(); d.write(PICKER_HTML); d.close(); // synchronous, unlike srcdoc + onload
        const $ = (s) => d.querySelector(s), list = $('ul'), input = $('input');
        const exts = accept.filter((a) => String(a).startsWith('.')).map((a) => a.toLowerCase());
        // Like Files: no dot-entries (e.g. Documents' .versions); files filtered by the accepted extensions.
        const shown = (it) => !it.name.startsWith('.') && (it.is_dir || !exts.length || exts.some((x) => it.name.toLowerCase().endsWith(x)));
        const msg = (text) => Object.assign(d.createElement('li'), { className: 'msg', textContent: text });
        let dir = launch ? parent(rel(launch)) : '', entries = [], chosen = null;

        async function show(r) {
          dir = r; chosen = null;
          $('.where').textContent = `/${r}`;
          list.replaceChildren(msg('Loading…'));
          try { entries = await fs.readdir(puterPath(r)); } catch (e) { list.replaceChildren(msg(e.message)); return; }
          const byName = (a, b) => a.name.localeCompare(b.name);
          const items = [...entries.filter((e) => e.is_dir && shown(e)).sort(byName), ...entries.filter((e) => !e.is_dir && shown(e)).sort(byName)];
          if (r) items.unshift({ name: '..', is_dir: true, up: true });
          list.replaceChildren(...(items.length ? items.map((it) => {
            const b = d.createElement('button');
            b.textContent = `${it.is_dir ? '📁 ' : ''}${it.name}`;
            b.onclick = () => {
              if (it.is_dir) return show(it.up ? parent(r) : [r, it.name].filter(Boolean).join('/'));
              list.querySelectorAll('[aria-pressed]').forEach((x) => x.removeAttribute('aria-pressed'));
              b.setAttribute('aria-pressed', 'true');
              chosen = it;
              if (save) input.value = it.name;
            };
            b.ondblclick = () => !it.is_dir && ok();
            const li = d.createElement('li'); li.append(b); return li;
          }) : [msg('Empty folder')]));
        }

        async function ok() {
          if (!save) return chosen && close(chosen);
          const name = input.value.trim();
          if (!name || name.includes('/') || name === '.' || name === '..') return input.focus();
          const existing = entries.find((e) => e.name === name);
          if (existing?.is_dir) return input.focus();
          if (existing && !frame.contentWindow.confirm(`"${name}" already exists. Replace it?`)) return;
          try {
            close(await fs.write(puterPath([dir, name].filter(Boolean).join('/')), save.data, { overwrite: !!existing }));
          } catch (e) { list.replaceChildren(msg(e.message)); }
        }

        $('h2').textContent = title;
        $('.ok').textContent = save ? 'Save' : 'Open';
        $('.ok').onclick = ok;
        $('.cancel').onclick = () => close(undefined);
        d.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(undefined); if (e.key === 'Enter' && e.target === input) ok(); });
        if (save) { input.hidden = false; input.value = save.name || ''; $('footer span').remove(); }
        frame.contentWindow.focus();
        (save ? input : $('.ok')).focus();
        show(dir);
      }
    });
  }
  // Puter's pickers carry `undefinedOnCancel`, which the editors await; ours already settles on cancel.
  const cancellable = (p) => Object.assign(p, { undefinedOnCancel: p });

  /* ---------- AI ----------
   * puter.ai.chat over Nextcloud's task processing (AiController runs core:text2text:chatwithtools with the
   * provider the admin configured). Exists only when that task type is available: the editors show their
   * AI features when puter.ai.chat exists. Replies come whole (not streamed); the editors accept that. */
  // ponytail: a synchronous request at load, because the editors decide at first render whether there is AI.
  const aiAvailable = !shareToken && (() => { // no AI for a public link's guest
    try {
      const x = new XMLHttpRequest();
      x.open('GET', `${webroot}/index.php/apps/puteroffice/ai`, false);
      x.send();
      return x.status === 200 && JSON.parse(x.responseText).available === true;
    } catch { return false; }
  })();

  const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('') : c == null ? '' : JSON.stringify(c));
  /** One message's content as OpenAI takes it: Anthropic-style images become image_url, cache markers go. */
  function contentOf(c) {
    if (!Array.isArray(c)) return textOf(c);
    const parts = c.map((p) => {
      if (typeof p === 'string') return { type: 'text', text: p };
      if (p?.type === 'image' && p.source?.data) return { type: 'image_url', image_url: { url: `data:${p.source.media_type};base64,${p.source.data}` } };
      if (p?.type === 'image_url') return { type: 'image_url', image_url: p.image_url };
      if (p?.type === 'document') return { type: 'text', text: '[An attached document was left out: this AI service takes text and images only.]' };
      return { type: 'text', text: textOf(p?.text ?? p?.content ?? '') };
    });
    return parts.every((p) => p.type === 'text') ? parts.map((p) => p.text).join('') : parts;
  }
  /** The editors' conversation (OpenAI shape, Claude-style tool results allowed) -> the chat-with-tools task's input. */
  function taskInput(messages, tools) {
    const system = [];
    const out = [];
    for (const m of messages) {
      if (m.role === 'system') { system.push(textOf(m.content)); continue; }
      if (m.role === 'tool') { out.push({ role: 'tool', tool_call_id: m.tool_call_id, content: textOf(m.content) }); continue; }
      if (Array.isArray(m.content) && m.content.some((p) => p?.type === 'tool_result')) {
        for (const p of m.content) if (p?.type === 'tool_result') out.push({ role: 'tool', tool_call_id: p.tool_use_id, content: textOf(p.content) });
        const rest = m.content.filter((p) => p?.type !== 'tool_result');
        if (rest.length) out.push({ role: m.role, content: contentOf(rest) });
        continue;
      }
      const msg = { role: m.role, content: contentOf(m.content) };
      if (m.tool_calls?.length) {
        msg.tool_calls = m.tool_calls.map((c) => {
          const a = c.function?.arguments ?? c.args ?? c.input ?? {};
          let args = a;
          if (typeof a === 'string') { try { args = a.trim() ? JSON.parse(a) : {}; } catch { args = {}; } }
          return { id: c.id, name: c.function?.name ?? c.name, args }; // the task type's shape; Nextcloud turns it back into OpenAI's
        });
      }
      out.push(msg);
    }
    let k = out.length; // tool results answering the last reply go in tool_message, after the history
    while (k > 0 && out[k - 1].role === 'tool') k--;
    return {
      system_prompt: system.join('\n\n'),
      history: out.slice(0, k).map((m) => JSON.stringify(m)),
      tool_message: k < out.length ? JSON.stringify(out.slice(k).map(({ tool_call_id, content }) => ({ tool_call_id, content }))) : '',
      tools: JSON.stringify(tools || []),
    };
  }
  async function aiChat(prompt, ...rest) {
    await ready;
    const options = rest.find((o) => o && typeof o === 'object' && !Array.isArray(o)) || {};
    const messages = typeof prompt === 'string' ? [{ role: 'user', content: prompt }] : prompt;
    const res = await fetch(`${webroot}/index.php/apps/puteroffice/ai/chat`, {
      method: 'POST', credentials: 'same-origin', signal: options.signal,
      headers: { requesttoken: cfg.requesttoken, 'Content-Type': 'application/json' },
      body: JSON.stringify(taskInput(messages, options.tools)),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(`http_${res.status}`, body.error || `The AI service did not answer (${res.status}).`, res.status);
    let calls = [];
    try { calls = body.tool_calls ? JSON.parse(body.tool_calls) : []; } catch { calls = []; }
    const tool_calls = calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } }));
    return { message: { role: 'assistant', content: body.output || '', ...(tool_calls.length ? { tool_calls } : {}) }, finish_reason: tool_calls.length ? 'tool_calls' : 'stop' };
  }

  window.puter = {
    ...(aiAvailable ? { ai: { chat: aiChat } } : {}),
    env: 'app', // the editors' "inside a desktop" mode: no sign-in/out, window title follows the file
    appID: 'puteroffice',
    exit,
    auth: {
      isSignedIn: () => true,
      signIn: async () => true,
      signOut() {},
      getUser: async () => {
        await ready;
        const name = shareToken ? cfg.displayName : cfg.uid; // a public link's visitor is "Guest", not the path prefix
        return { username: name, uuid: name, email: cfg.email || '', display_name: cfg.displayName };
      },
    },
    kv: {
      async get(k) { const { value } = await kv('GET', k); return value === null ? null : JSON.parse(value); },
      async set(k, v) { await kv('PUT', k, v); return true; },
      async del(k) { await kv('DELETE', k); return true; },
    },
    fs,
    // Not part of Puter's SDK: used by the build's overrides and patches.
    nextcloud: {
      versions,
      /**
       * This page takes over saving a co-edited file from the tab that saved it until now: that tab's writes are
       * already in this copy (through the room), so its new version of the file is no conflict.
       */
      takeOver(path) { etags.delete(rel(path)); },
      /**
       * Live co-editing rooms (lib/Controller/CollabController.php), used by overrides/<editor>/src/collab/*.
       * `input.path` (any Puter spelling) goes as the path in the user's home. Resolves the fetch Response.
       */
      collab(input, { keepalive = false } = {}) {
        const send = () => fetch(`${webroot}/index.php/apps/puteroffice/collab`, {
          method: 'POST', credentials: 'same-origin', keepalive,
          body: JSON.stringify(input.path === undefined ? input : { ...input, path: rel(input.path) }),
          headers: { requesttoken: cfg.requesttoken, 'Content-Type': 'application/json' },
        });
        // Synchronously once signed in: a goodbye sent as the page unloads gets no later turn to go out in.
        return cfg.requesttoken ? send() : ready.then(send);
      },
      /**
       * Nextcloud's own sharing for a file: in the editor page, Files' sidebar beside the editor; opened on its
       * own, a popup of Files whose sidebar opens on Sharing (src/files.js reads ?puteroffice-share). The popup
       * opens at once, inside the click: `path` may be a promise (a file saved first); a null path closes it.
       */
      share(path) {
        if (host()) {
          Promise.resolve(path).then((p) => p && fs.stat(p)).then((item) => item && host().share(`/${rel(item.path)}`))
            .catch((e) => console.error('[puteroffice] share', e));
          return;
        }
        const popup = window.open('about:blank', 'puteroffice-share', 'popup,width=560,height=820');
        // Never navigate the editor itself away: that would skip its close flow and any unsaved edits.
        if (!popup) return alert('Allow pop-ups for this site to share the file with Nextcloud.');
        (async () => {
          const p = await path;
          if (!p) return popup.close();
          const item = await fs.stat(p);
          const dir = `/${parent(rel(item.path))}`;
          popup.location.href = `${webroot}/index.php/apps/files/files?dir=${encodeURIComponent(dir).replace(/%2F/g, '/')}&puteroffice-share=${encodeURIComponent(item.uid)}`;
        })().catch((e) => { popup.close(); console.error('[puteroffice] share', e); });
      },
    },
    ui: {
      setWindowTitle(t) { document.title = t; host()?.title(t); },
      showOpenFilePicker({ multiple = false, accept = [] } = {}) {
        return cancellable(picker({ title: 'Open', accept }).then((it) => (it && multiple ? [it] : it)));
      },
      showSaveFilePicker(data, suggestedName) {
        return cancellable(picker({ title: 'Save as', save: { data, name: suggestedName } }));
      },
      onWindowClose(handler) { onClose = handler; },
      onLaunchedWithItems(cb) {
        if (launch) fs.stat(launch).then((it) => cb([it]), (e) => console.error('[puteroffice] launch file', e));
      },
    },
  };
  // A public link's guest cannot share: no Share buttons (the patches check for this function).
  if (shareToken) { delete window.puter.nextcloud.share; delete window.puter.nextcloud.collab; } // ponytail: guests on public links edit alone
})();
