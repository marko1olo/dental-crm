#!/usr/bin/env node

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
	evaluateScriptsBudget,
	extractReferencedScriptPaths,
} from "../check-scripts-budget.mjs";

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
	assert.deepEqual(summary.missingReferenced, []);
	assert.deepEqual(
		summary.disposableUnreferenced,
		[],
		`Unexpected disposable scripts found: ${summary.disposableUnreferenced.join(", ")}`,
	);
	assert.ok(
		summary.totalScripts <= summary.maxCeiling,
		`scripts/ count ${summary.totalScripts} exceeds ceiling ${summary.maxCeiling}`,
	);
});
