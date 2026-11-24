// Runs js/puter-nextcloud.js against a fake Nextcloud and checks paths and the never-clobber write guards.
// usage: node dev/check-shim.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const files = new Map([['Budget.xlsx', { body: 'v1', etag: '"e1"' }]]) // the fake server's state
const prefs = new Map() // the fake KvController
const log = []
const multistatus = (rel, f) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response>
  <d:href>/nc/remote.php/dav/files/admin/${encodeURI(rel)}</d:href><d:propstat><d:prop><d:getetag>${f.etag}</d:getetag>
  <oc:fileid>42</oc:fileid><d:getcontentlength>${f.body.length}</d:getcontentlength><d:resourcetype/></d:prop></d:propstat></d:response></d:multistatus>`

async function fakeFetch(url, { method = 'GET', headers = {}, body } = {}) {
	const u = new URL(url, 'https://nc.test')
	log.push({ method, path: u.pathname, headers })
	if (u.pathname === '/nc/index.php/csrftoken') return Response.json({ token: 'tok' })
	if (u.pathname.startsWith('/nc/ocs/')) return Response.json({ ocs: { data: { id: 'admin', 'display-name': 'Admin' } } })
	if (u.pathname === '/nc/index.php/apps/puteroffice/kv') {
		if (method === 'PUT') { const { key, value } = JSON.parse(body); prefs.set(key, value); return Response.json({ ok: true }) }
		const key = u.searchParams.get('key')
		if (method === 'DELETE') { prefs.delete(key); return Response.json({ ok: true }) }
		return Response.json({ value: prefs.get(key) ?? null })
	}
	const rel = decodeURIComponent(u.pathname.replace('/nc/remote.php/dav/files/admin/', ''))
	const f = files.get(rel)
	if (method === 'MKCOL') return new Response(null, { status: 405 })
	if (method === 'PROPFIND') return f ? new Response(multistatus(rel, f), { status: 207 }) : new Response(null, { status: 404 })
	if (method === 'GET') return f ? new Response(f.body, { headers: { ETag: f.etag } }) : new Response(null, { status: 404 })
	if (method === 'PUT') {
		if (headers['If-None-Match'] === '*' && f) return new Response(null, { status: 412 })
		if (headers['If-Match'] && headers['If-Match'] !== f?.etag) return new Response(null, { status: 412 })
		files.set(rel, { body: await body.text(), etag: `"e${Math.random()}"` })
		return new Response(null, { status: 201 })
	}
	throw new Error(`unexpected ${method} ${u.pathname}`)
}

const dom = new JSDOM('<!doctype html>', { url: 'https://nc.test/nc/custom_apps/puteroffice/editors/spreadsheet/index.html?path=/Budget.xlsx', runScripts: 'outside-only' })
dom.window.fetch = fakeFetch
dom.window.Blob = Blob // jsdom's Blob has no .text()
dom.window.eval(readFileSync(new URL('../js/puter-nextcloud.js', import.meta.url), 'utf8'))
const { puter } = dom.window

// Paths: absolute, home-relative and app-relative spellings all hit the user's home; items come back absolute.
const item = await puter.fs.stat('~/Budget.xlsx')
assert.equal(item.path, '/admin/Budget.xlsx')
assert.equal(item.uid, '42')
assert.equal((await puter.fs.read('/admin/Budget.xlsx')).size, 2)
assert.equal(log.at(-1).headers.requesttoken, 'tok')

// Overwrite sends the etag this page saw; an outside change in between is refused, not clobbered.
await puter.fs.write('Budget.xlsx', new Blob(['v2']), { overwrite: true })
assert.equal(log.findLast((r) => r.method === 'PUT').headers['If-Match'], '"e1"')
assert.equal(files.get('Budget.xlsx').body, 'v2')
files.set('Budget.xlsx', { body: 'theirs', etag: '"outside"' })
await assert.rejects(puter.fs.write('Budget.xlsx', new Blob(['mine']), { overwrite: true }), { code: 'file_changed' })
assert.equal(files.get('Budget.xlsx').body, 'theirs')

// A new file never replaces an existing one; dedupe picks a free name instead.
await assert.rejects(puter.fs.write('Budget.xlsx', new Blob(['x']), { overwrite: false }), { code: 'item_with_same_name_exists' })
const copy = await puter.fs.write('Budget.xlsx', new Blob(['x']), { dedupeName: true, createMissingParents: true })
assert.equal(copy.path, '/admin/Budget (1).xlsx')

// Settings round-trip as JSON through the server, with the request token.
assert.equal(await puter.kv.get('spreadsheet:settings:v1'), null)
await puter.kv.set('spreadsheet:settings:v1', { theme: 'dark', n: 2 })
assert.deepEqual({ ...(await puter.kv.get('spreadsheet:settings:v1')) }, { theme: 'dark', n: 2 })
assert.equal(log.findLast((r) => r.method === 'PUT').headers.requesttoken, 'tok')
await puter.kv.del('spreadsheet:settings:v1')
assert.equal(await puter.kv.get('spreadsheet:settings:v1'), null)

// Pickers settle (with undefined) on cancel, as the editors' `undefinedOnCancel` expects.
const pick = puter.ui.showOpenFilePicker({ accept: ['.xlsx'] })
const pickerDoc = dom.window.document.querySelector('iframe').contentDocument
pickerDoc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
assert.equal(await pick.undefinedOnCancel, undefined)
assert.equal(dom.window.document.querySelector('iframe'), null)

// "Back to Files" runs the editor's close handler (which saves, then calls puter.exit), not the editor's own click.
let closed = 0, ownClick = 0
puter.ui.onWindowClose(() => closed++)
const back = dom.window.document.createElement('button')
back.setAttribute('aria-label', 'Back to Files')
back.addEventListener('click', () => ownClick++)
dom.window.document.body.append(back)
back.click()
assert.deepEqual([closed, ownClick], [1, 0])
assert.equal(typeof puter.exit, 'function')

// The webroot comes from our own URL, never the query string.
assert.ok(log.every((r) => r.path.startsWith('/nc/')))
console.log('shim ok')
