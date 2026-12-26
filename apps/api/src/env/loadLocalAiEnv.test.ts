/**
 * @file apps/api/src/env/loadLocalAiEnv.test.ts
 * @description 6G unit & negative tests for the dev opt-in `local-secrets/ai.env` loader.
 * Runs in an isolated `os.tmpdir()` directory with 100% synthetic values (Mandate 8af).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { loadLocalAiEnv } from "./loadLocalAiEnv.js";

describe("loadLocalAiEnv — safe dev opt-in loader (Wave LLM-4.1)", () => {
	let tmpDir = "";

	beforeEach(() => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-local-ai-env-"));
	});

	afterEach(() => {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	});

	function writeLocalAiEnv(content: string): string {
		const target = path.join(tmpDir, "local-secrets", "ai.env");
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content, "utf8");
		return target;
	}

	it("1. Parses KEY=VALUE, strips single/double quotes, ignores comments, and NEVER leaks values in result", () => {
		const secretVal = "sk-mod-o-synth0-00112233445566778899aabbccddeeff00112233445566778899aabbccdd9999";
		writeLocalAiEnv(
			[
				"# synthetic dev env",
				`MODULAR_API_KEYS="${secretVal}"`,
				"DL_NEW_PRIMARY_MODEL='deepseek/deepseek-v4.1-flash-1214'",
				"CLOPTIMA_BASE_URL=https://api.cloptima.ai/v1/ai",
			].join("\n"),
		);

		const env: Record<string, string | undefined> = { NODE_ENV: "development" };
		const res = loadLocalAiEnv({ cwd: tmpDir, env });

		assert.equal(res.loaded, true);
		assert.equal(res.skippedReason, undefined);
		assert.equal(env.MODULAR_API_KEYS, secretVal);
		assert.equal(env.DL_NEW_PRIMARY_MODEL, "deepseek/deepseek-v4.1-flash-1214");
		assert.equal(env.CLOPTIMA_BASE_URL, "https://api.cloptima.ai/v1/ai");
		assert.deepEqual(
			res.loadedKeyNames,
			["MODULAR_API_KEYS", "DL_NEW_PRIMARY_MODEL", "CLOPTIMA_BASE_URL"],
		);
		assert.equal(JSON.stringify(res).includes("synth0-00112233"), false);
	});

	it("2. NEVER overwrites already-defined env variables (including empty string)", () => {
		writeLocalAiEnv(
			[
				"MODULAR_API_KEYS=from-file-should-not-win",
				"CLOPTIMA_API_KEYS=from-file-empty-should-not-win",
				"DL_NEW_API_KEYS=dl_sk_synth_from_file_0001",
			].join("\n"),
		);

		const env: Record<string, string | undefined> = {
			NODE_ENV: "development",
			MODULAR_API_KEYS: "already-set",
			CLOPTIMA_API_KEYS: "",
		};
		const res = loadLocalAiEnv({ cwd: tmpDir, env });

		assert.equal(res.loaded, true);
		assert.equal(env.MODULAR_API_KEYS, "already-set");
		assert.equal(env.CLOPTIMA_API_KEYS, "");
		assert.equal(env.DL_NEW_API_KEYS, "dl_sk_synth_from_file_0001");
		assert.deepEqual(res.skippedExistingKeyNames, [
			"MODULAR_API_KEYS",
			"CLOPTIMA_API_KEYS",
		]);
		assert.deepEqual(res.loadedKeyNames, ["DL_NEW_API_KEYS"]);
	});

	it("3. Blocks loading in NODE_ENV=production unless DENTE_LOAD_LOCAL_AI_ENV=1 or allowInProduction=true", () => {
		writeLocalAiEnv("DL_NEW_API_KEYS=dl_sk_synth_prod_guard_0001\n");

		const prodEnv: Record<string, string | undefined> = { NODE_ENV: "production" };
		const blocked = loadLocalAiEnv({ cwd: tmpDir, env: prodEnv });
		assert.equal(blocked.loaded, false);
		assert.equal(blocked.skippedReason, "production_guard");
		assert.equal(prodEnv.DL_NEW_API_KEYS, undefined);

		const prodOptInEnv: Record<string, string | undefined> = {
			NODE_ENV: "production",
			DENTE_LOAD_LOCAL_AI_ENV: "1",
		};
		const allowed = loadLocalAiEnv({ cwd: tmpDir, env: prodOptInEnv });
		assert.equal(allowed.loaded, true);
		assert.equal(prodOptInEnv.DL_NEW_API_KEYS, "dl_sk_synth_prod_guard_0001");

		const prodDiEnv: Record<string, string | undefined> = { NODE_ENV: "production" };
		const allowedDi = loadLocalAiEnv({
			cwd: tmpDir,
			env: prodDiEnv,
			allowInProduction: true,
		});
		assert.equal(allowedDi.loaded, true);
		assert.equal(prodDiEnv.DL_NEW_API_KEYS, "dl_sk_synth_prod_guard_0001");
	});

	it("4. Respects explicit disable flags (0/false/off) and isolateProviderKeys guard", () => {
		writeLocalAiEnv("MODULAR_API_KEYS=should-never-load\n");

		for (const flag of ["0", "false", "off", " FALSE "]) {
			const env: Record<string, string | undefined> = {
				NODE_ENV: "development",
				DENTE_LOAD_LOCAL_AI_ENV: flag,
			};
			const res = loadLocalAiEnv({ cwd: tmpDir, env });
			assert.equal(res.loaded, false);
			assert.equal(res.skippedReason, "disabled_by_env");
			assert.equal(env.MODULAR_API_KEYS, undefined);
		}

		const isolatedEnv: Record<string, string | undefined> = { NODE_ENV: "development" };
		const isolatedRes = loadLocalAiEnv({
			cwd: tmpDir,
			env: isolatedEnv,
			isolateProviderKeys: () => true,
		});
		assert.equal(isolatedRes.loaded, false);
		assert.equal(isolatedRes.skippedReason, "isolated_test_env");
		assert.equal(isolatedEnv.MODULAR_API_KEYS, undefined);
	});

	it("5. Resolves ../../local-secrets/ai.env from nested app cwd, returns file_not_found when absent, and logs structured warning on read error", () => {
		const nestedCwd = path.join(tmpDir, "apps", "api");
		fs.mkdirSync(nestedCwd, { recursive: true });

		const missingRes = loadLocalAiEnv({
			cwd: nestedCwd,
			env: { NODE_ENV: "development" },
		});
		assert.equal(missingRes.loaded, false);
		assert.equal(missingRes.skippedReason, "file_not_found");

		writeLocalAiEnv("KEENABLE_SEARCH_MODE=pro\n");
		const nestedEnv: Record<string, string | undefined> = { NODE_ENV: "development" };
		const nestedRes = loadLocalAiEnv({ cwd: nestedCwd, env: nestedEnv });
		assert.equal(nestedRes.loaded, true);
		assert.equal(nestedEnv.KEENABLE_SEARCH_MODE, "pro");

		const dirAsFile = path.join(tmpDir, "broken-ai.env");
		fs.mkdirSync(dirAsFile);
		const warnings: Array<{ level: string; module: string; error: string }> = [];
		const errRes = loadLocalAiEnv({
			filePath: dirAsFile,
			env: { NODE_ENV: "development" },
			onWarning: (entry) => warnings.push(entry),
		});
		assert.equal(errRes.loaded, false);
		assert.equal(errRes.skippedReason, "read_error");
		assert.equal(warnings.length, 1);
		assert.equal(warnings[0]?.level, "warn");
		assert.equal(warnings[0]?.module, "env");
		assert.ok((warnings[0]?.error ?? "").length > 0);
	});
});
