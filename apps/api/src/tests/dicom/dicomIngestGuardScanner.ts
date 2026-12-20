/**
 * apps/api/src/tests/dicom/dicomIngestGuardScanner.ts
 *
 * Архитектурный сканер-храповик для W71 / H-72 (MANDATE §4):
 * проверяет, что в `apps/api/src/services/dicom/` никто не вернул
 * опасные дефолты `autoCreateDraftIfNotFound: true`, `?? true`
 * или `autoBindPolicy !== "unassigned*"`.
 * Вынесен из тестового файла по образцу `routingRatchetScanner.ts`.
 */

import fs from "node:fs/promises";
import path from "node:path";

const FORBIDDEN_DICOM_DEFAULTS: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
	{
		label: "autoCreateDraftIfNotFound = true / : true",
		regex: /\bautoCreateDraftIfNotFound\s*[:=]\s*true\b/,
	},
	{
		label: "autoCreateDraftIfNotFound ?? true",
		regex: /\bautoCreateDraftIfNotFound\s*\?\?\s*true\b/,
	},
	{
		label: 'autoBindPolicy !== "unassigned*"',
		regex: /\bautoBindPolicy\s*!==\s*["']unassigned/,
	},
];

export interface DicomGuardScanResult {
	readonly scannedFiles: number;
	readonly violations: readonly string[];
}

async function collectDicomServiceTsFiles(dir: string, out: string[]): Promise<void> {
	const entries = await fs.readdir(dir, { withFileTypes: true });
	for (const entry of entries) {
		if (entry.name === "__tests__") continue;
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			await collectDicomServiceTsFiles(fullPath, out);
		} else if (
			entry.isFile() &&
			entry.name.endsWith(".ts") &&
			!entry.name.endsWith(".test.ts") &&
			!entry.name.endsWith(".spec.ts")
		) {
			out.push(fullPath);
		}
	}
}

export async function scanDicomServicesForAutoDraftDefaults(
	dicomServicesRoot: string,
): Promise<DicomGuardScanResult> {
	const collectedFiles: string[] = [];
	await collectDicomServiceTsFiles(dicomServicesRoot, collectedFiles);

	const violations: string[] = [];
	for (const filePath of collectedFiles) {
		const content = await fs.readFile(filePath, "utf8");
		const lines = content.split(/\r?\n/);
		for (let idx = 0; idx < lines.length; idx += 1) {
			const line = lines[idx] ?? "";
			const trimmed = line.trim();
			if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
			for (const rule of FORBIDDEN_DICOM_DEFAULTS) {
				if (rule.regex.test(line)) {
					const rel = path.relative(dicomServicesRoot, filePath).replace(/\\/g, "/");
					violations.push(`${rel}:${idx + 1} [${rule.label}] -> ${trimmed}`);
				}
			}
		}
	}

	return {
		scannedFiles: collectedFiles.length,
		violations,
	};
}
