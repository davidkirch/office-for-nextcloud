// The editor page (EditorController + templates/editor.php): the editor in an iframe, Files' sidebar beside it.
// The editor's shim (js/puter-nextcloud.js) calls window.puterOfficeHost when it runs inside this page.
import { getSidebar, View } from '@nextcloud/files'
import { getClient, getDefaultPropfind, getRootPath, resultToNode } from '@nextcloud/files/dav'
import { generateUrl } from '@nextcloud/router'

const sidebar = getSidebar()
sidebar.mount(document.getElementById('puteroffice-sidebar'))

const client = getClient()
async function nodeFor(path) {
	const { data } = await client.stat(`${getRootPath()}${path}`, { details: true, data: getDefaultPropfind() })
	return resultToNode(data)
}

// Outside the Files app the sidebar has no current folder or view, and Files' Sharing tab renders nothing
// without them (NC 35). Give it what Files would: the file's folder, in the "All files" view.
// ponytail: sets the standalone data provider's refs through Files' internal shared state; drop when the
// sidebar API takes a folder and view of its own.
const filesView = new View({
	id: 'files',
	name: 'All files',
	icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>',
	getContents: async () => ({ folder: undefined, contents: [] }),
})
async function provideContext(path) {
	const provider = window.OCA?.Files?.Sidebar?._sharedState?.dataProvider?.value
	if (!provider?.folder || !provider?.view) return
	provider.folder.value = await nodeFor(path.replace(/\/[^/]*$/, '') || '/')
	provider.view.value = filesView
}

window.puterOfficeHost = {
	/** Nextcloud's sharing for `path` (relative to the user's home), in the sidebar beside the editor. */
	async share(path) {
		const node = await nodeFor(path)
		await provideContext(path).catch((e) => console.warn('[puteroffice] sidebar context', e))
		sidebar.open(node, 'sharing')
	},
	/** Back to the folder in Files (after the editor's own close flow has saved). */
	close(dir) {
		window.location.href = `${generateUrl('/apps/files/files')}?dir=${encodeURIComponent(dir).replace(/%2F/g, '/')}`
	},
	document(fileId) {
		const url = new URL(window.location.href)
		url.searchParams.set('fileId', fileId)
		window.history.replaceState(window.history.state, '', url)
	},
	title(text) {
		document.title = `${text} - Nextcloud`
	},
}
