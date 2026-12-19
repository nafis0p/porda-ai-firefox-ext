import resolve from '@rollup/plugin-node-resolve';

export default {
	build: {
		outDir: "dist/scripts/content",
		emptyOutDir: true,
		rollupOptions: {
			input: "modules/webpage/content.js",
			output: {
				format: "iife",
				name: "content",
				entryFileNames: "content.js",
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
