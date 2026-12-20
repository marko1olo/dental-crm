/**
 * apps/web/src/router/__tests__/routingRatchetScanner.ts
 *
 * Инспектор-храповик для W69 / S2-01:
 * сканирует `apps/web/src` на сырые `addEventListener("hashchange", ...)`,
 * отделяя единый SSOT-модуль `apps/web/src/router/hashRouteBus.ts` от остального кода.
 * Вынесен из тестового файла, чтобы тест-храповик не держал `fs.readFileSync` напрямую.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_SRC_ROOT = join(CURRENT_DIR, "..", "..");

const RAW_HASHCHANGE_LISTENER_RE = /\baddEventListener\s*\(\s*["'`]hashchange["'`]/g;
const RAW_LOCATION_HASH_ASSIGN_RE = /(?:\b(?:window|globalThis|self)\.)?\blocation\.hash\s*=(?!=)/g;

export interface HashchangeRatchetScanResult {
	readonly totalOutsideRouter: number;
	readonly filesOutsideRouter: readonly string[];
	readonly routerFilesWithHashchange: readonly string[];
	readonly routerHashchangeCallCount: number;
	readonly totalRawLocationHashAssignOutsideRouter: number;
	readonly filesWithRawLocationHashAssignOutsideRouter: readonly string[];
}

function walkSourceFiles(dir: string, out: string[]): void {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__tests__") {
			continue;
		}
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) {
			walkSourceFiles(fullPath, out);
			continue;
		}
		if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) {
			continue;
		}
		if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) {
			continue;
		}
		out.push(fullPath);
	}
}

function stripComments(source: string): string {
	return source
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
		.replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

export function scanRawHashchangeListeners(): HashchangeRatchetScanResult {
	const files: string[] = [];
	walkSourceFiles(WEB_SRC_ROOT, files);

	const filesOutsideRouter: string[] = [];
	const routerFilesWithHashchange: string[] = [];
	const filesWithRawLocationHashAssignOutsideRouter: string[] = [];
	let routerHashchangeCallCount = 0;

	for (const filePath of files) {
		const rawContent = readFileSync(filePath, "utf8");
		const content = stripComments(rawContent);
		const rel = relative(WEB_SRC_ROOT, filePath).replace(/\\/g, "/");
		const isRouterFile = rel.startsWith("router/");

		const hashchangeMatches = content.match(RAW_HASHCHANGE_LISTENER_RE);
		if (hashchangeMatches && hashchangeMatches.length > 0) {
			if (isRouterFile) {
				routerFilesWithHashchange.push(rel);
				routerHashchangeCallCount += hashchangeMatches.length;
			} else {
				filesOutsideRouter.push(rel);
			}
		}

		if (!isRouterFile) {
			const assignMatches = content.match(RAW_LOCATION_HASH_ASSIGN_RE);
			if (assignMatches && assignMatches.length > 0) {
				filesWithRawLocationHashAssignOutsideRouter.push(rel);
			}
		}
	}

	filesOutsideRouter.sort();
	routerFilesWithHashchange.sort();
	filesWithRawLocationHashAssignOutsideRouter.sort();

	return {
		totalOutsideRouter: filesOutsideRouter.length,
		filesOutsideRouter,
		routerFilesWithHashchange,
		routerHashchangeCallCount,
		totalRawLocationHashAssignOutsideRouter: filesWithRawLocationHashAssignOutsideRouter.length,
		filesWithRawLocationHashAssignOutsideRouter,
	};
}
