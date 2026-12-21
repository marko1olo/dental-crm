#!/usr/bin/env node
/**
 * scripts/check-model-licenses.mjs
 *
 * MINE-11 Machine Gate: Model Weight License Purity Guard
 *
 * Scans the repository for binary ML model artifacts (`.onnx`, `.gguf`, `.bin`)
 * and fails with Exit Code 1 if ANY artifact:
 *   1) is not explicitly registered in `MODEL_LICENSE_MANIFEST.json`, OR
 *   2) has a license outside the strict allowlist (`Apache-2.0`, `MIT`, `BSD-3-Clause`), OR
 *   3) fails SHA-256 integrity verification against `MODEL_LICENSE_MANIFEST.json`, OR
 *   4) is listed in `MODEL_LICENSE_MANIFEST.json` with a disallowed license or missing file.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

export const ALLOWED_MODEL_LICENSES = new Set([
	"Apache-2.0",
	"MIT",
	"BSD-3-Clause",
]);

export const TRACKED_MODEL_EXTENSIONS = new Set([
	".onnx",
	".gguf",
	".bin",
	".safetensors",
	".pt",
	".pth",
	".tflite",
	".mlmodel",
	".ckpt",
	".weights",
]);

const MODEL_CATALOG_SEARCH_ROOTS = ["electron/src", "apps/api/src", "apps/web/src", "packages/shared/src"];
const MODEL_CATALOG_FILE_RE =
	/(?:^|\/)(?:sttCatalog|modelCatalog|modelManifest|onDeviceStt\/catalog)\.(?:cjs|mjs|js|ts|json)$/i;
const TOXIC_LICENSE_PATTERNS = [
	{ id: "AGPL", re: /\bAGPL(?:-[0-9.]+)?\b/i },
	{ id: "GPL", re: /\bGPL-(?:2|3)(?:\.0)?\b/i },
	{ id: "CC-BY-NC", re: /\bCC-BY-NC\b/i },
	{ id: "Non-Commercial", re: /\bNon[- ]?Commercial\b/i },
	{ id: "Ultralytics", re: /\bultralytics\b/i },
];

const SKIP_DIRS = new Set([
	".git",
	"node_modules",
	"dist",
	"build",
	".next",
	".turbo",
	"coverage",
	"reference_repos",
	"scratch",
	".data",
	"backups",
	"appDataDir",
]);

function normalizeRelPath(rootDir, absPath) {
	return path.relative(rootDir, absPath).split(path.sep).join("/");
}

export function computeFileSha256(filePath) {
	const hash = crypto.createHash("sha256");
	const buf = fs.readFileSync(filePath);
	hash.update(buf);
	return hash.digest("hex");
}

function walkTrackedArtifacts(rootDir, currentDir = rootDir, found = []) {
	if (!fs.existsSync(currentDir)) return found;
	const entries = fs.readdirSync(currentDir, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name)) continue;
			walkTrackedArtifacts(rootDir, path.join(currentDir, entry.name), found);
			continue;
		}
		if (!entry.isFile()) continue;
		const ext = path.extname(entry.name).toLowerCase();
		if (TRACKED_MODEL_EXTENSIONS.has(ext)) {
			found.push(path.join(currentDir, entry.name));
		}
	}
	return found;
}

function walkModelCatalogFiles(rootDir) {
	const found = [];
	for (const relRoot of MODEL_CATALOG_SEARCH_ROOTS) {
		const absRoot = path.join(rootDir, relRoot);
		if (!fs.existsSync(absRoot)) continue;
		const stack = [absRoot];
		while (stack.length > 0) {
			const dir = stack.pop();
			for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
				if (entry.isDirectory()) {
					if (SKIP_DIRS.has(entry.name) || entry.name === "__tests__") continue;
					stack.push(path.join(dir, entry.name));
					continue;
				}
				if (!entry.isFile()) continue;
				if (/\.(test|spec)\.[a-z]+$/i.test(entry.name)) continue;
				const full = path.join(dir, entry.name);
				const rel = normalizeRelPath(rootDir, full);
				if (MODEL_CATALOG_FILE_RE.test(rel)) {
					found.push(full);
				}
			}
		}
	}
	return found.sort();
}

export function auditModelCatalogs(resolvedRoot, manifest) {
	const catalogFiles = walkModelCatalogFiles(resolvedRoot);
	const violations = [];
	let auditedCatalogModels = 0;

	const detoxedNames = Array.isArray(manifest?.detoxedArtifacts)
		? manifest.detoxedArtifacts
				.map((item) => (typeof item?.path === "string" ? path.basename(item.path) : ""))
				.filter(Boolean)
		: [];

	for (const absFile of catalogFiles) {
		const relPath = normalizeRelPath(resolvedRoot, absFile);
		const raw = fs.readFileSync(absFile, "utf8");
		// Strip comments so policy comments explaining why AGPL is banned do not false-positive
		const code = raw
			.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
			.replace(/(^|[^:])\/\/.*$/gm, "$1");

		// Count model entries (id + download/cdn/entryFileName/huggingFaceRepo)
		const idMatches = code.match(/\b(?:entryFileName|huggingFaceRepo|cdnUrl|downloadUrl)\s*:/g);
		if (idMatches) {
			// Group per model block: count distinct id declarations if present, else url/entry hints
			const blockIds = code.match(/^\s*id\s*:\s*["'`][^"'`]+["'`]/gm);
			auditedCatalogModels += blockIds ? blockIds.length : idMatches.length;
		}

		// 1. Validate every explicit object property `license: "..."` (not ternary `pkg.license ? ... : "missing"`)
		for (const m of code.matchAll(/(?:^|[{,\n])\s*["']?license["']?\s*:\s*["'`]([^"'`]+)["'`]/gm)) {
			const declaredLicense = m[1].trim();
			if (!ALLOWED_MODEL_LICENSES.has(declaredLicense)) {
				violations.push({
					code: "CATALOG_DISALLOWED_MODEL_LICENSE",
					path: relPath,
					message: `Model catalog '${relPath}' declares disallowed license '${declaredLicense}'. Allowed: Apache-2.0 | MIT | BSD-3-Clause.`,
				});
			}
		}

		// 2. Catch toxic license tokens inside string literals of catalog definitions
		for (const strMatch of code.matchAll(/["'`]([^"'`\n]{3,200})["'`]/g)) {
			const strVal = strMatch[1];
			for (const toxic of TOXIC_LICENSE_PATTERNS) {
				if (toxic.re.test(strVal)) {
					violations.push({
						code: "CATALOG_TOXIC_LICENSE_REFERENCE",
						path: relPath,
						message: `Model catalog '${relPath}' references toxic/non-permissive license '${toxic.id}' in "${strVal.slice(0, 80)}".`,
					});
				}
			}
		}

		// 3. Ensure detoxed AGPL artifacts never return to runtime model catalogs
		for (const bannedName of detoxedNames) {
			if (code.includes(bannedName)) {
				violations.push({
					code: "DETOXED_MODEL_REINTRODUCED",
					path: relPath,
					message: `Detoxed AGPL/banned artifact '${bannedName}' was reintroduced in model catalog '${relPath}' (MINE-11).`,
				});
			}
		}
	}

	return {
		scannedCatalogs: catalogFiles.length,
		auditedCatalogModels,
		catalogFiles: catalogFiles.map((f) => normalizeRelPath(resolvedRoot, f)),
		violations,
	};
}

export function auditModelLicenses({
	rootDir = process.cwd(),
	manifestPath = path.join(rootDir, "MODEL_LICENSE_MANIFEST.json"),
} = {}) {
	const violations = [];
	const resolvedRoot = path.resolve(rootDir);
	const resolvedManifest = path.resolve(manifestPath);

	if (!fs.existsSync(resolvedManifest)) {
		return {
			ok: false,
			scannedFiles: 0,
			registeredModels: 0,
			violations: [
				{
					code: "MANIFEST_MISSING",
					path: normalizeRelPath(resolvedRoot, resolvedManifest),
					message: "MODEL_LICENSE_MANIFEST.json is missing at repository root.",
				},
			],
		};
	}

	let manifest;
	try {
		manifest = JSON.parse(fs.readFileSync(resolvedManifest, "utf8"));
	} catch (err) {
		return {
			ok: false,
			scannedFiles: 0,
			registeredModels: 0,
			violations: [
				{
					code: "MANIFEST_INVALID_JSON",
					path: normalizeRelPath(resolvedRoot, resolvedManifest),
					message: `MODEL_LICENSE_MANIFEST.json is invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
				},
			],
		};
	}

	if (!manifest || typeof manifest !== "object" || !Array.isArray(manifest.models)) {
		return {
			ok: false,
			scannedFiles: 0,
			registeredModels: 0,
			violations: [
				{
					code: "MANIFEST_INVALID_SCHEMA",
					path: normalizeRelPath(resolvedRoot, resolvedManifest),
					message: "MODEL_LICENSE_MANIFEST.json must contain a 'models' array.",
				},
			],
		};
	}

	const manifestByPath = new Map();
	for (const entry of manifest.models) {
		if (!entry || typeof entry !== "object" || typeof entry.path !== "string" || !entry.path.trim()) {
			violations.push({
				code: "MANIFEST_ENTRY_INVALID",
				path: "MODEL_LICENSE_MANIFEST.json",
				message: "Every model entry in MODEL_LICENSE_MANIFEST.json must specify a non-empty 'path'.",
			});
			continue;
		}
		const relPath = entry.path.replace(/\\/g, "/").replace(/^\.\//, "");
		manifestByPath.set(relPath, entry);

		const license = typeof entry.license === "string" ? entry.license.trim() : "";
		if (!ALLOWED_MODEL_LICENSES.has(license)) {
			violations.push({
				code: "DISALLOWED_MODEL_LICENSE",
				path: relPath,
				message: `Model '${relPath}' declares disallowed license '${license || "<empty>"}'. Allowed: Apache-2.0 | MIT | BSD-3-Clause.`,
			});
		}

		const absPath = path.resolve(resolvedRoot, relPath);
		if (!fs.existsSync(absPath)) {
			violations.push({
				code: "MANIFEST_FILE_MISSING",
				path: relPath,
				message: `Registered model '${relPath}' does not exist on disk.`,
			});
			continue;
		}

		if (typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(entry.sha256.trim())) {
			violations.push({
				code: "MANIFEST_SHA256_MISSING",
				path: relPath,
				message: `Registered model '${relPath}' must include a valid 64-char hex 'sha256' checksum.`,
			});
		} else {
			const actualSha = computeFileSha256(absPath);
			if (actualSha.toLowerCase() !== entry.sha256.trim().toLowerCase()) {
				violations.push({
					code: "MANIFEST_SHA256_MISMATCH",
					path: relPath,
					message: `SHA-256 mismatch for '${relPath}': expected ${entry.sha256}, actual ${actualSha}.`,
				});
			}
		}
	}

	const discoveredFiles = walkTrackedArtifacts(resolvedRoot);
	for (const absFile of discoveredFiles) {
		const relPath = normalizeRelPath(resolvedRoot, absFile);
		if (!manifestByPath.has(relPath)) {
			violations.push({
				code: "UNREGISTERED_MODEL_ARTIFACT",
				path: relPath,
				message: `Unregistered model/binary artifact '${relPath}' found outside MODEL_LICENSE_MANIFEST.json (MINE-11).`,
			});
		}
	}

	const catalogAudit = auditModelCatalogs(resolvedRoot, manifest);
	violations.push(...catalogAudit.violations);

	return {
		ok: violations.length === 0,
		scannedFiles: discoveredFiles.length,
		scannedCatalogs: catalogAudit.scannedCatalogs,
		auditedCatalogModels: catalogAudit.auditedCatalogModels,
		catalogFiles: catalogAudit.catalogFiles,
		registeredModels: manifest.models.length,
		violations,
	};
}

const isDirectCli =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectCli) {
	const result = auditModelLicenses();
	if (!result.ok) {
		console.error(
			`[check:model-licenses] FAIL: ${result.violations.length} violation(s) (artifacts=${result.scannedFiles}, catalogs=${result.scannedCatalogs}, catalogModels=${result.auditedCatalogModels}, registered=${result.registeredModels}):`,
		);
		for (const v of result.violations) {
			console.error(`  - [${v.code}] ${v.path}: ${v.message}`);
		}
		printFailureManifesto("SECURITY_AND_MED_REDLINES", {
			details: `Нарушения лицензий/SHA-256 ML-моделей (MINE-11): ${result.violations.length} нарушений.`,
		});
		process.exit(1);
	}
	console.log(
		`[check:model-licenses] PASS: 0 violations (artifacts=${result.scannedFiles}, catalogs=${result.scannedCatalogs}, catalogModels=${result.auditedCatalogModels}, registered=${result.registeredModels}, policy=Apache-2.0|MIT|BSD-3-Clause).`,
	);
}
