import { registerFileAction, DefaultType } from '@nextcloud/files'
import { generateFilePath } from '@nextcloud/router'

// editor -> mimes it opens as its own (saving writes back to the same file)
const EDITORS = {
	spreadsheet: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
}

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m0 4v4h6V7zm8 0v4h6V7zm-8 6v6h6v-6zm8 0v6h6v-6z"/></svg>'

for (const [editor, mimes] of Object.entries(EDITORS)) {
	registerFileAction({
		id: `puteroffice-${editor}`,
		displayName: () => 'Open with Puter',
		iconSvgInline: () => ICON,
		default: DefaultType.DEFAULT,
		order: -10,
		enabled: ({ nodes }) => nodes.length === 1 && mimes.includes(nodes[0].mime),
		async exec({ nodes }) {
			const url = generateFilePath('puteroffice', `editors/${editor}`, 'index.html')
			window.location.href = `${url}?path=${encodeURIComponent(nodes[0].path)}`
			return null
		},
	})
}
