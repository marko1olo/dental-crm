import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootNodeModules = path.resolve(__dirname, "../../node_modules");

export default defineConfig({
	root: __dirname,
	appType: "mpa",
	plugins: [tailwindcss()],
	esbuild: {
		jsx: "automatic",
	},
	resolve: {
		dedupe: [
			"react",
			"react-dom",
			"react/jsx-runtime",
			"react/jsx-dev-runtime",
		],
		alias: [
			{
				find: /^@dental\/shared\/money$/,
				replacement: path.resolve(__dirname, "../../packages/shared/src/money.ts"),
			},
			{
				find: /^@dental\/shared$/,
				replacement: path.resolve(__dirname, "../../packages/shared/src/index.ts"),
			},
			{ find: "react", replacement: path.join(rootNodeModules, "react") },
			{ find: "react-dom", replacement: path.join(rootNodeModules, "react-dom") },
			{ find: "react/jsx-runtime", replacement: path.join(rootNodeModules, "react/jsx-runtime") },
			{ find: "react/jsx-dev-runtime", replacement: path.join(rootNodeModules, "react/jsx-dev-runtime") },
		],
	},
	build: {
		outDir: path.resolve(__dirname, "dist"),
		emptyOutDir: false,
		manifest: true,
		cssCodeSplit: true,
		rollupOptions: {
			input: {
				islands: path.resolve(__dirname, "src/islands/hydrateIslands.tsx"),
				styles: path.resolve(__dirname, "src/styles/website.css"),
			},
			output: {
				entryFileNames: "assets/[name]-[hash].js",
				chunkFileNames: "assets/[name]-[hash].js",
				assetFileNames: "assets/[name]-[hash][extname]",
			},
		},
	},
});
