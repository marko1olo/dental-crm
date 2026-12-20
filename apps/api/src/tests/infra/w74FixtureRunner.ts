/**
 * apps/api/src/tests/infra/w74FixtureRunner.ts
 *
 * Изолированный runner временных фикстур для тестирования CLI-жизненного цикла
 * храповика `scripts/check-systemic-hygiene.mjs` (без прямых `fs.readFileSync` в `test(...)`).
 */

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
export const W74_REPO_ROOT = resolve(CURRENT_DIR, "..", "..", "..", "..", "..");
export const W74_GATE_SCRIPT = join(W74_REPO_ROOT, "scripts", "check-systemic-hygiene.mjs");

export interface HygieneBaselineJsonShape {
	clinicTime: { totals: Record<string, number>; files: Record<string, unknown> };
	fakeRequisites: { totals: Record<string, number>; files: Record<string, unknown> };
}

export interface W74FixtureWorkspace {
	readonly root: string;
	readonly baselinePath: string;
	writeFile(relPath: string, content: string): void;
	removeFile(relPath: string): void;
	readBaselineText(): string;
	readBaselineJson(): HygieneBaselineJsonShape;
	runCli(args: readonly string[]): SpawnSyncReturns<string>;
	cleanup(): void;
}

export function createW74FixtureWorkspace(): W74FixtureWorkspace {
	const root = mkdtempSync(join(tmpdir(), "dente-w74-hygiene-"));
	const baselinePath = join(root, "baseline.json");

	return {
		root,
		baselinePath,
		writeFile(relPath: string, content: string): void {
			const full = join(root, relPath);
			mkdirSync(dirname(full), { recursive: true });
			writeFileSync(full, content, "utf8");
		},
		removeFile(relPath: string): void {
			rmSync(join(root, relPath), { force: true });
		},
		readBaselineText(): string {
			return readFileSync(baselinePath, "utf8");
		},
		readBaselineJson(): HygieneBaselineJsonShape {
			return JSON.parse(readFileSync(baselinePath, "utf8")) as HygieneBaselineJsonShape;
		},
		runCli(args: readonly string[]): SpawnSyncReturns<string> {
			return spawnSync(process.execPath, [W74_GATE_SCRIPT, ...args], {
				cwd: W74_REPO_ROOT,
				encoding: "utf8",
				timeout: 15_000,
			});
		},
		cleanup(): void {
			rmSync(root, { recursive: true, force: true });
		},
	};
}
