import { registerFileAction, DefaultType, getSidebar } from '@nextcloud/files'
import { generateUrl } from '@nextcloud/router'
import { getSharingToken, isPublicShare } from '@nextcloud/sharing/public'

// "New …" entries come from lib/Listener/TemplateListener.php (Nextcloud's template API), which also
// lists them in the Office app. This file only opens the editors.

const svg = (d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="${d}"/></svg>`
// editor -> mimes it opens as its own (saving writes back to the same file)
const EDITORS = {
	spreadsheet: {
		mimes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
		icon: svg('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m0 4v4h6V7zm8 0v4h6V7zm-8 6v6h6v-6zm8 0v6h6v-6z'),
	},
	documents: {
		mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
		icon: svg('M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m7 1.5V9h5.5zM8 12v2h8v-2zm0 4v2h5v-2z'),
	},
	presentation: {
		mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
		icon: svg('M2 3h20v2h-1v11H3V5H2zm3 2v9h14V5zm6 12h2v2l3 3h-2.5L12 19.5 9.5 22H7l3-3z'),
	},
}

// The editors' Share opens Files at the file's folder with ?puteroffice-share=<fileid> (js/puter-nextcloud.js):
// open that file's sidebar on Sharing, through Files' own "Sharing options" action on its row.
// ponytail: clicks the row's inline action; NC 35 has no public API to open the sidebar on a tab.
const shareId = new URLSearchParams(window.location.search).get('puteroffice-share')
if (shareId && /^\d+$/.test(shareId)) {
	const started = Date.now()
	const timer = setInterval(() => {
		const action = document.querySelector(`tr[data-cy-files-list-row-fileid="${shareId}"] [data-cy-files-list-row-action="sharing-status"]`)
		if (action) action.click()
		if (action || Date.now() - started > 15000) clearInterval(timer)
	}, 250)
}

// Nextcloud 33-34: Files' sidebar only renders inside Files (NC 35 lets the editor page mount it), so there the
// editor opens over Files' file list, with Files' own sidebar beside it.
const inFiles = parseInt(window.OC?.config?.version, 10) < 35

/** The editor over Files' content; the shim (js/puter-nextcloud.js) finds this page's puterOfficeHost as its parent. */
function openOverFiles(node) {
	const content = document.getElementById('app-content-vue')
	if (!content || window.puterOfficeHost) return
	const frame = document.createElement('iframe')
	frame.src = `${generateUrl('/apps/puteroffice/edit')}?fileId=${node.fileid}&frame=1`
	frame.title = node.basename
	frame.allow = 'clipboard-read; clipboard-write; fullscreen'
	frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;z-index:100;background:var(--color-main-background)'
	// Files' navigation away: leaving the editor goes through its own Back (the close flow saves first).
	const style = document.createElement('style')
	style.textContent = '#content-vue > .app-navigation, .app-navigation-toggle-wrapper { display: none !important }'
	const title = document.title
	document.head.append(style)
	content.append(frame)
	window.puterOfficeHost = {
		async share(path) {
			const { nodeFor } = await import('./node.js')
			getSidebar().open(await nodeFor(path), 'sharing')
		},
		close(dir) {
			getSidebar().close()
			frame.remove()
			style.remove()
			document.title = title
			delete window.puterOfficeHost
			window.OCP?.Files?.Router?.goToRoute(null, { view: 'files' }, { dir })
		},
		document() {}, // ponytail: Files' URL keeps the folder; a reload shows Files, not the editor.
		title(text) {
			document.title = `${text} - Nextcloud`
		},
	}
}

for (const [editor, { mimes, icon }] of Object.entries(EDITORS)) {
	registerFileAction({
		id: `puteroffice-${editor}`,
		displayName: () => 'Open with Puter',
		iconSvgInline: () => icon,
		default: DefaultType.DEFAULT,
		order: -10,
		enabled: ({ nodes }) => nodes.length === 1 && mimes.includes(nodes[0].mime),
		async exec({ nodes }) {
			if (inFiles && !isPublicShare()) {
				openOverFiles(nodes[0])
				return null
			}
			// A public link's page: the public editor (PublicEditorController), the file's path within the share.
			// Signed in: the editor page (EditorController), Nextcloud's header and Files' sidebar beside the editor.
			window.location.href = isPublicShare()
				? `${generateUrl('/apps/puteroffice/s/{token}', { token: getSharingToken() })}?path=${encodeURIComponent(nodes[0].path)}`
				: `${generateUrl('/apps/puteroffice/edit')}?fileId=${nodes[0].fileid}`
			return null
		},
	})
}
