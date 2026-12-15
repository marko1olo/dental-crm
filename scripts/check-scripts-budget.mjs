#!/usr/bin/env node
/**
 * check-scripts-budget.mjs — H-2 / H-58 Canonical Scripts Budget & One-Off Bloat Blocker.
 *
 * Prevents regressions in `scripts/` back toward 1,954 disposable capture/probe/fix files:
 *  1. Verifies every `scripts/...` target referenced in package.json & .github/workflows exists on disk.
 *  2. Enforces monotonic ceiling (`MAX_SCRIPTS_CEILING`) on total files in `scripts/`.
 *  3. Blocks disposable script names (`scripts/capture-*`, `scripts/fix_*`, `scripts/patch_*`, `scripts/probe*`, etc.)
 *     outside declared package.json references.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, "..");

export const DISPOSABLE_SCRIPT_RE =
	/^scripts\/(?:capture|take[_-]|takeScreenshots|recapture|screenshot|snap[_-]|wait[_-]|redteam[_-]|visual_audit|probe|debug|diagnose|inspect|fix[_-]|patch[_-]|scratch|dumb_llm|gate\d+\/|smoke-.*-source\.mjs$)/i;
/**
 * Canonical scripts ceiling after H-2 / W02 purge (338 -> 201 files, +4 headroom = 205):
 *  - 106 protected core (27 check*, 36 tests/, 9 config/hooks/manifests, 19 root runners/CLI, 4 seed*, 9 core lib/, 2 visual-harness/presets)
 *  -  77 runtime smoke-* referenced by package.json / CI
 *  -  12 lib/ helpers used by runtime smoke-*
 *  -   6 domain assets/probes (2 art/, 2 hardware-probe.*, 2 ingest-ambient-music + test)
 */
export const MAX_SCRIPTS_CEILING = 205;

function walkFiles(dir, out = []) {
	if (!fs.existsSync(dir)) return out;
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, ent.name);
		if (ent.isDirectory()) {
			walkFiles(full, out);
		} else if (ent.isFile()) {
			out.push(full);
		}
	}
	return out;
}

export function extractReferencedScriptPaths(root = DEFAULT_ROOT) {
	const refs = new Set();
	const pkgPath = path.join(root, "package.json");
	const sources = [pkgPath];
	const ghDir = path.join(root, ".github", "workflows");
	if (fs.existsSync(ghDir)) {
		for (const f of walkFiles(ghDir)) {
			if (/\.(?:yml|yaml)$/i.test(f)) sources.push(f);
		}
	}
	const scriptRefRe = /(?<![A-Za-z0-9_/-])scripts\/[A-Za-z0-9_./*-]+\.(?:mjs|cjs|js|ts|ps1|sh|py)/g;
	for (const src of sources) {
		if (!fs.existsSync(src)) continue;
		const content = fs.readFileSync(src, "utf8");
		const matches = content.match(scriptRefRe);
		if (!matches) continue;
		for (const match of matches) {
			if (!match.includes("*")) refs.add(match);
		}
	}
	return [...refs].sort();
}

export function evaluateScriptsBudget(root = DEFAULT_ROOT) {
	const scriptsDir = path.join(root, "scripts");
	const files = walkFiles(scriptsDir)
		.map((f) => path.relative(root, f).replaceAll("\\", "/"))
		.sort();
	const referenced = extractReferencedScriptPaths(root);
	const referencedSet = new Set(referenced);
	const missingReferenced = referenced.filter((rel) => !fs.existsSync(path.join(root, rel)));
	const disposableUnreferenced = files.filter(
		(rel) => DISPOSABLE_SCRIPT_RE.test(rel) && !referencedSet.has(rel),
	);

	return {
		totalScripts: files.length,
		maxCeiling: MAX_SCRIPTS_CEILING,
		referencedCount: referenced.length,
		missingReferenced,
		disposableUnreferenced,
		ok:
			files.length <= MAX_SCRIPTS_CEILING &&
			missingReferenced.length === 0 &&
			disposableUnreferenced.length === 0,
	};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	const result = evaluateScriptsBudget(DEFAULT_ROOT);
	console.log(
		`[check:scripts-budget] files=${result.totalScripts}/${result.maxCeiling} refs=${result.referencedCount} missing=${result.missingReferenced.length} disposable=${result.disposableUnreferenced.length}`,
	);
	if (result.missingReferenced.length > 0) {
		console.error("Missing referenced scripts:", result.missingReferenced.slice(0, 20));
	}
	if (result.disposableUnreferenced.length > 0) {
		console.error(
			"Disposable scripts not allowed in scripts/ (put one-offs in scratch/):",
			result.disposableUnreferenced.slice(0, 20),
		);
	}
	if (result.totalScripts > result.maxCeiling) {
		console.error(
			`Scripts count ${result.totalScripts} exceeds MAX_SCRIPTS_CEILING (${result.maxCeiling})`,
		);
	}
	if (!result.ok) {
		printFailureManifesto("BUNDLE_AND_SCRIPTS_BUDGET", {
			details: `scripts/: ${result.totalScripts}/${result.maxCeiling}, missingRefs=${result.missingReferenced.length}, disposable=${result.disposableUnreferenced.length}`,
		});
	}
	process.exit(result.ok ? 0 : 1);
}
