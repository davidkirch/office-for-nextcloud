// Runs js/puter-nextcloud.js against a fake Nextcloud.
// usage: node dev/check-shim.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const files = new Map([
	['', { dir: true, id: '1' }],
	['Budget.xlsx', { body: 'v1', etag: '"e1"', id: '42' }],
	['admin', { dir: true, id: '43' }],
	['admin/Report.docx', { body: 'doc', etag: '"doc"', id: '44' }],
	['admin/Wrong.docx', { body: 'pdf', etag: '"pdf"', id: '45', type: 'application/pdf' }],
	['Copies', { dir: true, id: '46' }],
	['Copies/Other.docx', { body: 'other', etag: '"other"', id: '47' }],
	['share', { dir: true, id: '48' }],
	['share/Report.docx', { body: 'guest', etag: '"guest"', id: '49' }],
])
const prefs = new Map() // the fake KvController
let aiRequest = null // what the shim sent to AiController
let raceName, putHook, sessionExpired, username = 'admin', requestToken = 'tok'
const log = []
const home = '/nc/remote.php/dav/files/admin'
const multistatus = (root, entries, { viewOnly = false, singleFile = false } = {}) => {
	const rows = entries.map(([rel, f]) => `<d:response><d:href>${root}${singleFile ? '' : '/' + encodeURI(rel)}</d:href><d:propstat><d:prop>
		<d:getetag>${f.etag ?? ''}</d:getetag><oc:fileid>${f.id ?? '90'}</oc:fileid>
		<oc:permissions>${viewOnly ? 'G' : f.dir ? 'GCK' : 'GW'}</oc:permissions>
		<d:getcontentlength>${f.body?.length ?? 0}</d:getcontentlength><d:getcontenttype>${f.type ?? 'application/octet-stream'}</d:getcontenttype>
		<d:resourcetype>${f.dir ? '<d:collection/>' : ''}</d:resourcetype></d:prop></d:propstat></d:response>`)
	return `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${rows.join('')}</d:multistatus>`
}

async function fakeFetch(url, { method = 'GET', headers = {}, body } = {}) {
	const u = new URL(url, 'https://nc.test')
	log.push({ method, path: u.pathname, headers })
	if (u.pathname === '/nc/index.php/csrftoken') return Response.json({ token: requestToken })
	if (u.pathname.startsWith('/nc/ocs/')) return Response.json({ ocs: { data: { id: username, 'display-name': 'Admin' } } })
	if (sessionExpired) return new Response(null, { status: 401 })
	if (u.pathname === '/nc/remote.php/dav/' && method === 'SEARCH') return new Response(multistatus(home, [['Budget.xlsx', files.get('Budget.xlsx')]]), { status: 207 })
	if (u.pathname === '/nc/remote.php/dav/versions/admin/versions/42' && method === 'PROPFIND') {
		const v = (t, label) => `<d:response><d:href>/nc/remote.php/dav/versions/admin/versions/42/${t}</d:href><d:propstat><d:prop><d:getcontentlength>9</d:getcontentlength><nc:version-label>${label}</nc:version-label><nc:version-author>admin</nc:version-author></d:prop></d:propstat></d:response>`
		return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:nc="http://nextcloud.org/ns"><d:response><d:href>/nc/remote.php/dav/versions/admin/versions/42/</d:href></d:response>${v(100, '')}${v(300, 'Mine')}${v(200, '')}</d:multistatus>`, { status: 207 })
	}
	if (u.pathname.startsWith('/nc/remote.php/dav/versions/admin/versions/42/') && method === 'GET') return new Response('old')
	if (u.pathname === '/nc/index.php/apps/puteroffice/ai/chat') {
		aiRequest = JSON.parse(body)
		return Response.json({ output: '', tool_calls: JSON.stringify([{ id: 'c2', name: 'add_slide', args: { title: 'Hi' } }]) })
	}
	if (u.pathname === '/nc/index.php/apps/puteroffice/kv') {
		if (method === 'PUT') { const { key, value } = JSON.parse(body); prefs.set(key, value); return Response.json({ ok: true }) }
		const key = u.searchParams.get('key')
		if (method === 'DELETE') { prefs.delete(key); return Response.json({ ok: true }) }
		return Response.json({ value: prefs.get(key) ?? null })
	}
	const guestRoot = u.pathname.match(/^\/nc\/public\.php\/dav\/files\/[^/]+/)?.[0]
	const root = guestRoot ?? home
	if (guestRoot && headers['X-Requested-With'] !== 'XMLHttpRequest') return new Response(null, { status: 401 })
	const singleFile = guestRoot?.endsWith('/Single')
	const rel = singleFile ? 'admin/Report.docx' : decodeURIComponent(u.pathname.slice(root.length).replace(/^\//, ''))
	if (method === 'PUT' && raceName === rel) files.set(rel, { body: 'raced', etag: '"raced"' })
	const f = files.get(rel)
	if (method === 'MKCOL') return new Response(null, { status: 405 })
	if (method === 'PROPFIND') {
		if (!f) return new Response(null, { status: 404 })
		const children = f.dir && headers.Depth === '1'
			? [...files].filter(([r]) => r && r.split('/').slice(0, -1).join('/') === rel) : []
		return new Response(multistatus(root, [[rel, f], ...children], { singleFile, viewOnly: guestRoot?.endsWith('/Viewing') }), { status: 207 })
	}
	if (method === 'GET') return f ? new Response(f.body, { headers: { ETag: f.etag } }) : new Response(null, { status: 404 })
	if (method === 'PUT') {
		if (headers['If-None-Match'] === '*' && f) return new Response(null, { status: 412 })
		if (headers['If-Match'] && headers['If-Match'] !== f?.etag) return new Response(null, { status: 412 })
		const written = { ...f, body: await body.text(), etag: `"e${log.length}"` }
		const hook = await putHook?.(rel, written)
		if (hook && hook.status >= 400) return hook
		if (!hook) files.set(rel, written)
		return hook ?? new Response(null, { status: 201 })
	}
	throw new Error(`unexpected ${method} ${u.pathname}`)
}

const shim = readFileSync(new URL('../js/puter-nextcloud.js', import.meta.url), 'utf8')
const url = new URL('/nc/custom_apps/puteroffice/editors/documents/index.html', 'https://nc.test')
function install(win) {
	win.fetch = fakeFetch
	// Say an AI provider is available.
	win.XMLHttpRequest = class { open() {} send() { this.status = 200; this.responseText = '{"available":true}' } }
	win.Blob = Blob
	win.TextEncoder = TextEncoder
	win.eval(shim)
	return win.puter
}
const dom = new JSDOM('<!doctype html>', { url: url + '?path=/admin/Report.docx', runScripts: 'outside-only' })
install(dom.window)
const { puter } = dom.window
const launched = (p) => new Promise((resolve) => p.ui.onLaunchedWithItems(([item]) => resolve(item)))

// Paths: absolute, home-relative and app-relative spellings all hit the user's home; items come back absolute.
const item = await puter.fs.stat('~/Budget.xlsx')
assert.equal(item.path, '/admin/Budget.xlsx')
assert.equal(item.uid, '42')
assert.deepEqual([item.writable, item.immutable], [true, false])
assert.equal(puter.nextcloud.etag(item.path), null)
assert.equal((await launched(puter)).path, '/admin/admin/Report.docx')
assert.equal((await puter.fs.read('/admin/Budget.xlsx')).size, 2)
assert.equal(log.at(-1).headers.requesttoken, 'tok')

// Stat and directory listings see outside changes without changing the write baseline.
const saved = await puter.fs.write('Budget.xlsx', new Blob(['v2']), { overwrite: true })
assert.equal(log.findLast((r) => r.method === 'PUT').headers['If-Match'], '"e1"')
assert.equal(files.get('Budget.xlsx').body, 'v2')
assert.equal(puter.nextcloud.etag(item.path), saved.etag) // fallback when the PUT omits the header
files.set('Budget.xlsx', { body: 'theirs', etag: '"outside"', id: item.uid })
assert.equal((await puter.fs.stat(item.path)).etag, '"outside"')
assert.equal((await puter.fs.readdir('/admin')).find((f) => f.uid === item.uid).etag, '"outside"')
await assert.rejects(puter.fs.write(item.path, new Blob(['mine']), { overwrite: true }), {
	code: 'file_changed', conflict: true, status: 412,
})
assert.equal(files.get('Budget.xlsx').body, 'theirs')
assert.equal(puter.nextcloud.etag(item.path), saved.etag)
await puter.nextcloud.overwrite(item.path)
assert.equal(puter.nextcloud.etag(item.path), '"outside"')
putHook = (r, written) => {
	files.set(r, { ...written, body: 'new writer', etag: '"later"' })
	return new Response(null, { status: 204, headers: { 'OC-ETag': written.etag } })
}
const raced = await puter.fs.write(item.path, new Blob(['mine']))
putHook = undefined
assert.equal(raced.etag, '"later"') // stat after the write saw a third party
assert.notEqual(puter.nextcloud.etag(item.path), raced.etag)
await assert.rejects(puter.fs.write(item.path, 'mine again'), { code: 'file_changed' })
puter.nextcloud.adoptEtag(item.path, raced.etag)
await puter.fs.write(item.path, 'room handover')
assert.equal(log.findLast((r) => r.method === 'PUT').headers['If-Match'], raced.etag)

// A new file never replaces an existing one; dedupe picks a free name instead.
await assert.rejects(puter.fs.write('Budget.xlsx', new Blob(['x']), { overwrite: false }), { code: 'item_with_same_name_exists' })
raceName = 'Budget (1).xlsx'
const copy = await puter.fs.write('Budget.xlsx', new Blob(['x']), { dedupeName: true, createMissingParents: true })
raceName = undefined
assert.equal(copy.path, '/admin/Budget (2).xlsx')
assert.equal(files.get('Budget (1).xlsx').body, 'raced')
assert.equal(files.get('Budget.xlsx').body, 'room handover')
assert.ok(log.filter((r) => r.method === 'PUT').slice(-3).every((r) => r.headers['If-None-Match'] === '*'))

// Versions are Nextcloud's: newest first, the current one marked; a version reads like a file, but only this user's.
const vs = await puter.nextcloud.versions.list({ uid: '42' })
assert.equal(JSON.stringify(vs.map((v) => [v.at, v.label])), JSON.stringify([[300000, 'Mine'], [200000, ''], [100000, '']]))
assert.equal(vs.filter((v) => v.current).length, 0) // the fake file's mtime (0) matches none
assert.equal(await (await puter.fs.read(vs[1].path)).text(), 'old')
await assert.rejects(puter.nextcloud.versions.read('/nc/remote.php/dav/versions/bob/versions/7/1'), { code: 'forbidden' })
await assert.rejects(puter.nextcloud.versions.remove('/nc/remote.php/dav/versions/admin/versions/../../bob/x'), { code: 'forbidden' })

// AI: the editors' conversation (with a Claude-style tool result, as Presentation sends it) becomes the
// chat-with-tools task's input, and the task's tool calls come back in OpenAI's shape.
const reply = await puter.ai.chat([
	{ role: 'system', content: 'Be brief.' },
	{ role: 'user', content: [{ type: 'text', text: 'Add a slide', cache_control: { type: 'ephemeral' } }] },
	{ role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_deck', arguments: '{"all":true}' } }] },
	{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '3 slides' }] },
], { tools: [{ type: 'function', function: { name: 'add_slide', parameters: {} } }] })
assert.equal(aiRequest.system_prompt, 'Be brief.')
assert.equal(JSON.stringify(aiRequest.history.map((h) => JSON.parse(h))), JSON.stringify([
	{ role: 'user', content: 'Add a slide' },
	{ role: 'assistant', content: '', tool_calls: [{ id: 'c1', name: 'read_deck', args: { all: true } }] },
]))
assert.equal(aiRequest.tool_message, JSON.stringify([{ tool_call_id: 'c1', content: '3 slides' }]))
assert.equal(JSON.parse(aiRequest.tools)[0].function.name, 'add_slide')
assert.equal(reply.finish_reason, 'tool_calls')
assert.equal(JSON.stringify(reply.message.tool_calls), JSON.stringify([{ id: 'c2', type: 'function', function: { name: 'add_slide', arguments: '{"title":"Hi"}' } }]))
await puter.ai.chat('Describe this image', 'data:image/png;base64,abc', false, {})
assert.deepEqual(JSON.parse(aiRequest.history[0]).content, [
	{ type: 'text', text: 'Describe this image' },
	{ type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
])
await puter.ai.chat('Describe this image', 'https://images.example/picture.png')
assert.equal(JSON.parse(aiRequest.history[0]).content[1].image_url.url, 'https://images.example/picture.png')
const previous = aiRequest
await assert.rejects(puter.ai.chat('é'.repeat(2_000_000)), { code: 'request_too_large', status: 413 })
assert.equal(aiRequest, previous)

// Settings round-trip as JSON through the server, with the request token.
assert.equal(await puter.kv.get('spreadsheet:settings:v1'), null)
await puter.kv.set('spreadsheet:settings:v1', { theme: 'dark', n: 2 })
assert.deepEqual({ ...(await puter.kv.get('spreadsheet:settings:v1')) }, { theme: 'dark', n: 2 })
assert.equal(log.findLast((r) => r.method === 'PUT').headers.requesttoken, 'tok')
await puter.kv.del('spreadsheet:settings:v1')
assert.equal(await puter.kv.get('spreadsheet:settings:v1'), null)

// Open/Save As use the active folder. Save As checks the final filename, and commits one write.
async function pickerReady(win) {
	const frame = win.document.querySelector('iframe')
	frame.contentWindow.confirm = () => true
	const d = frame.contentDocument
	await new Promise((resolve) => setImmediate(resolve))
	assert.equal(d.querySelector('.ok').disabled, false)
	return d
}
const pick = puter.ui.showOpenFilePicker({ accept: ['.xlsx'] })
const pickerDoc = await pickerReady(dom.window)
assert.equal(pickerDoc.querySelector('.where').textContent, '/admin')
pickerDoc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
assert.equal(await pick.undefinedOnCancel, undefined)
assert.equal(dom.window.document.querySelector('iframe'), null)

const data = new Blob(['saved'], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
const save = puter.ui.showSaveFilePicker(data, 'Draft', { accept: ['.docx'] })
const saveDoc = await pickerReady(dom.window)
const input = saveDoc.querySelector('input')
const saveButton = saveDoc.querySelector('.ok')
const cancelButton = saveDoc.querySelector('.cancel')
input.value = 'Wrong'
saveButton.click()
assert.equal(input.value, 'Wrong.docx')
assert.match(saveDoc.querySelector('.error').textContent, /different file type/)
assert.equal(files.get('admin/Wrong.docx').body, 'pdf')
input.value = 'Draft'
let finishPut
putHook = () => new Promise((resolve) => { finishPut = resolve })
saveButton.click()
await new Promise((resolve) => setImmediate(resolve))
assert.ok(saveButton.disabled && cancelButton.disabled)
cancelButton.click()
const enter = new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
input.dispatchEvent(enter)
assert.equal(enter.defaultPrevented, true)
saveDoc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
assert.ok(dom.window.document.querySelector('iframe'))
assert.equal(log.filter((r) => r.method === 'PUT' && r.path.endsWith('/Draft.docx')).length, 1)
finishPut(new Response(null, { status: 507, statusText: 'Insufficient Storage' }))
putHook = undefined
await new Promise((resolve) => setImmediate(resolve))
assert.ok(!saveButton.disabled && !cancelButton.disabled)
assert.match(saveDoc.querySelector('.error').textContent, /507/)
saveButton.click()
assert.equal((await save.undefinedOnCancel).path, '/admin/admin/Draft.docx')

const replace = puter.ui.showSaveFilePicker(data, 'Report.docx')
const replaceDoc = await pickerReady(dom.window)
replaceDoc.querySelector('input').value = 'Report'
replaceDoc.querySelector('.ok').click()
assert.equal((await replace).path, '/admin/admin/Report.docx')
assert.equal(log.findLast((r) => r.method === 'PUT').headers['If-Match'], '"doc"')

// "Back to Files" runs the editor's close handler (which saves, then calls puter.exit), not the editor's own click.
let closed = 0, ownClick = 0
puter.ui.onWindowClose(() => closed++)
const back = dom.window.document.createElement('button')
back.setAttribute('aria-label', 'Back to Files')
back.addEventListener('click', () => ownClick++)
dom.window.document.body.append(back)
back.click()
assert.deepEqual([closed, ownClick], [1, 0])
back.setAttribute('aria-label', 'Back to Files.docx')
back.click()
puter.nextcloud.close()
assert.deepEqual([closed, ownClick], [2, 1])
assert.equal(typeof puter.exit, 'function')

// The iframe can switch documents, and incidental reads don't send the close action to another folder.
const outer = new JSDOM(`<iframe src="${url}?path=/admin/Report.docx"></iframe>`, {
	url: 'https://nc.test/nc/index.php/apps/puteroffice/edit?fileId=44', runScripts: 'outside-only',
})
const child = outer.window.document.querySelector('iframe').contentWindow
child.document.write('<!doctype html><body></body>')
child.document.close()
let returned
outer.window.puterOfficeHost = {
	document(id) { outer.window.history.replaceState(null, '', '?fileId=' + id) },
	close(dir) { returned = dir },
}
const hosted = install(child)
await launched(hosted)
await hosted.fs.read('Copies/Other.docx')
hosted.exit()
assert.equal(returned, '/admin')
await hosted.nextcloud.setDocument('/admin/Copies/Other.docx')
assert.equal(new URL(outer.window.location.href).searchParams.get('fileId'), '47')
await hosted.fs.read('Budget.xlsx')
hosted.exit()
assert.equal(returned, '/Copies')

// Guest storage and capabilities are scoped to a single link, while DAV paths use /share.
function guest(token, params) {
	const win = new JSDOM('<!doctype html>', { url: url + '?share=' + token + '&' + params, runScripts: 'outside-only' }).window
	Object.defineProperty(win, 'localStorage', { value: dom.window.localStorage })
	return install(win)
}
const folder = guest('Folder', 'path=/share/Report.docx&ro=1')
const view = guest('Viewing', 'path=/share/Report.docx')
const single = guest('Single', 'path=/Report.docx&file=1')
const user = await folder.auth.getUser()
assert.deepEqual([user.username, user.uuid, user.display_name], ['guest-Folder', 'guest-Folder', 'Guest'])
assert.equal((await view.auth.getUser()).uuid, 'guest-Viewing')
await folder.kv.set('draft', 'private to Folder')
assert.equal(await folder.kv.get('draft'), 'private to Folder')
assert.equal(await view.kv.get('draft'), null)
assert.deepEqual({ ...folder.nextcloud.capabilities }, { versions: false, saveCopy: true, share: false, collab: false })
assert.equal(view.nextcloud.capabilities.saveCopy, false)
assert.equal(single.nextcloud.capabilities.saveCopy, false)
const guestLaunch = await launched(folder)
assert.equal(guestLaunch.path, '/share/share/Report.docx')
assert.deepEqual([guestLaunch.writable, guestLaunch.immutable], [false, true])
assert.equal((await folder.fs.stat({ id: '49' })).path, guestLaunch.path)
assert.equal((await single.fs.stat({ uid: '44' })).writable, true)
await assert.rejects(folder.fs.write(guestLaunch.path, 'mine'), { code: 'forbidden', status: 403 })
await assert.rejects(view.fs.stat({ id: '123456' }), { code: 'subject_does_not_exist', message: /in this share/ })
assert.ok(log.filter((r) => r.path.includes('/public.php/dav/')).every((r) => r.headers['X-Requested-With'] === 'XMLHttpRequest'))

// Once signed in, a 401 offers one new login tab and preserves the live editor.
let prompts = 0, opened
child.confirm = () => { prompts++; return true }
child.open = (...args) => { opened = args }
sessionExpired = true
const expired = { code: 'session_expired', status: 401 }
await assert.rejects(hosted.fs.read('Budget.xlsx'), expired)
await assert.rejects(hosted.kv.get('draft'), expired)
await assert.rejects(hosted.nextcloud.collab({ op: 'sync' }), expired)
await assert.rejects(folder.fs.stat(guestLaunch.path), { code: 'http_401' })
await new Promise((resolve) => setTimeout(resolve, 10))
assert.equal(prompts, 1)
assert.deepEqual(opened, ['/nc/index.php/login?redirect_url=%2Fnc%2Findex.php%2Fapps%2Fputeroffice%2Fedit%3FfileId%3D47', '_blank'])
assert.ok(child.document.querySelector('a[target="_blank"][rel="noopener"]')) // popup blocked
sessionExpired = false
username = 'someone-else'
await assert.rejects(hosted.kv.set('draft', 'private'), expired)
username = 'admin'
requestToken = 'new-token'
await hosted.kv.set('draft', 'recovered')
assert.equal(log.at(-1).headers.requesttoken, requestToken)
assert.equal(child.document.querySelector('a[target="_blank"]'), null)

// The webroot comes from our own URL, never the query string.
assert.ok(log.every((r) => r.path.startsWith('/nc/')))
console.log('shim ok')
