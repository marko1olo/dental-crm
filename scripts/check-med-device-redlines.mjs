#!/usr/bin/env node
/**
 * scripts/check-med-device-redlines.mjs
 *
 * MINE-10 Machine Gate: Roszdravnadzor / SaMD (СППВР) Legal Redline Guard
 *
 * Prevents unregistered medical-device / diagnostic claims from re-entering:
 *   - apps/api/src/routes/imaging
 *   - apps/web/src/components/radiology
 *   - apps/website
 *   - apps/api/src/routes/analytics (added 2026-12-16, ROT-027)
 *   - apps/web/src/utils/demoModeModules (added 2026-12-16, ROT-027)
 * NOTE (ROT-027, 2026-12-16): phrase rules scan DEFAULT_SCAN_ROOTS below.
 * The diagnosisOrFinding identifier rule applies ONLY to presentation
 * roots (PRESENTATION_SCAN_ROOTS): boundary parsers in ai/vision, db
 * queries, shared document extractors and web imaging hooks legitimately
 * READ the legacy key from historical stored JSON / LLM output, while
 * producers and presenters must use visualRegionNote.
 *
 * Blocks prohibited phrases & legacy diagnostic identifiers:
 *   - "Клиническое заключение ИИ"
 *   - "sinusLiftRecommendation"
 *   - "требует синус-лифтинга"
 *   - "ИИ-диагностика"
 *   - "EDENTULOUS_REFERENCE_PROFILES"
 *   - "diagnosisOrFinding"
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { printFailureManifesto } from "./manifests/failure-manifestos.mjs";

export const DEFAULT_SCAN_ROOTS = [
	"apps/api/src/routes/imaging",
	"apps/web/src/components/radiology",
	"apps/website",
	"apps/api/src/routes/analytics",
	"apps/web/src/utils/demoModeModules",
	"apps/api/src/ai",
	"packages/shared/src/ai",
	"apps/api/src/db",
	"apps/api/src/documents",
	"packages/shared/src/documents",
	"apps/web/src/components/imaging",
	"apps/web/src/components/clinicalAiPersonalize",
	"apps/web/src/hooks/domains/documents",
	"apps/web/src/components/copilot",
	"apps/web/src/services/ai",
	"apps/web/src/components/portal",
	"apps/web/src/components/print",
	"apps/web/src/components/documents",
	"apps/web/src/components/prescriptions",
	"apps/web/src/components/visit",
	"apps/web/src/components/patients",
	"apps/api/src/routes/agent",
	"apps/api/src/routes/documents",
	"apps/api/src/routes/prescriptions",
	"apps/api/src/services/documents",
	"apps/api/src/services/telegram",
];

export const PRESENTATION_SCAN_ROOTS = [
	"apps/api/src/routes/imaging",
	"apps/web/src/components/radiology",
	"apps/website",
	"apps/api/src/routes/analytics",
	"apps/web/src/utils/demoModeModules",
	"apps/api/src/documents/templates/renderUtilsModules",
	"apps/web/src/components/print",
	"apps/web/src/components/documents",
	"apps/web/src/components/prescriptions",
];

export const MED_DEVICE_REDLINE_RULES = [
	{
		id: "redline-ai-clinical-conclusion",
		pattern: /Клиническое\s+заключение\s+ИИ/i,
		message: "Запрещённый СППВР-заголовок «Клиническое заключение ИИ» (MINE-10 / ч. 1 ст. 38 323-ФЗ).",
	},
	{
		id: "redline-sinus-lift-recommendation",
		pattern: /\bsinusLiftRecommendation\b/,
		message: "Запрещённый хирургический прескриптор «sinusLiftRecommendation» до получения РУ РЗН (MINE-10).",
	},
	{
		id: "redline-requires-sinus-lift",
		pattern: /требует\s+синус-лифтинга/i,
		message: "Запрещённое хирургическое предписание «требует синус-лифтинга» (MINE-10).",
	},
	{
		id: "redline-ai-diagnostics-marketing",
		pattern: /(?:ИИ[\s-]+диагностик[аиеуой]|ИИ[\s-]+диагноз(?![а-яё])|диагноз\s+от\s+ИИ)/i,
		message: "Запрещённая формулировка «ИИ-диагностика» / «диагноз от ИИ» — признак медизделия без РУ (MINE-10).",
	},
	{
		id: "redline-edentulous-fake-reference",
		pattern: /\bEDENTULOUS_REFERENCE_PROFILES\b/,
		message: "Запрещённый фиктивный эталон костной ткани EDENTULOUS_REFERENCE_PROFILES (MINE-10).",
	},
	{
		id: "redline-diagnosis-or-finding-imaging",
		pattern: /\bdiagnosisOrFinding\b/,
		message: "Запрещённое поле «diagnosisOrFinding» в рентген/радиологии — используйте «visualRegionNote» (MINE-10).",
	},
];

/**
 * Guard-Hardener V8 (8y / Detox-E / ROT-072):
 * Ratcheted advisory rules for concrete emergency/analgesic dosages and withdrawn drugs
 * inside AI prompts, patient memos, care presets, and telegram FAQ templates.
 * Does NOT break pre-commit while Detox-F cleans legacy presets; blocks growth above BEFORE ceilings.
 */
export const MED_DEVICE_RATCHET_RULES = [
	{
		id: "ratchet-concrete-drug-dosage",
		pattern:
			/(?:Адреналин\s+0[.,]\d+|(?:Липофундин|Интралипид|СМОФлипид)\s+1[.,]5\s*мл\/кг|Нимесил\s+100\s*мг|Нурофен\s+400\s*мг|Кеторол\s+30\s*мг|Ибупрофен\s+400\s*мг|Преднизолон\s+\d+(?:-\d+)?\s*мг|Дексаметазон\s+\d+\s*мг|Атропин\s+0[.,]1%|0[.,]01\s*мг\/кг|1[.,]5\s*мл\/кг\s*болюс)/i,
		message: "Конкретная экстренная/обезболивающая дозировка в AI-промпте, шаблоне или памятке (8y / Detox-F).",
	},
	{
		id: "ratchet-withdrawn-drug-or-practice",
		pattern:
			/(?:Солкосерил|Актовегин|Реланиум|Кордиамин|Кофеин-бензоат|Депулпин|Форедент|Крезодент|Висфатом)/i,
		message: "Отозванный препарат или дискредитированное средство (8y / Detox-F).",
	},
];

export const MED_DEVICE_RATCHET_CEILINGS = {
	"ratchet-concrete-drug-dosage": 0,
	"ratchet-withdrawn-drug-or-practice": 0,
};

/**
 * Guard-Hardener V9 (8y / Detox-F):
 * The 8 remaining `ratchet-concrete-drug-dosage` hits are verified to reside exclusively inside the
 * two canonical doctor-facing Form 107-1/у prescription catalogs. Exempting ONLY these two files
 * for `ratchet-concrete-drug-dosage` locks the rest of the repo (`ai/`, `emergency/`, `settings/`,
 * `visit/`, `portal/`, `telegram/`) at strict 0/0 without weakening withdrawn-drug or hard redlines.
 */
const PRESCRIPTION_CATALOG_DOSAGE_EXEMPT_RE =
	/(?:^|\/)(?:packages\/shared\/src\/documents\/prescriptions\/prescriptionBundles\.ts|apps\/web\/src\/components\/prescriptions\/prescriptionCatalogData\.ts)$/;

const WITHDRAWN_GUARD_FILE_RE =
	/(?:^|\/)packages\/shared\/src\/ai\/(?:dentalStylesAndPhonetics|clinicalCognitiveCore)\.ts$/i;
const RATCHET_SKIP_LINE_RE =
	/(?:^\s*(?:\/\/|\*|\/\*)|ч[её]рн(?:ый|ом)\s+спис|запрещ[её]н|отозван|не\s+предлагай|WITHDRAWN_DRUGS_AND_PRACTICES|PHONETIC_BRAND_MAP|DENTAL_SPEECH_CORRECTION_RULES)/i;
const PURE_STT_PHONETIC_FILE_RE =
	/(?:^|\/)(?:dentalSpeechPostProcessor\.ts|dentalVocabulary\.ts)$/i;

function isExemptFromWithdrawnRatchet(relPath, line, lines, lineIdx) {
	if (PURE_STT_PHONETIC_FILE_RE.test(relPath)) return true;
	if (RATCHET_SKIP_LINE_RE.test(line)) return true;
	if (WITHDRAWN_GUARD_FILE_RE.test(relPath)) {
		const ctxStart = Math.max(0, lineIdx - 4);
		const ctxEnd = Math.min(lines.length, lineIdx + 4);
		const ctx = lines.slice(ctxStart, ctxEnd).join(" ");
		if (/(?:запрещ|токсич|отозван|недоказательн|withdrawn_from_market|toxic_iatrogenic_forbidden|obsolete_non_ebm|блок(?:ировано|ируется))/i.test(ctx)) {
			return true;
		}
		if (relPath.endsWith("dentalStylesAndPhonetics.ts")) {
			const before = lines.slice(0, lineIdx + 1).join("\n");
			const inWithdrawnMap = before.lastIndexOf("WITHDRAWN_DRUGS_AND_PRACTICES") > before.lastIndexOf("checkWithdrawnOrToxicPractice");
			if (inWithdrawnMap) return true;
		}
	}
	return false;
}

export const REDLINE_IDENTIFIER_RULE_ID = "redline-diagnosis-or-finding-imaging";
export const REDLINE_PHRASE_RULES = MED_DEVICE_REDLINE_RULES.filter(
	(rule) => rule.id !== REDLINE_IDENTIFIER_RULE_ID,
);

const SOURCE_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".js",
	".jsx",
	".mjs",
	".cjs",
	".astro",
	".md",
	".mdx",
	".html",
	".json",
]);

const SKIP_DIRS = new Set([
	"node_modules",
	"dist",
	"build",
	".astro",
	".next",
	"__tests__",
	"coverage",
]);

function isTestFile(fileName) {
	return /\.(test|spec)\.[a-z]+$/i.test(fileName);
}

function collectSourceFiles(absDir, out = []) {
	if (!fs.existsSync(absDir)) return out;
	const stat = fs.statSync(absDir);
	if (stat.isFile()) {
		if (!isTestFile(path.basename(absDir)) && SOURCE_EXTENSIONS.has(path.extname(absDir).toLowerCase())) {
			out.push(absDir);
		}
		return out;
	}
	for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name)) continue;
			collectSourceFiles(path.join(absDir, entry.name), out);
			continue;
		}
		if (!entry.isFile() || isTestFile(entry.name)) continue;
		const ext = path.extname(entry.name).toLowerCase();
		if (SOURCE_EXTENSIONS.has(ext)) {
			out.push(path.join(absDir, entry.name));
		}
	}
	return out;
}

function collapseStringConcatPreservingLines(text) {
	// Collapse `"ИИ-" + "диагностика"` / `'Клиническое ' +\n 'заключение ИИ'` without shifting line count
	return text.replace(/["'`]\s*\+\s*["'`]/g, (match) => {
		const newlines = match.match(/\n/g);
		return newlines ? newlines.join("") : "";
	});
}

function lineNumberAtIndex(text, index) {
	let line = 1;
	for (let i = 0; i < index && i < text.length; i++) {
		if (text.charCodeAt(i) === 10) line += 1;
	}
	return line;
}

export function auditMedDeviceRedlines({
	rootDir = process.cwd(),
	scanRoots = DEFAULT_SCAN_ROOTS,
} = {}) {
	const resolvedRoot = path.resolve(rootDir);
	const files = [];
	for (const relRoot of scanRoots) {
		collectSourceFiles(path.resolve(resolvedRoot, relRoot), files);
	}

	const violations = [];
	const ratchetWarnings = [];
	for (const absFile of files) {
		const relPath = path.relative(resolvedRoot, absFile).split(path.sep).join("/");
		const text = fs.readFileSync(absFile, "utf8");
		const lines = text.split(/\r?\n/);
		const isPresentation = PRESENTATION_SCAN_ROOTS.some(
			(root) => relPath === root || relPath.startsWith(`${root}/`),
		);
		const rulesForFile = isPresentation ? MED_DEVICE_REDLINE_RULES : REDLINE_PHRASE_RULES;
		const seenRuleLines = new Set();

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i] ?? "";
			for (const rule of rulesForFile) {
				if (rule.pattern.test(line)) {
					seenRuleLines.add(`${rule.id}:${i + 1}`);
					violations.push({
						ruleId: rule.id,
						path: relPath,
						line: i + 1,
						snippet: line.trim().slice(0, 140),
						message: rule.message,
					});
				}
			}
			for (const rRule of MED_DEVICE_RATCHET_RULES) {
				if (!rRule.pattern.test(line)) continue;
				if (rRule.id === "ratchet-concrete-drug-dosage" && PRESCRIPTION_CATALOG_DOSAGE_EXEMPT_RE.test(relPath)) continue;
				if (isExemptFromWithdrawnRatchet(relPath, line, lines, i)) continue;
				ratchetWarnings.push({
					ruleId: rRule.id,
					path: relPath,
					line: i + 1,
					snippet: line.trim().slice(0, 140),
					message: rRule.message,
				});
			}
		}

		// Anti-bypass pass: catch multiline splits ("Клиническое\nзаключение ИИ") and string concatenation ("ИИ-" + "диагностика")
		const collapsed = collapseStringConcatPreservingLines(text);
		for (const rule of rulesForFile) {
			const flags = rule.pattern.flags.includes("g")
				? rule.pattern.flags
				: `${rule.pattern.flags}g`;
			const globalRe = new RegExp(rule.pattern.source, flags);
			for (const match of collapsed.matchAll(globalRe)) {
				const ln = lineNumberAtIndex(collapsed, match.index ?? 0);
				const key = `${rule.id}:${ln}`;
				if (seenRuleLines.has(key)) continue;
				seenRuleLines.add(key);
				violations.push({
					ruleId: rule.id,
					path: relPath,
					line: ln,
					snippet: (lines[ln - 1] ?? match[0]).trim().slice(0, 140),
					message: `${rule.message} [обнаружен обход переносом/конкатенацией]`,
				});
			}
		}
	}

	const ratchetCounts = Object.fromEntries(MED_DEVICE_RATCHET_RULES.map((r) => [r.id, 0]));
	for (const w of ratchetWarnings) {
		ratchetCounts[w.ruleId] = (ratchetCounts[w.ruleId] ?? 0) + 1;
	}
	const ratchetRegressions = MED_DEVICE_RATCHET_RULES.filter(
		(r) => (ratchetCounts[r.id] ?? 0) > (MED_DEVICE_RATCHET_CEILINGS[r.id] ?? 0),
	).map((r) => ({
		ruleId: r.id,
		actual: ratchetCounts[r.id] ?? 0,
		ceiling: MED_DEVICE_RATCHET_CEILINGS[r.id] ?? 0,
	}));

	return {
		ok: violations.length === 0,
		scannedFiles: files.length,
		violations,
		ratchetWarnings,
		ratchetCounts,
		ratchetRegressions,
	};
}

const isDirectCli =
	process.argv[1] &&
	path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectCli) {
	const args = process.argv.slice(2);
	const listIdx = args.indexOf("--list");
	const listRule = listIdx >= 0 ? args[listIdx + 1] : null;
	const strictRatchet = args.includes("--strict-ratchet");
	const result = auditMedDeviceRedlines();
	if (listRule) {
		const matching = [...result.violations, ...result.ratchetWarnings].filter((v) => v.ruleId === listRule);
		console.log(`[check:med-device-redlines] --list ${listRule}: ${matching.length} hit(s)`);
		for (const m of matching) {
			console.log(`  - ${m.path}:${m.line} -> ${m.snippet}`);
		}
		process.exit(0);
	}
	if (!result.ok) {
		console.error(
			`[check:med-device-redlines] FAIL: ${result.violations.length} redline violation(s) across ${result.scannedFiles} scanned files:`,
		);
		for (const v of result.violations) {
			console.error(`  - [${v.ruleId}] ${v.path}:${v.line} -> ${v.message}`);
			console.error(`      ${v.snippet}`);
		}
		printFailureManifesto("SECURITY_AND_MED_REDLINES", {
			details: `Запрещённые СППВР/РЗН формулировки (MINE-10): ${result.violations.length} нарушений в imaging/radiology/website.`,
		});
		process.exit(1);
	}
	if (strictRatchet && result.ratchetWarnings.length > 0) {
		console.error(
			`[check:med-device-redlines] FAIL (--strict-ratchet): ${result.ratchetWarnings.length} dosage/withdrawn hit(s):`,
		);
		for (const w of result.ratchetWarnings.slice(0, 40)) {
			console.error(`  - [${w.ruleId}] ${w.path}:${w.line} -> ${w.snippet}`);
		}
		process.exit(1);
	}
	if (result.ratchetRegressions.length > 0) {
		console.error(
			`[check:med-device-redlines] FAIL (ratchet regression): ${result.ratchetRegressions.map((r) => `${r.ruleId}=${r.actual}>${r.ceiling}`).join(", ")}`,
		);
		for (const reg of result.ratchetRegressions) {
			for (const w of result.ratchetWarnings.filter((x) => x.ruleId === reg.ruleId).slice(0, 20)) {
				console.error(`  - [${w.ruleId}] ${w.path}:${w.line} -> ${w.snippet}`);
			}
		}
		process.exit(1);
	}
	const ratchetSummary = Object.entries(result.ratchetCounts)
		.map(([k, v]) => `${k}=${v}/${MED_DEVICE_RATCHET_CEILINGS[k] ?? 0}`)
		.join(", ");
	console.log(
		`[check:med-device-redlines] PASS: 0 redline violations across ${result.scannedFiles} files (ratchet: ${ratchetSummary}).`,
	);
}
