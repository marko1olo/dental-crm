#!/usr/bin/env node
/**
 * scripts/visual-harness.mjs — Canonical 4-State Visual Proof Runner (H-2 / W02).
 *
 * Replaces 1,000+ disposable capture-*, snap_*, gate0..2, and redteam_* scripts
 * with declarative presets from `scripts/visual-presets.json` backed by
 * `scripts/lib/visualProofEngine.mjs`.
 *
 * Usage:
 *   node scripts/visual-harness.mjs --list-presets
 *   node scripts/visual-harness.mjs --preset=schedule
 *   node scripts/visual-harness.mjs --group=lifecycle
 *   node scripts/visual-harness.mjs --all
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runVisualProofSuite } from "./lib/visualProofEngine.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PRESETS_PATH = path.join(__dirname, "visual-presets.json");

export function loadVisualPresets(presetsPath = PRESETS_PATH) {
	const raw = readFileSync(presetsPath, "utf8");
	const parsed = JSON.parse(raw);
	return Array.isArray(parsed.presets) ? parsed.presets : [];
}

export function resolveSelectedPresets(presets, argv) {
	const presetFlag = argv.find((a) => a.startsWith("--preset="))?.slice("--preset=".length);
	const groupFlag = argv.find((a) => a.startsWith("--group="))?.slice("--group=".length);
	const runAll = argv.includes("--all");
	const enforceXray = !argv.includes("--no-xray");

	let selected = [];
	if (runAll) {
		selected = presets;
	} else if (presetFlag) {
		const ids = new Set(presetFlag.split(",").map((s) => s.trim()).filter(Boolean));
		selected = presets.filter((p) => ids.has(p.id));
	} else if (groupFlag) {
		selected = presets.filter((p) => p.group === groupFlag);
	}

	return selected.map((preset) => ({
		...preset,
		enforceXray,
	}));
}

async function main() {
	const argv = process.argv.slice(2);
	const presets = loadVisualPresets();

	if (argv.includes("--help") || argv.length === 0) {
		console.log("Usage: node scripts/visual-harness.mjs [--list-presets] [--preset=<id[,id2]>] [--group=<name>] [--all] [--no-xray]");
		return;
	}

	if (argv.includes("--list-presets")) {
		console.log(`Available visual proof presets (${presets.length}):`);
		for (const p of presets) {
			console.log(`  - ${p.id} [${p.group}] (${p.hashRoute || p.baseUrl || "/"}) — ${p.title}`);
		}
		return;
	}

	const definitions = resolveSelectedPresets(presets, argv);
	if (definitions.length === 0) {
		console.error("[visual-harness] No matching presets found. Run with --list-presets to inspect available IDs.");
		process.exit(1);
	}

	await runVisualProofSuite(definitions);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	main().catch((err) => {
		console.error("[visual-harness] Fatal error:", err);
		process.exit(1);
	});
}
