import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type ProxyOptions, type ViteDevServer } from "vite";

interface ErrorWithCode {
	code?: unknown;
}

declare const process: {
	env: Record<string, string | undefined>;
	on?: (event: string, handler: (err: unknown) => void) => void;
};

if (typeof process !== "undefined" && typeof process.on === "function") {
	process.on("uncaughtException", (err: unknown) => {
		const errCode =
			typeof err === "object" && err !== null && "code" in err
				? (err as ErrorWithCode).code
				: undefined;
		if (errCode === "ECONNRESET" || errCode === "ECONNREFUSED") return;
		console.error("[Vite Proxy Socket]", err);
	});
}

const apiProxyTarget = process.env.DENTAL_API_PROXY_TARGET ?? "http://127.0.0.1:4100";

type ViteProxyServer = Parameters<NonNullable<ProxyOptions["configure"]>>[0];

function attachProxyErrorHandlers(proxy: ViteProxyServer): void {
	proxy.on("error", (err, _req, res) => {
		try {
			const hasWriteHead =
				typeof res === "object" &&
				res !== null &&
				"writeHead" in res &&
				typeof res.writeHead === "function";
			const headersSent =
				typeof res === "object" &&
				res !== null &&
				"headersSent" in res &&
				Boolean(res.headersSent);
			if (hasWriteHead && !headersSent && "end" in res && typeof res.end === "function") {
				const code =
					typeof err === "object" &&
					err !== null &&
					"code" in err &&
					typeof err.code === "string"
						? err.code
						: undefined;
				res.writeHead(503, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "Нет связи с сервером", code }));
			} else if (
				typeof res === "object" &&
				res !== null &&
				"destroy" in res &&
				typeof res.destroy === "function"
			) {
				res.destroy();
			}
		} catch (proxyError) {
			console.warn("[Vite Proxy Error]", proxyError);
		}
	});
	const noopErrorHandler = (_err: Error) => {};
	proxy.on("proxyReq", (proxyReq, req) => {
		proxyReq.on("error", noopErrorHandler);
		if (req?.socket && typeof req.socket.on === "function") {
			req.socket.on("error", noopErrorHandler);
		}
	});
	Reflect.apply(proxy.on, proxy, [
		"open",
		(socket: unknown) => {
			if (
				typeof socket === "object" &&
				socket !== null &&
				"on" in socket &&
				typeof socket.on === "function"
			) {
				socket.on("error", noopErrorHandler);
			}
		},
	]);
	proxy.on("proxyReqWs", (_proxyReq, _req, socket) => {
		if (socket && typeof socket.on === "function") {
			socket.on("error", noopErrorHandler);
		}
	});
}

// __dirname equivalent for ESM configs
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webPkgJson = JSON.parse(
	fs.readFileSync(path.resolve(__dirname, "package.json"), "utf8"),
) as { readonly version?: unknown };
const resolvedWebAppVersion =
	typeof webPkgJson.version === "string" && webPkgJson.version.trim().length > 0
		? webPkgJson.version.trim()
		: "0.1.0";
// Always point to root node_modules to prevent React duplication
const rootNodeModules = path.resolve(__dirname, "../../node_modules");

function onnxMimePlugin(): Plugin {
	return {
		name: "vite-plugin-onnx-mime",
		configureServer(server: ViteDevServer) {
			server.middlewares.use((req, res, next) => {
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

/**
 * APK / Web Bundle Diet guard (Wave F6 / Neon-8):
 * Server-only ONNX weights live under `apps/web/public/models/` for `@dental/api` (`cepha29OnnxEngine`),
 * while web/PWA/APK clients call `POST /api/orthodontics/ceph/detect-landmarks`.
 * Strip `dist/models` after Vite copies `public/` so 28+ MB server weights never ship inside Web dist or Android APK.
 */
export function excludeServerOnlyModelsFromDistPlugin(): Plugin {
	let resolvedOutDir = path.resolve(__dirname, "dist");
	return {
		name: "dente-exclude-server-models-from-dist",
		apply: "build",
		configResolved(config) {
			resolvedOutDir = path.resolve(config.root, config.build.outDir);
		},
		closeBundle() {
			const distModelsDir = path.join(resolvedOutDir, "models");
			if (fs.existsSync(distModelsDir)) {
				fs.rmSync(distModelsDir, { recursive: true, force: true });
			}
		},
	};
}

export function resolveModulePreloadDependencies(_filename: string, deps: string[]): string[] {
	// Don't inject <link rel="modulepreload"> for heavy 3D, DICOM, charts, and secondary chunks on initial page load.
	// These are loaded strictly on demand or background idle, preventing 5400 RPM HDD I/O starvation and memory thrashing.
	return deps.filter((dep) => {
		const lower = dep.toLowerCase();
		if (/(?:^|\/)vendor-(?:react|query-state|icons)[-.]/.test(lower)) return true;
		if (lower.includes("three") || lower.includes("cornerstone") || lower.includes("vtk")) return false;
		if (lower.includes("pdf-canvas") || lower.includes("jspdf") || lower.includes("chart")) return false;
		if (lower.includes("dicom") || lower.includes("analytics")) return false;
		if (lower.includes("d3") || lower.includes("panoramic") || lower.includes("cbct") || lower.includes("zip") || lower.includes("fflate")) return false;
		if (lower.includes("radiology") || lower.includes("perio") || /(?:^|[-_/])endo(?:[-_.]|$)/.test(lower) || lower.includes("egisz") || lower.includes("marketing")) return false;
		if (lower.includes("telephony") || lower.includes("dental-lab") || lower.includes("inventory") || lower.includes("onboarding") || lower.includes("sanpin")) return false;
		if (lower.includes("ortho") || lower.includes("surgery") || lower.includes("prosthetics") || lower.includes("reports") || lower.includes("audit") || lower.includes("somatic") || lower.includes("speech")) return false;
		if (lower.includes("imaging-3d") || lower.includes("chunk-backoffice") || lower.includes("chunk-finance-docs") || lower.includes("chunk-analytics-charts") || lower.includes("chunk-clinical-core") || lower.includes("chunk-outpatient-templates")) return false;
		return true;
	});
}

export function resolveManualChunk(id: string): string | undefined {
	const normalizedId = id.replaceAll("\\", "/");
	// 1. vendor-react (include Rollup commonjsHelpers here so React CJS interop never creates a vendor-react -> entry-core cycle)
	if (
		normalizedId.includes("commonjsHelpers") ||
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
	// 3b. entry-core: strictly leaf boot/runtime helpers so Rollup never hoists them into lazy 3D/chart/domain chunks
	if (
		normalizedId.includes("vite/preload-helper") ||
		normalizedId.endsWith("/apps/web/src/bootErrorBoundary.tsx") ||
		normalizedId.endsWith("/apps/web/src/components/GlobalToast.tsx") ||
		normalizedId.endsWith("/apps/web/src/components/photography/presentationSyncProtocol.ts") ||
		normalizedId.endsWith("/apps/web/src/hooks/useIsMobile.ts") ||
		normalizedId.endsWith("/apps/web/src/i18n/activeLocaleState.ts") ||
		normalizedId.endsWith("/apps/web/src/i18n/types.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/apiAuthFetch.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/apiResponseHandler.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/clinicEventBus.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/denteRequestHeaders.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/hardwareCapabilities.ts") ||
		normalizedId.includes("/apps/web/src/lib/hardwareCapabilities/") ||
		normalizedId.endsWith("/apps/web/src/lib/lazyWithRetry.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/pwaUpdateReload.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/omniPlatform/environmentDetector.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/omniPlatform/omniWebSocketHub.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/omniPlatform/pwaServiceWorkerManager.ts") ||
		normalizedId.endsWith("/apps/web/src/lib/omniPlatform/types.ts") ||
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
		normalizedId.endsWith("/apps/web/src/native/desktopBridge.ts") ||
		normalizedId.endsWith("/apps/web/src/native/mobileBridge.ts") ||
		normalizedId.includes("/apps/web/src/native/desktop/") ||
		normalizedId.includes("/apps/web/src/native/mobile/") ||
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
		normalizedId.endsWith("/packages/shared/src/insurance/registryModules/registrySanitizer.ts") ||
		normalizedId.endsWith("/packages/shared/src/intl/icuMessageEngine.ts") ||
		normalizedId.includes("/packages/shared/src/logging/") ||
		normalizedId.endsWith("/packages/shared/src/sync/hashing.ts")
	) {
		return "entry-core";
	}
	// 4. chunk-analytics-charts (pure vendor leaf chunk — never include app modules so hooks cannot leak into it)
	if (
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
	// 5. chunk-imaging-3d (pure vendor leaf chunk: Three.js, Cornerstone3D, DICOM — zero app modules to prevent circular/hoisted leaks)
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
		normalizedId.includes("/node_modules/jpeg-lossless-decoder-js")
	) {
		return "chunk-imaging-3d";
	}
	// 6. chunk-finance-docs (billing, fiscal, documents & PDF/canvas exporters)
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
	// 6b. chunk-outpatient-templates: isolate 2.25 MB authentic outpatient templates from clinical-core
	if (normalizedId.endsWith("/packages/shared/src/outpatient/stomtAuthenticRawTemplates.ts")) {
		return "chunk-outpatient-templates";
	}
	// 7. chunk-clinical-core (shared clinical catalogs, outpatient, anesthesia, patient safety)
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
	// 8. chunk-backoffice (sanpin, warehouse, inventory, mdlp, egisz, zip)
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
	// 9. Isolate server DB clients if referenced via shared schemas
	if (
		normalizedId.includes("/node_modules/drizzle-orm") ||
		normalizedId.includes("/node_modules/@electric-sql/")
	) {
		return "db-vendor";
	}
	return undefined;
}

export default defineConfig({
	root: __dirname,
	define: {
		__APP_VERSION__: JSON.stringify(resolvedWebAppVersion),
	},
	plugins: [
		react(),
		tailwindcss(),
		onnxMimePlugin(),
		excludeServerOnlyModelsFromDistPlugin(),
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
			resolveDependencies: resolveModulePreloadDependencies,
		},
		rollupOptions: {
			maxParallelFileOps: 2,
			output: {
				manualChunks: resolveManualChunk,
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
