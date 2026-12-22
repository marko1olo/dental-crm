import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	excludeServerOnlyModelsFromDistPlugin,
	resolveManualChunk,
	resolveModulePreloadDependencies,
} from "../../vite.config";
import {
	MAX_INITIAL_ENTRY_GZIP_BYTES,
	evaluateBundleBudget,
	extractStaticJsImports,
	parseEntryAssetsFromHtml,
} from "../../../../scripts/check-bundle-budget.mjs";

const MAX_INITIAL_ENTRY_RAW_BYTES = 1500 * 1024;
const FORBIDDEN_INITIAL_CHUNKS = [
	"chunk-imaging-3d",
	"chunk-analytics-charts",
	"chunk-finance-docs",
	"chunk-backoffice",
	"chunk-clinical-core",
	"chunk-outpatient-templates",
];
const FORBIDDEN_APP_CHUNKS = ["chunk-imaging-3d", "chunk-analytics-charts"];
const NAMED_CHUNKS = [
	"vendor-react",
	"vendor-query-state",
	"vendor-icons",
	"entry-core",
	"chunk-imaging-3d",
	"chunk-analytics-charts",
	"chunk-finance-docs",
	"chunk-backoffice",
	"chunk-clinical-core",
	"chunk-outpatient-templates",
];

function resolveRepoRoot(): string {
	return fs.existsSync(path.resolve(process.cwd(), "apps/web"))
		? process.cwd()
		: path.resolve(process.cwd(), "../..");
}

function collectTransitiveStaticImports(distAssetsDir: string, entryFile: string): Set<string> {
	const visited = new Set<string>();
	const queue = [entryFile];
	while (queue.length > 0) {
		const current = queue.shift();
		if (!current || visited.has(current)) continue;
		visited.add(current);
		const absPath = path.join(distAssetsDir, current);
		if (!fs.existsSync(absPath)) continue;
		const code = fs.readFileSync(absPath, "utf8");
		for (const dep of extractStaticJsImports(code, `assets/${current}`)) {
			const depFile = dep.replace(/^assets\//, "");
			if (!visited.has(depFile)) {
				queue.push(depFile);
			}
		}
	}
	return visited;
}

function findNamedChunkCycles(distAssetsDir: string): string[] {
	const files = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith(".js"));
	const chunkNameByFile = new Map<string, string>();
	for (const file of files) {
		for (const named of NAMED_CHUNKS) {
			if (file.startsWith(`${named}-`)) {
				chunkNameByFile.set(file, named);
				break;
			}
		}
	}

	const adj = new Map<string, Set<string>>();
	for (const [file, sourceChunk] of chunkNameByFile.entries()) {
		const code = fs.readFileSync(path.join(distAssetsDir, file), "utf8");
		const deps = extractStaticJsImports(code, `assets/${file}`);
		let out = adj.get(sourceChunk);
		if (!out) {
			out = new Set<string>();
			adj.set(sourceChunk, out);
		}
		for (const dep of deps) {
			const depFile = dep.replace(/^assets\//, "");
			const targetChunk = chunkNameByFile.get(depFile);
			if (targetChunk && targetChunk !== sourceChunk) {
				out.add(targetChunk);
			}
		}
	}

	const cycles: string[] = [];
	const state = new Map<string, number>();
	const stack: string[] = [];

	const dfs = (node: string): void => {
		state.set(node, 1);
		stack.push(node);
		for (const next of adj.get(node) ?? []) {
			const nextState = state.get(next) ?? 0;
			if (nextState === 1) {
				const startIdx = stack.indexOf(next);
				cycles.push([...stack.slice(startIdx), next].join(" -> "));
			} else if (nextState === 0) {
				dfs(next);
			}
		}
		stack.pop();
		state.set(node, 2);
	};

	for (const node of adj.keys()) {
		if ((state.get(node) ?? 0) === 0) {
			dfs(node);
		}
	}
	return cycles;
}

function matchForbiddenChunks(assetPaths: Iterable<string>, forbiddenChunks: readonly string[]): string[] {
	const hits: string[] = [];
	for (const assetPath of assetPaths) {
		const base = path.posix.basename(assetPath.replaceAll("\\", "/"));
		for (const forbidden of forbiddenChunks) {
			if (base.startsWith(`${forbidden}-`) || base === `${forbidden}.js`) {
				hits.push(`${forbidden} (${base})`);
			}
		}
	}
	return hits;
}

function inspectBuiltDistReport(distDir: string) {
	const distAssetsDir = path.join(distDir, "assets");
	const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
	const { modulePreloads } = parseEntryAssetsFromHtml(html);
	const files = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith(".js"));
	const appShellFile = files.find((f) => /^AppShell-[^.]+\.js$/.test(f)) ?? null;
	const appFile = files.find((f) => /^App-[^.]+\.js$/.test(f)) ?? null;

	const appShellReachable = appShellFile ? collectTransitiveStaticImports(distAssetsDir, appShellFile) : new Set<string>();
	const appReachable = appFile ? collectTransitiveStaticImports(distAssetsDir, appFile) : new Set<string>();
	const cycles = findNamedChunkCycles(distAssetsDir);
	const hasModelsDir = fs.existsSync(path.join(distDir, "models"));

	return {
		modulePreloads,
		appShellFile,
		appFile,
		appShellForbidden: matchForbiddenChunks(appShellReachable, FORBIDDEN_APP_CHUNKS),
		appForbidden: matchForbiddenChunks(appReachable, FORBIDDEN_APP_CHUNKS),
		cycles,
		hasModelsDir,
	};
}

describe("Neon-8: Cold-Start Bundle Architecture & Chunk Graph Budget", () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		while (tempDirs.length > 0) {
			const dir = tempDirs.pop();
			if (dir && fs.existsSync(dir)) {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		}
	});

	it("pins lightweight boot/platform helpers to entry-core and isolates heavy vendor/template chunks", () => {
		assert.equal(resolveManualChunk("C:/repo/apps/web/src/hooks/useIsMobile.ts"), "entry-core");
		assert.equal(
			resolveManualChunk("C:/repo/apps/web/src/lib/omniPlatform/environmentDetector.ts"),
			"entry-core",
		);
		assert.equal(resolveManualChunk("C:/repo/apps/web/src/native/mobileBridge.ts"), "entry-core");
		assert.equal(
			resolveManualChunk("C:/repo/apps/web/src/native/mobile/deviceAndNetworkBridge.ts"),
			"entry-core",
		);
		assert.equal(
			resolveManualChunk("C:/repo/apps/web/src/native/desktop/platformDetection.ts"),
			"entry-core",
		);
		assert.equal(
			resolveManualChunk("C:/repo/packages/shared/src/insurance/registryModules/registrySanitizer.ts"),
			"entry-core",
		);

		assert.equal(resolveManualChunk("\0commonjsHelpers.js"), "vendor-react");
		assert.equal(resolveManualChunk("C:/repo/node_modules/react/index.js"), "vendor-react");
		assert.equal(resolveManualChunk("C:/repo/node_modules/recharts/es6/index.js"), "chunk-analytics-charts");
		assert.equal(resolveManualChunk("C:/repo/node_modules/three/build/three.module.js"), "chunk-imaging-3d");
		assert.equal(
			resolveManualChunk("C:/repo/node_modules/@cornerstonejs/core/dist/esm/index.js"),
			"chunk-imaging-3d",
		);
		assert.equal(
			resolveManualChunk("C:/repo/apps/web/src/components/radiology/cbctPanoramicCpuEngine.ts"),
			undefined,
		);
		assert.equal(
			resolveManualChunk("C:/repo/packages/shared/src/outpatient/stomtAuthenticRawTemplates.ts"),
			"chunk-outpatient-templates",
		);

		const filteredPreloads = resolveModulePreloadDependencies("index.html", [
			"assets/entry-core-1.js",
			"assets/vendor-react-1.js",
			"assets/chunk-imaging-3d-1.js",
			"assets/chunk-analytics-charts-1.js",
			"assets/chunk-finance-docs-1.js",
			"assets/chunk-backoffice-1.js",
			"assets/chunk-clinical-core-1.js",
			"assets/chunk-outpatient-templates-1.js",
		]);
		assert.deepEqual(filteredPreloads, ["assets/entry-core-1.js", "assets/vendor-react-1.js"]);
	});

	it("excludeServerOnlyModelsFromDistPlugin strips dist/models while preserving sibling assets", () => {
		const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-models-diet-"));
		tempDirs.push(tmpRoot);
		const distDir = path.join(tmpRoot, "dist");
		const modelsDir = path.join(distDir, "models", "cephalometric");
		fs.mkdirSync(modelsDir, { recursive: true });
		fs.writeFileSync(path.join(distDir, "index.html"), "<html></html>");
		fs.writeFileSync(path.join(modelsDir, "landmarks-cepha29.int8.onnx"), new Uint8Array([1, 2, 3]));

		const plugin = excludeServerOnlyModelsFromDistPlugin();
		const configResolvedHook = plugin.configResolved;
		const closeBundleHook = plugin.closeBundle;
		assert.equal(typeof configResolvedHook, "function");
		assert.equal(typeof closeBundleHook, "function");
		if (typeof configResolvedHook === "function") {
			Reflect.apply(configResolvedHook, {}, [{ root: tmpRoot, build: { outDir: "dist" } }]);
		}
		if (typeof closeBundleHook === "function") {
			Reflect.apply(closeBundleHook, {}, []);
		}

		assert.equal(fs.existsSync(path.join(distDir, "models")), false);
		assert.equal(fs.existsSync(path.join(distDir, "index.html")), true);
	});

	it("built dist keeps initial entry < 1500 KB raw / <= 250 KB gzip, zero heavy chunks, zero cycles, and no dist/models", () => {
		const distDir = path.join(resolveRepoRoot(), "apps/web/dist");
		const distAssetsDir = path.join(distDir, "assets");
		assert.ok(fs.existsSync(distAssetsDir), "apps/web/dist/assets must exist (run vite build first)");

		const budget = evaluateBundleBudget(distDir, MAX_INITIAL_ENTRY_GZIP_BYTES);
		assert.equal(budget.ok, true, `Bundle budget failed: ${JSON.stringify(budget.forbiddenFindings)}`);
		assert.ok(
			budget.totalInitialJsRawBytes < MAX_INITIAL_ENTRY_RAW_BYTES,
			`Initial entry raw JS must be < 1500 KB, got ${(budget.totalInitialJsRawBytes / 1024).toFixed(2)} KB`,
		);
		assert.deepEqual(budget.forbiddenFindings, []);

		const report = inspectBuiltDistReport(distDir);
		assert.deepEqual(
			matchForbiddenChunks(report.modulePreloads, FORBIDDEN_INITIAL_CHUNKS),
			[],
			"index.html modulepreload must not reference heavy domain/3D/chart chunks",
		);
		assert.deepEqual(
			matchForbiddenChunks(
				budget.jsAssets.map((a) => a.path),
				FORBIDDEN_INITIAL_CHUNKS,
			),
			[],
			"Initial entry closure must not include heavy domain/3D/chart chunks",
		);

		assert.ok(report.appShellFile, "Expected AppShell-*.js chunk in dist/assets");
		assert.ok(report.appFile, "Expected App-*.js chunk in dist/assets");
		assert.deepEqual(report.appShellForbidden, [], "AppShell static graph must exclude imaging-3d and analytics-charts");
		assert.deepEqual(report.appForbidden, [], "App static graph must exclude imaging-3d and analytics-charts");
		assert.deepEqual(report.cycles, [], `Detected circular named chunks: ${report.cycles.join("; ")}`);
		assert.equal(report.hasModelsDir, false, "dist/models must not exist after vite build");
	});
});
