import resolve from '@rollup/plugin-node-resolve';

export default {
	build: {
		outDir: "dist/scripts/background",
		emptyOutDir: true,
		chunkSizeWarningLimit: 3000,
		rollupOptions: {
			input: "src/background.js",
			output: {
				format: "iife",
				name: "background",
				entryFileNames: "background.js",
			},
		},
	},
	plugins: [
		resolve({
			browser: true,
			preferBuiltins: false
		})
	]
};
