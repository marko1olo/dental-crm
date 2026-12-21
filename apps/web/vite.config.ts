import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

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

interface ProxySocketLike {
	on?: (event: string, listener: () => void) => void;
}

interface ProxyRequestLike {
	on: (event: string, listener: () => void) => void;
	socket?: ProxySocketLike | undefined;
}

interface ProxyResponseLike {
	headersSent?: boolean | undefined;
	writeHead?: (status: number, headers: Record<string, string>) => void;
	end?: (body: string) => void;
	destroy?: () => void;
}

interface ProxyErrorLike {
	code?: string | undefined;
}

interface ProxyEventTarget {
	on(
		event: "error",
		listener: (err: ProxyErrorLike | undefined, req: unknown, res: ProxyResponseLike | undefined) => void,
	): void;
	on(
		event: "proxyReq",
		listener: (proxyReq: ProxyRequestLike, req: { socket?: ProxySocketLike | undefined } | undefined) => void,
	): void;
	on(event: "proxySocket", listener: (socket: ProxySocketLike | undefined) => void): void;
	on(
		event: "proxyReqWs",
		listener: (_proxyReq: unknown, _req: unknown, socket: ProxySocketLike | undefined) => void,
	): void;
}

function attachProxyErrorHandlers(proxy: ProxyEventTarget): void {
	proxy.on("error", (err, _req, res) => {
		try {
			const hasWriteHead =
				typeof res === "object" &&
				res !== null &&
				typeof res.writeHead === "function";
			const headersSent =
				typeof res === "object" &&
				res !== null &&
				Boolean(res.headersSent);
			if (hasWriteHead && !headersSent && typeof res.end === "function") {
				const code =
					typeof err === "object" && err !== null && typeof err.code === "string"
						? err.code
						: undefined;
				res.writeHead?.(503, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "Нет связи с сервером", code }));
			} else if (
				typeof res === "object" &&
				res !== null &&
				typeof res.destroy === "function"
			) {
				res.destroy();
			}
		} catch (proxyError) {
			console.warn("[Vite Proxy Error]", proxyError);
		}
	});
	proxy.on("proxyReq", (proxyReq, req) => {
		proxyReq.on("error", () => {});
		if (req?.socket && typeof req.socket.on === "function") {
			req.socket.on("error", () => {});
		}
	});
	proxy.on("proxySocket", (socket) => {
		if (socket && typeof socket.on === "function") {
			socket.on("error", () => {});
		}
	});
	proxy.on("proxyReqWs", (_proxyReq, _req, socket) => {
		if (socket && typeof socket.on === "function") {
			socket.on("error", () => {});
		}
	});
}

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
					// 3b. entry-core: prevent Rollup from hoisting entry helpers/preload into lazy 3D/clinical chunks
					if (
						normalizedId.includes("vite/preload-helper") ||
						normalizedId.includes("commonjsHelpers") ||
						normalizedId.endsWith("/apps/web/src/bootErrorBoundary.tsx") ||
						normalizedId.endsWith("/apps/web/src/components/GlobalToast.tsx") ||
						normalizedId.endsWith("/apps/web/src/components/photography/presentationSyncProtocol.ts") ||
						normalizedId.endsWith("/apps/web/src/i18n/activeLocaleState.ts") ||
						normalizedId.endsWith("/apps/web/src/i18n/types.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/apiAuthFetch.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/apiResponseHandler.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/clinicEventBus.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/denteRequestHeaders.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/hardwareCapabilities.ts") ||
						normalizedId.includes("/apps/web/src/lib/hardwareCapabilities/") ||
						normalizedId.endsWith("/apps/web/src/lib/lazyWithRetry.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/orgScope.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/otaCrashGuard.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/publicPortalRoute.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/query/clinicQueryKeys.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/query/combinedAbortSignal.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/query/idbQueryPersister.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/queryClient.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/resilience/apiClientResilience.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/resolveApiUrl.ts") ||
						normalizedId.endsWith("/apps/web/src/lib/safeLocalStorage.ts") ||
						normalizedId.includes("/apps/web/src/lib/safeStorageModules/") ||
						normalizedId.endsWith("/apps/web/src/lib/themeClasses.ts") ||
						normalizedId.endsWith("/apps/web/src/router/TopLevelSurfaceRouters.tsx") ||
						normalizedId.endsWith("/apps/web/src/services/ai/modelManifestClient.ts") ||
						normalizedId.endsWith("/apps/web/src/services/lanDiscovery/lanStorageState.ts") ||
						normalizedId.includes("/apps/web/src/services/logging/") ||
						normalizedId.endsWith("/apps/web/src/store/themeStore.ts") ||
						normalizedId.endsWith("/apps/web/src/store/updater.ts") ||
						normalizedId.endsWith("/apps/web/src/store/useClinicalDialogsStore.ts") ||
						normalizedId.endsWith("/apps/web/src/store/useRealtimeSyncAndToastStore.ts") ||
						normalizedId.endsWith("/apps/web/src/utils/logger.ts") ||
						normalizedId.endsWith("/apps/web/src/utils/networkConnectivity.ts") ||
						normalizedId.endsWith("/apps/web/src/utils/runtimeRouterModules/auxStudioRouteParsers.ts") ||
						normalizedId.endsWith("/packages/shared/src/ai/modelManifestContracts.ts") ||
						normalizedId.endsWith("/packages/shared/src/ai/photoTriageContracts.ts") ||
						normalizedId.includes("/packages/shared/src/apiClient/") ||
						normalizedId.includes("/packages/shared/src/errors/") ||
						normalizedId.endsWith("/packages/shared/src/hardware/hardwareContracts.ts") ||
						normalizedId.endsWith("/packages/shared/src/intl/icuMessageEngine.ts") ||
						normalizedId.includes("/packages/shared/src/logging/") ||
						normalizedId.endsWith("/packages/shared/src/sync/hashing.ts")
					) {
						return "entry-core";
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
						normalizedId.includes("/apps/web/src/components/radiology/cbctPanoramic")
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
					attachProxyErrorHandlers(proxy);
				},
			},
			"/radiology": {
				target: apiProxyTarget,
				changeOrigin: true,
				rewrite: (assetPath: string) => `/api${assetPath}`,
				configure: (proxy, _options) => {
					attachProxyErrorHandlers(proxy);
				},
			},
			"/models": {
				target: apiProxyTarget,
				changeOrigin: true,
				rewrite: (assetPath: string) => `/api${assetPath}`,
				configure: (proxy, _options) => {
					attachProxyErrorHandlers(proxy);
				},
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
