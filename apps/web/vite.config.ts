import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

declare const process: {
	env: Record<string, string | undefined>;
	on?: (event: string, handler: (err: any) => void) => void;
};

if (typeof process !== "undefined" && typeof (process as any).on === "function") {
	(process as any).on("uncaughtException", (err: any) => {
		if (err?.code === "ECONNRESET" || err?.code === "ECONNREFUSED") return;
		console.error("[Vite Proxy Socket]", err);
	});
}

const apiProxyTarget = process.env.DENTAL_API_PROXY_TARGET ?? "http://127.0.0.1:4100";

// __dirname equivalent for ESM configs
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Always point to root node_modules to prevent React duplication
const rootNodeModules = path.resolve(__dirname, "../../node_modules");

function onnxMimePlugin() {
	return {
		name: "vite-plugin-onnx-mime",
		configureServer(server: any) {
			server.middlewares.use((req: any, res: any, next: any) => {
				if (req.url && req.url.includes(".onnx")) {
					res.setHeader("Content-Type", "application/octet-stream");
					res.setHeader("Accept-Ranges", "bytes");
				} else if (req.url && req.url.includes(".wasm")) {
					res.setHeader("Content-Type", "application/wasm");
					res.setHeader("Accept-Ranges", "bytes");
				}
				next();
			});
		},
	};
}

export default defineConfig({
	root: __dirname,
	plugins: [
		react(),
		tailwindcss(),
		onnxMimePlugin(),
		VitePWA({
			registerType: "autoUpdate",
			includeAssets: ["favicon.ico", "apple-touch-icon.png", "masked-icon.svg"],
			manifest: {
				name: "Dente CRM",
				short_name: "Dente",
				description: "Умная CRM для стоматологий",
				theme_color: "#0d9488",
				background_color: "#ffffff",
				display: "standalone",
				icons: [
					{
						src: "pwa-192x192.png",
						sizes: "192x192",
						type: "image/png",
					},
					{
						src: "pwa-512x512.png",
						sizes: "512x512",
						type: "image/png",
					},
				],
			},
			workbox: {
				maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
			},
		}),
	],
	resolve: {
		dedupe: [
			"react",
			"react-dom",
			"react/jsx-runtime",
			"react/jsx-dev-runtime",
		],
		alias: [
			{ find: /^node:os$/, replacement: path.resolve(__dirname, "src/lib/nodeBuiltinBrowserStub.ts") },
			{ find: /^node:zlib$/, replacement: path.resolve(__dirname, "src/lib/nodeBuiltinBrowserStub.ts") },
			{ find: /^node:crypto$/, replacement: path.resolve(__dirname, "src/lib/nodeBuiltinBrowserStub.ts") },
			{ find: /^@dental\/shared$/, replacement: path.resolve(__dirname, "../../packages/shared/src/index.ts") },
			{ find: /^@dental\/shared\/(.*)$/, replacement: path.resolve(__dirname, "../../packages/shared/src/$1") },
			{ find: "react", replacement: path.join(rootNodeModules, "react") },
			{ find: "react-dom", replacement: path.join(rootNodeModules, "react-dom") },
			{ find: "react/jsx-runtime", replacement: path.join(rootNodeModules, "react/jsx-runtime") },
			{
				find: "react/jsx-dev-runtime",
				replacement: path.join(rootNodeModules, "react/jsx-dev-runtime"),
			},
		],
	},
	optimizeDeps: {
		include: ["react", "react-dom"],
		entries: ["index.html"],
		exclude: ["three"],
	},
	esbuild: {
		drop: process.env.NODE_ENV === "production" ? ["console", "debugger"] : [],
	},
	build: {
		target: "es2022",
		minify: "esbuild",
		cssMinify: true,
		sourcemap: false,
		reportCompressedSize: false,
		assetsInlineLimit: 4096,
		modulePreload: {
			resolveDependencies(filename, deps) {
				// Don't inject <link rel="modulepreload"> for heavy 3D, DICOM, charts, and secondary chunks on initial page load.
				// These are loaded strictly on demand or background idle, preventing 5400 RPM HDD I/O starvation and memory thrashing.
				return deps.filter((dep) => {
					const lower = dep.toLowerCase();
					if (lower.includes("three") || lower.includes("cornerstone") || lower.includes("vtk")) return false;
					if (lower.includes("pdf-canvas") || lower.includes("jspdf") || lower.includes("chart")) return false;
					if (lower.includes("dicom") || lower.includes("analytics")) return false;
					if (lower.includes("d3") || lower.includes("panoramic") || lower.includes("cbct") || lower.includes("zip") || lower.includes("fflate")) return false;
					if (lower.includes("radiology") || lower.includes("perio") || lower.includes("endo") || lower.includes("egisz") || lower.includes("marketing")) return false;
					if (lower.includes("telephony") || lower.includes("dental-lab") || lower.includes("inventory") || lower.includes("onboarding") || lower.includes("sanpin")) return false;
					if (lower.includes("ortho") || lower.includes("surgery") || lower.includes("prosthetics") || lower.includes("reports") || lower.includes("audit") || lower.includes("somatic") || lower.includes("speech")) return false;
					if (lower.includes("imaging-3d") || lower.includes("chunk-backoffice") || lower.includes("chunk-finance-docs") || lower.includes("chunk-analytics-charts") || lower.includes("chunk-clinical-core")) return false;
					return true;
				});
			},
		},
		rollupOptions: {
			maxParallelFileOps: 2,
			output: {
				manualChunks(id) {
					const normalizedId = id.replaceAll("\\", "/");
					// Preserve F9A analytics chart isolation
					if (
						normalizedId.endsWith("/apps/web/src/components/ui/charts/DenteRechartsImpl.tsx") ||
						normalizedId.includes("/node_modules/recharts") ||
						normalizedId.includes("/node_modules/victory-vendor") ||
						normalizedId.includes("/node_modules/d3-") ||
						normalizedId.includes("/node_modules/chart.js") ||
						normalizedId.includes("/node_modules/chartjs") ||
						normalizedId.includes("/node_modules/echarts") ||
						normalizedId.includes("/node_modules/apexcharts")
					) {
						return "chunk-analytics-charts";
					}
					// 1. vendor-react
					if (
						normalizedId.includes("/node_modules/react/") ||
						normalizedId.includes("/node_modules/react-dom/") ||
						normalizedId.endsWith("/node_modules/react") ||
						normalizedId.endsWith("/node_modules/react-dom") ||
						normalizedId.includes("/node_modules/scheduler/") ||
						normalizedId.includes("/node_modules/use-sync-external-store/")
					) {
						return "vendor-react";
					}
					// 2. vendor-query-state
					if (
						normalizedId.includes("/node_modules/@tanstack/") ||
						normalizedId.includes("/node_modules/zustand/") ||
						normalizedId.includes("/node_modules/zod/")
					) {
						return "vendor-query-state";
					}
					// 3. vendor-icons
					if (
						normalizedId.includes("/node_modules/lucide-react") ||
						normalizedId.includes("/node_modules/lucide")
					) {
						return "vendor-icons";
					}
					// 4. chunk-imaging-3d (Three.js, Cornerstone3D, DICOM, 3D/CBCT/MPR render engines)
					if (
						normalizedId.includes("/node_modules/three") ||
						normalizedId.includes("/node_modules/@types/three") ||
						normalizedId.includes("/node_modules/three-stdlib") ||
						normalizedId.includes("/node_modules/@react-three/") ||
						normalizedId.includes("/node_modules/@cornerstonejs/") ||
						normalizedId.includes("/node_modules/cornerstone") ||
						normalizedId.includes("/node_modules/dicom-parser") ||
						normalizedId.includes("/node_modules/dcmjs") ||
						normalizedId.includes("/node_modules/dicomweb-client") ||
						normalizedId.includes("/node_modules/gl-matrix") ||
						normalizedId.includes("/node_modules/@kitware/") ||
						normalizedId.includes("/apps/web/src/components/imaging/dental3d/") ||
						normalizedId.includes("/apps/web/src/components/radiology/mpr/") ||
						normalizedId.includes("/apps/web/src/components/radiology/cbctVolume3D/") ||
						normalizedId.includes("/apps/web/src/components/radiology/cbctPanoramic") ||
						normalizedId.includes("/packages/shared/src/imaging/") ||
						normalizedId.includes("/packages/shared/src/radiology/") ||
						normalizedId.includes("/packages/shared/src/dicom/")
					) {
						return "chunk-imaging-3d";
					}
					// 5. chunk-finance-docs (billing, fiscal, documents & PDF/canvas exporters)
					if (
						normalizedId.includes("/packages/shared/src/finance/") ||
						normalizedId.includes("/packages/shared/src/billing/") ||
						normalizedId.includes("/packages/shared/src/fiscal/") ||
						normalizedId.includes("/packages/shared/src/documents/") ||
						normalizedId.includes("/node_modules/jspdf") ||
						normalizedId.includes("/node_modules/pdfjs-dist") ||
						normalizedId.includes("/node_modules/html2canvas")
					) {
						return "chunk-finance-docs";
					}
					// 6. chunk-clinical-core (shared clinical catalogs, outpatient, anesthesia, patient safety)
					if (
						normalizedId.includes("/packages/shared/src/clinical/") ||
						normalizedId.includes("/packages/shared/src/patients/") ||
						normalizedId.includes("/packages/shared/src/schedule/") ||
						normalizedId.includes("/packages/shared/src/outpatient/") ||
						normalizedId.includes("/packages/shared/src/anesthesia/") ||
						normalizedId.endsWith("/apps/web/src/components/patients/safetyMath.ts") ||
						normalizedId.includes("/apps/web/src/components/patients/safetyEvaluation/")
					) {
						return "chunk-clinical-core";
					}
					// 7. chunk-backoffice (sanpin, warehouse, inventory, mdlp, egisz, zip)
					if (
						normalizedId.includes("/packages/shared/src/sanpin/") ||
						normalizedId.includes("/packages/shared/src/inventory/") ||
						normalizedId.includes("/packages/shared/src/warehouse/") ||
						normalizedId.includes("/packages/shared/src/mdlp/") ||
						normalizedId.includes("/packages/shared/src/egisz/") ||
						normalizedId.includes("/node_modules/fflate") ||
						normalizedId.includes("/node_modules/jszip")
					) {
						return "chunk-backoffice";
					}
					// Isolate server DB clients if referenced via shared schemas
					if (
						normalizedId.includes("/node_modules/drizzle-orm") ||
						normalizedId.includes("/node_modules/@electric-sql/")
					) {
						return "db-vendor";
					}
					return undefined;
				},
			},
		},
	},
	server: {
		watch: {
			ignored: [
				"**/node_modules/**",
				"**/.git/**",
				"**/.data/**",
				"**/.local-pg-data/**",
				"**/pglite-data/**",
				"**/temp-test-db/**",
				"**/scratch/**",
				"**/artifacts/**",
				"**/coverage/**",
				"**/dist/**",
				"**/playwright-report/**",
				"**/test-results/**",
				"**/docs/screenshots/**",
				"**/docs/proofs/**",
				"**/docs/**",
				"**/screenshots/**",
				"**/uploads/**",
				"**/.agents/**",
				"**/reference_repos/**",
				"**/РЕВЕРС ИНЖИНИРИНГ*/**",
				"**/*.png",
				"**/*.jpg",
				"**/*.jpeg",
				"**/*.webp",
				"**/*.dicom",
				"**/*.dcm",
				"**/*.onnx",
				"**/*.tsbuildinfo",
				"**/*.mem.json",
			],
		},
		hmr: process.env.VITE_DISABLE_HMR === "true" ? false : { overlay: false },
		...(process.env.VITE_DISABLE_WATCH === "true" ? { watch: null } : {}),
		headers: {
			"Cross-Origin-Opener-Policy": "same-origin",
			"Cross-Origin-Embedder-Policy": "require-corp",
		},
		proxy: {
			// Живые обновления идут через тот же префикс /api, но требуют апгрейда
			// до WebSocket. Без ws: true строковая форма прокси пропускает только
			// обычный HTTP, и рукопожатие с /api/ws/schedule висело до таймаута:
			// компоненты, собирающие адрес от window.location.host (например
			// FamilyWalletPanel), не получали обновлений вообще.
			"/api": {
				target: apiProxyTarget,
				changeOrigin: true,
				ws: process.env.VITE_DISABLE_WS_PROXY !== "true",
				configure: (proxy, _options) => {
					proxy.on("error", (err, _req, res) => {
						try {
							if (res && typeof (res as any).writeHead === "function" && !(res as any).headersSent) {
								(res as any).writeHead(503, { "Content-Type": "application/json" });
								(res as any).end(JSON.stringify({ error: "Backend unavailable", code: (err as any).code }));
							} else if (res && typeof (res as any).destroy === "function") {
								(res as any).destroy();
							}
						} catch {}
					});
					proxy.on("proxyReq", (proxyReq, req) => {
						proxyReq.on("error", () => {});
						if (req && (req as any).socket && typeof (req as any).socket.on === "function") {
							(req as any).socket.on("error", () => {});
						}
					});
					(proxy as any).on("proxySocket", (socket: any) => {
						if (socket && typeof socket.on === "function") {
							socket.on("error", () => {});
						}
					});
					(proxy as any).on("proxyReqWs", (_proxyReq: any, _req: any, socket: any) => {
						if (socket && typeof socket.on === "function") {
							socket.on("error", () => {});
						}
					});
				}
			},
			"/radiology": {
				target: apiProxyTarget,
				changeOrigin: true,
				rewrite: (assetPath: string) => `/api${assetPath}`,
			},
			"/models": {
				target: apiProxyTarget,
				changeOrigin: true,
				rewrite: (assetPath: string) => `/api${assetPath}`,
			},
		},
	},
	worker: {
		format: "es",
		rollupOptions: {
			maxParallelFileOps: 1,
		},
	},
});
