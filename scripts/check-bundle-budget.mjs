#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, "..");

export const MAX_INITIAL_ENTRY_GZIP_BYTES = 250 * 1024;
export const FORBIDDEN_ENTRY_PATTERNS = [
	{ name: "recharts", chunkRe: /recharts/i, contentRe: /\brecharts\b|ResponsiveContainer/ },
	{ name: "@cornerstonejs", chunkRe: /cornerstone|imaging-3d/i, contentRe: /@cornerstonejs/ },
	{ name: "cornerstone", chunkRe: /cornerstone|imaging-3d/i, contentRe: /\bcornerstone(?:3D|Core|Tools)?\b/ },
	{ name: "pdfjs", chunkRe: /pdfjs/i, contentRe: /\bpdfjs(?:-dist|Worker|Lib)\b/ },
	{ name: "jspdf", chunkRe: /jspdf/i, contentRe: /\bjsPDF\b|\bjspdf\b/ },
	{
		name: "three",
		chunkRe: /(?:^|[-_/])three(?:\b|[-_.])|imaging-3d/i,
		contentRe: /\bTHREE\.(?:WebGLRenderer|Scene|PerspectiveCamera|BufferGeometry)\b|three-stdlib/,
	},
];

export function parseEntryAssetsFromHtml(html) {
	const scripts = new Set();
	const modulePreloads = new Set();
	const stylesheets = new Set();

	const scriptRe = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
	for (const match of html.matchAll(scriptRe)) {
		const src = match[1]?.trim();
		if (src) scripts.add(src.replace(/^\//, ""));
	}

	const linkRe = /<link\b[^>]*>/gi;
	for (const match of html.matchAll(linkRe)) {
		const tag = match[0];
		const relMatch = tag.match(/\brel=["']([^"']+)["']/i);
		const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
		const rel = (relMatch?.[1] ?? "").toLowerCase();
		const href = hrefMatch?.[1]?.trim();
		if (!href) continue;
		const normalized = href.replace(/^\//, "");
		if (rel === "modulepreload") {
			modulePreloads.add(normalized);
		} else if (rel === "stylesheet") {
			stylesheets.add(normalized);
		}
	}

	return {
		scripts: [...scripts],
		modulePreloads: [...modulePreloads],
		stylesheets: [...stylesheets],
	};
}

export function extractStaticJsImports(code, currentAssetRelPath) {
	const deps = new Set();
	const currentDir = path.posix.dirname(currentAssetRelPath.replaceAll("\\", "/"));
	const staticImportRe =
		/\b(?:import|export)\s*(?:[^"'`();]*?\bfrom\s*)?["'](\.[^"']+\.m?js)["']/g;
	for (const match of code.matchAll(staticImportRe)) {
		const specifier = match[1];
		if (!specifier) continue;
		const resolved = path.posix.normalize(path.posix.join(currentDir, specifier));
		deps.add(resolved.replace(/^\.\//, ""));
	}
	return [...deps];
}

export function findForbiddenEntryDependencies(assetName, code) {
	const hits = [];
	for (const rule of FORBIDDEN_ENTRY_PATTERNS) {
		if (rule.chunkRe.test(assetName) || rule.contentRe.test(code)) {
			hits.push(rule.name);
		}
	}
	return hits;
}

export function collectReachableAssets(distDir) {
	const indexHtmlPath = path.join(distDir, "index.html");
	if (!fs.existsSync(indexHtmlPath)) {
		throw new Error(`Missing Vite build entry HTML: ${indexHtmlPath}`);
	}
	const html = fs.readFileSync(indexHtmlPath, "utf8");
	const { scripts, modulePreloads, stylesheets } = parseEntryAssetsFromHtml(html);

	const initialRoots = [...new Set([...scripts, ...modulePreloads])];
	const visited = new Set();
	const queue = [...initialRoots];
	const jsAssets = [];

	while (queue.length > 0) {
		const rel = queue.shift();
		if (!rel || visited.has(rel)) continue;
		visited.add(rel);

		const absPath = path.join(distDir, rel);
		if (!fs.existsSync(absPath)) {
			throw new Error(`Entry references missing asset: ${rel}`);
		}
		const buf = fs.readFileSync(absPath);
		const code = buf.toString("utf8");
		const gzipBytes = gzipSync(buf, { level: 9 }).length;
		const forbidden = findForbiddenEntryDependencies(rel, code);
		jsAssets.push({
			path: rel,
			rawBytes: buf.length,
			gzipBytes,
			forbidden,
		});

		for (const dep of extractStaticJsImports(code, rel)) {
			if (!visited.has(dep)) {
				queue.push(dep);
			}
		}
	}

	const cssAssets = [];
	for (const rel of stylesheets) {
		const absPath = path.join(distDir, rel);
		if (!fs.existsSync(absPath)) continue;
		const buf = fs.readFileSync(absPath);
		cssAssets.push({
			path: rel,
			rawBytes: buf.length,
			gzipBytes: gzipSync(buf, { level: 9 }).length,
		});
	}

	return { jsAssets, cssAssets };
}

export function evaluateBundleBudget(
	distDir,
	maxInitialEntryGzipBytes = MAX_INITIAL_ENTRY_GZIP_BYTES,
) {
	const { jsAssets, cssAssets } = collectReachableAssets(distDir);
	const totalInitialJsRawBytes = jsAssets.reduce((sum, a) => sum + a.rawBytes, 0);
	const totalInitialJsGzipBytes = jsAssets.reduce((sum, a) => sum + a.gzipBytes, 0);
	const totalInitialCssGzipBytes = cssAssets.reduce((sum, a) => sum + a.gzipBytes, 0);

	const forbiddenFindings = jsAssets.flatMap((asset) =>
		asset.forbidden.map((dep) => ({ asset: asset.path, dependency: dep })),
	);

	const budgetExceeded = totalInitialJsGzipBytes > maxInitialEntryGzipBytes;
	const ok = !budgetExceeded && forbiddenFindings.length === 0;

	return {
		ok,
		maxInitialEntryGzipBytes,
		totalInitialJsRawBytes,
		totalInitialJsGzipBytes,
		totalInitialJsGzipKb: Number((totalInitialJsGzipBytes / 1024).toFixed(2)),
		totalInitialCssGzipBytes,
		totalInitialCssGzipKb: Number((totalInitialCssGzipBytes / 1024).toFixed(2)),
		jsAssets,
		cssAssets,
		forbiddenFindings,
		budgetExceeded,
	};
}

function runViteBuild(root) {
	const tscCli = path.join(root, "node_modules", "typescript", "bin", "tsc");
	const sharedDir = path.join(root, "packages", "shared");
	const sharedBuild = spawnSync(
		process.execPath,
		["--max-old-space-size=2048", tscCli, "-p", "tsconfig.json"],
		{
			cwd: sharedDir,
			stdio: "inherit",
		},
	);
	if (sharedBuild.status !== 0) {
		const reason = sharedBuild.error?.message ?? `exit code ${sharedBuild.status}`;
		throw new Error(`@dental/shared build failed: ${reason}`);
	}

	const viteCli = path.join(root, "node_modules", "vite", "bin", "vite.js");
	const webDir = path.join(root, "apps", "web");
	const webBuild = spawnSync(
		process.execPath,
		["--max-old-space-size=4096", viteCli, "build"],
		{
			cwd: webDir,
			stdio: "inherit",
		},
	);
	if (webBuild.status !== 0) {
		const reason = webBuild.error?.message ?? `exit code ${webBuild.status}`;
		throw new Error(`@dental/web vite build failed: ${reason}`);
	}
}

function main() {
	const args = process.argv.slice(2);
	const skipBuild = args.includes("--skip-build");
	const jsonMode = args.includes("--json");
	const rootIdx = args.indexOf("--root");
	const root = rootIdx !== -1 && args[rootIdx + 1]
		? path.resolve(args[rootIdx + 1])
		: DEFAULT_ROOT;

	if (!skipBuild) {
		runViteBuild(root);
	}

	const distDir = path.join(root, "apps", "web", "dist");
	const report = evaluateBundleBudget(distDir);

	if (jsonMode) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		console.log(
			`[check:bundle-budget] initialEntryJsGzip=${report.totalInitialJsGzipKb} KB / ${(
				report.maxInitialEntryGzipBytes / 1024
			).toFixed(0)} KB (${report.totalInitialJsGzipBytes} B), raw=${(
				report.totalInitialJsRawBytes / 1024
			).toFixed(2)} KB, cssGzip=${report.totalInitialCssGzipKb} KB`,
		);
		for (const asset of report.jsAssets) {
			console.log(
				`  - ${asset.path}: ${(asset.gzipBytes / 1024).toFixed(2)} KB gz (${(
					asset.rawBytes / 1024
				).toFixed(2)} KB raw)`,
			);
		}
		if (report.forbiddenFindings.length > 0) {
			console.error("[check:bundle-budget] FORBIDDEN dependencies in initial entry:");
			for (const hit of report.forbiddenFindings) {
				console.error(`  * ${hit.dependency} detected in ${hit.asset}`);
			}
		}
	}

	if (!report.ok) {
		if (!jsonMode) {
			printFailureManifesto("BUNDLE_AND_SCRIPTS_BUDGET", {
				details: `initialEntryJsGzip=${report.totalInitialJsGzipKb} KB (лимит ${(report.maxInitialEntryGzipBytes / 1024).toFixed(0)} KB), forbiddenDeps=${report.forbiddenFindings.length}`,
			});
		}
		process.exitCode = 1;
	}
}

const isEntryRun =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntryRun) {
	main();
}
