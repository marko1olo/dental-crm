#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	DISPOSABLE_SCRIPT_RE,
	evaluateScriptsBudget,
	extractReferencedScriptPaths,
	MAX_SCRIPTS_CEILING,
} from "../check-scripts-budget.mjs";
import { loadVisualPresets, resolveSelectedPresets } from "../visual-harness.mjs";

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), "..", "..");

test("all scripts referenced by package.json and workflows exist on disk and meet H-2 budget", () => {
	const refs = extractReferencedScriptPaths(root);
	assert.ok(refs.length >= 25, `Expected >= 25 canonical script refs, got ${refs.length}`);

	for (const rel of refs) {
		assert.ok(
			fs.existsSync(path.join(root, rel)),
			`Referenced script missing on disk: ${rel}`,
		);
	}

	const summary = evaluateScriptsBudget(root);
	assert.equal(summary.maxCeiling, MAX_SCRIPTS_CEILING);
	assert.ok(MAX_SCRIPTS_CEILING <= 205, `Ceiling regressed above 205: ${MAX_SCRIPTS_CEILING}`);
	assert.deepEqual(summary.missingReferenced, [], `В package.json / CI остались ссылки на удалённые скрипты: ${summary.missingReferenced.join(", ")}. Почисти битые ссылки или восстанови канонический скрипт.`);
	assert.deepEqual(
		summary.disposableUnreferenced,
		[],
		`В scripts/ залезли одноразовые скрипты (${summary.disposableUnreferenced.join(", ")})! Перенеси временные пробы/скрины в scratch/ или оформи пресет в scripts/visual-harness.mjs (H-2 / 8au).`,
	);
	assert.ok(
		summary.totalScripts <= summary.maxCeiling,
		`scripts/ раздулся до ${summary.totalScripts} при потолке ${summary.maxCeiling}! Запрещено поднимать MAX_SCRIPTS_CEILING — вынеси временное в scratch/ или удали старый 2FP-скрипт.`,
	);
});

test("visual-harness presets load cleanly and disposable script blocker rejects regressions", () => {
	const presets = loadVisualPresets(path.join(root, "scripts", "visual-presets.json"));
	assert.ok(presets.length >= 20, `Expected >= 20 visual presets, got ${presets.length}`);
	const lifecycle = resolveSelectedPresets(presets, ["--group=lifecycle"]);
	assert.ok(lifecycle.length >= 10, `Expected >= 10 lifecycle presets, got ${lifecycle.length}`);

	const single = resolveSelectedPresets(presets, ["--preset=schedule,cbct_demo", "--no-xray"]);
	assert.equal(single.length, 2);
	assert.equal(single[0]?.enforceXray, false);

	const syntaxCheck = spawnSync(process.execPath, ["--check", path.join(root, "scripts", "visual-harness.mjs")], {
		encoding: "utf8",
	});
	assert.equal(syntaxCheck.status, 0, syntaxCheck.stderr);

	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/capture-new-shot.mjs"), true);
	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/smoke-foo-source.mjs"), true);
	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/gate0/foo.mjs"), true);
	assert.equal(DISPOSABLE_SCRIPT_RE.test("scripts/visual-harness.mjs"), false);
});
