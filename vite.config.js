import { defineConfig } from 'vite'

// One ES module for the Files app; Util::addScript loads js/puteroffice-files.mjs as a module.
export default defineConfig({
	build: {
		outDir: 'js',
		emptyOutDir: false, // js/puter-nextcloud.js lives here too
		lib: { entry: 'src/files.js', formats: ['es'], fileName: () => 'puteroffice-files.mjs' },
	},
})
