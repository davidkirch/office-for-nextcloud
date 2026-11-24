/**
 * window.puter for the Puter office editors, backed by Nextcloud.
 *
 * The editors only ever talk to the global `puter` (see src/lib/puter.js /
 * src/cloud.js in HeyPuter/everything). This file implements the slice of it
 * they use: fs over WebDAV, auth from the Nextcloud session, kv in
 * localStorage, and "Open with" launches. Anything left out (ai, workers,
 * hosting, sharing, pickers) the editors feature-detect and hide.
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
  const launch = new URLSearchParams(location.search).get('path');
  const cfg = { webroot };
  let DAV;
  // rel path -> etag of the version this page last saw (read, stat or wrote). The editors stat before an
  // explicit "overwrite theirs", so that still goes through; a change landing after that is refused.
  const etags = new Map();

  const ready = (async () => {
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
  const url = (r) => `${DAV}/${r.split('/').map(encodeURIComponent).join('/')}`;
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
      const r = href.slice(href.indexOf(davPath) + davPath.length).split('/').filter(Boolean).join('/');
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
      const r = rel(path);
      const res = await dav('GET', r);
      const etag = res.headers.get('ETag');
      if (etag) etags.set(r, etag);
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

  const kvKey = (k) => `puteroffice:${cfg.uid}:${k}`;

  window.puter = {
    env: 'app', // the editors' "inside a desktop" mode: no sign-in/out, window title follows the file
    appID: 'puteroffice',
    auth: {
      isSignedIn: () => true,
      signIn: async () => true,
      signOut() {},
      getUser: async () => { await ready; return { username: cfg.uid, uuid: cfg.uid, email: cfg.email || '', display_name: cfg.displayName }; },
    },
    // ponytail: per-browser settings; move to OCS user preferences when settings should follow the user.
    kv: {
      // ready first: the key is per user
      async get(k) { await ready; try { const v = localStorage.getItem(kvKey(k)); return v === null ? null : JSON.parse(v); } catch { return null; } },
      async set(k, v) { await ready; try { localStorage.setItem(kvKey(k), JSON.stringify(v)); } catch {} return true; },
      async del(k) { await ready; try { localStorage.removeItem(kvKey(k)); } catch {} return true; },
    },
    fs,
    ui: {
      setWindowTitle(t) { document.title = t; },
      onLaunchedWithItems(cb) {
        if (launch) fs.stat(launch).then((it) => cb([it]), (e) => console.error('[puteroffice] launch file', e));
      },
    },
  };
})();
