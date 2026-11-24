import { defineConfig } from 'vite'

// ES modules for Nextcloud pages (Util::addScript loads js/<name>.mjs as a module): the Files integration and
// the editor page host. Shared code lands in js/chunks/, imported relatively.
export default defineConfig({
	build: {
		outDir: 'js',
		emptyOutDir: false, // js/puter-nextcloud.js lives here too
		lib: {
			entry: { 'puteroffice-files': 'src/files.js', 'puteroffice-host': 'src/host.js' },
			formats: ['es'],
			fileName: (format, name) => `${name}.mjs`,
		},
		rollupOptions: { output: { chunkFileNames: 'chunks/[name]-[hash].mjs' } },
	},
})
