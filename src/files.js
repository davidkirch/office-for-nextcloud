import { addNewFileMenuEntry, registerFileAction, DefaultType, getUniqueName, Permission } from '@nextcloud/files'
import { getRequestToken } from '@nextcloud/auth'
import { generateFilePath } from '@nextcloud/router'
// Empty files saved by each editor itself, so a new file opens exactly like one the editor made.
import blankXlsx from './templates/blank.xlsx?inline'
import blankDocx from './templates/blank.docx?inline'
import blankPptx from './templates/blank.pptx?inline'

const svg = (d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="${d}"/></svg>`
// editor -> mimes it opens as its own (saving writes back to the same file), and its blank for "New"
const EDITORS = {
	spreadsheet: {
		mimes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
		icon: svg('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m0 4v4h6V7zm8 0v4h6V7zm-8 6v6h6v-6zm8 0v6h6v-6z'),
		newName: 'New spreadsheet.xlsx', newLabel: 'New spreadsheet', blank: blankXlsx,
	},
	documents: {
		mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
		icon: svg('M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m7 1.5V9h5.5zM8 12v2h8v-2zm0 4v2h5v-2z'),
		newName: 'New document.docx', newLabel: 'New document', blank: blankDocx,
	},
	presentation: {
		mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
		icon: svg('M2 3h20v2h-1v11H3V5H2zm3 2v9h14V5zm6 12h2v2l3 3h-2.5L12 19.5 9.5 22H7l3-3z'),
		newName: 'New presentation.pptx', newLabel: 'New presentation', blank: blankPptx,
	},
}

// The templates are inlined as base64 data: URLs. Decode them here: Nextcloud's CSP blocks fetch('data:…').
const bytes = (dataUrl) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0))

const openInEditor = (editor, path) => {
	window.location.href = `${generateFilePath('puteroffice', `editors/${editor}`, 'index.html')}?path=${encodeURIComponent(path)}`
}

for (const [editor, { mimes, icon, newName, newLabel, blank }] of Object.entries(EDITORS)) {
	registerFileAction({
		id: `puteroffice-${editor}`,
		displayName: () => 'Open with Puter',
		iconSvgInline: () => icon,
		default: DefaultType.DEFAULT,
		order: -10,
		enabled: ({ nodes }) => nodes.length === 1 && mimes.includes(nodes[0].mime),
		async exec({ nodes }) {
			openInEditor(editor, nodes[0].path)
			return null
		},
	})

	addNewFileMenuEntry({
		id: `puteroffice-new-${editor}`,
		displayName: newLabel,
		iconSvgInline: icon,
		order: 50,
		enabled: (folder) => (folder.permissions & Permission.CREATE) !== 0,
		async handler(folder, content) {
			const name = getUniqueName(newName, content.map((node) => node.basename))
			// ponytail: core's global toast instead of bundling @nextcloud/dialogs (+700 kB) for one message
			const failed = (why) => window.OCP.Toast.error(`Could not create ${name}: ${why}`)
			try {
				const res = await fetch(`${folder.encodedSource}/${encodeURIComponent(name)}`, {
					method: 'PUT',
					body: bytes(blank),
					// If-None-Match: never replace a file someone created in the meantime
					headers: { requesttoken: getRequestToken(), 'If-None-Match': '*' },
				})
				if (!res.ok) return failed(`${res.status} ${res.statusText}`)
			} catch (e) {
				return failed(e.message)
			}
			openInEditor(editor, `${folder.path.replace(/\/$/, '')}/${name}`)
		},
	})
}
