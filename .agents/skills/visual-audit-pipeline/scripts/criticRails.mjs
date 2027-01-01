#!/usr/bin/env node
/**
 * .agents/skills/visual-audit-pipeline/scripts/criticRails.mjs
 *
 * Строгие рельсы для независимых критиков (профили `ui_4state` и `cbct_arch_opg`).
 * Включает:
 *  - Zod-контракт манифеста и отчёта (`criticReportSchema`, `criticManifestSchema`)
 *  - `prepare`: сбор `critic_manifest.json` и `critic_prompt.md` без утечки ключей при --blind
 *  - `validate`: 100% покрытие слотов, проверка осей, флаг DISAGREEMENT при ложном ACCEPT,
 *                сводка `critic_summary.md` (от худшего REJECT к лучшему ACCEPT) и журнал `critic_ledger.jsonl`
 *  - `diff`: сравнение ДО/ПОСЛЕ (`Δ score`, новые и закрытые REJECT, выход с кодом 1 при регрессии)
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const MIN_PNG_BYTES = 20480;

export const UI_AXIS_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
export const CBCT_AXIS_IDS = [
	"arch_curve",
	"midline",
	"continuity",
	"root_inclusion",
	"contrast_window",
	"artifacts_ghosting",
	"clinical_readability",
];

const UI_AXIS_LABELS = {
	1: "Вертикальный бюджет шапок",
	2: "Пространство, клиппинг и перекрытия",
	3: "Чистота данных и форматы",
	4: "Согласованность состояний и 0px шума",
	5: "Иерархия действий (1 главная кнопка)",
	6: "Светлая/тёмная тема и контраст",
	7: "Сенсорная эргономика (44x44px на мобильных)",
	8: "Клинический русский язык без капслока",
	9: "Визуальная сдержанность и типографика",
};

const CBCT_AXIS_LABELS = {
	arch_curve: "Кривизна зубной дуги",
	midline: "Симметрия средней линии",
	continuity: "Непрерывность зубного ряда",
	root_inclusion: "Охват корней и верхушек",
	contrast_window: "Окно яркости и контраста",
	artifacts_ghosting: "Тени и артефакты металла",
	clinical_readability: "Диагностическая читаемость",
};

const verdictEnum = z.enum(["ACCEPT", "WARN", "REJECT"]);
const severityEnum = z.enum(["P0", "P1", "P2", "P3"]);
const profileEnum = z.enum(["ui_4state", "cbct_arch_opg"]);

const coordinatesSchema = z.union([
	z.string().trim().min(2),
	z.object({
		x: z.number().finite(),
		y: z.number().finite(),
		w: z.number().finite().positive(),
		h: z.number().finite().positive(),
	}).strict(),
]);

const uiDefectSchema = z.object({
	axis: z.number().int().min(1).max(9),
	severity: severityEnum,
	scopeType: z.enum(["FOUNDATION", "DOMAIN_LOCAL"]),
	zone: z.string().trim().min(2),
	coordinates: coordinatesSchema,
	observation: z.string().trim().min(10),
	designerProposal: z.string().trim().min(10),
	elementSelector: z.string().trim().optional(),
	elementText: z.string().nullable().optional(),
	fileHint: z.string().trim().optional(),
	domEvidence: z.string().trim().optional(),
}).strict();

const cbctDefectSchema = z.object({
	axis: z.enum(CBCT_AXIS_IDS),
	severity: severityEnum,
	zone: z.string().trim().min(2),
	coordinates: coordinatesSchema,
	observation: z.string().trim().min(10),
	designerProposal: z.string().trim().min(10),
}).strict();

const uiAxisSchema = z.object({
	axis: z.number().int().min(1).max(9),
	status: z.enum(["CLEAN", "DEFECT"]),
	evidence: z.string().trim().min(5),
}).strict();

const cbctAxisSchema = z.object({
	axis: z.enum(CBCT_AXIS_IDS),
	status: z.enum(["CLEAN", "DEFECT"]),
	evidence: z.string().trim().min(5),
}).strict();

const uiSlotReportSchema = z.object({
	slotId: z.string().trim().min(1),
	score: z.number().min(1).max(10),
	verdict: verdictEnum,
	mainDefect: z.string().trim().min(3),
	axes: z.array(uiAxisSchema).length(9),
	defects: z.array(uiDefectSchema),
}).strict();

const cbctSlotReportSchema = z.object({
	slotId: z.string().trim().min(1),
	score: z.number().min(1).max(10),
	verdict: verdictEnum,
	mainDefect: z.string().trim().min(3),
	criticalPhysicsFail: z.boolean(),
	axes: z.array(cbctAxisSchema).length(CBCT_AXIS_IDS.length),
	defects: z.array(cbctDefectSchema),
}).strict();

export const criticManifestItemSchema = z.object({
	slotId: z.string().trim().min(1),
	file: z.string().trim().min(1),
	path: z.string().trim().min(1),
	sha256: z.string().regex(/^[0-9a-f]{64}$/),
	bytes: z.number().int().nonnegative(),
	expectedChecks: z.array(z.string()).min(1),
	telemetryFacts: z.object({
		isSplashOrBlank: z.boolean().optional(),
		expectedSelectorMissing: z.boolean().optional(),
		xOverflowPx: z.number().nonnegative().optional(),
		http5xxCount: z.number().int().nonnegative().optional(),
		pageErrorsCount: z.number().int().nonnegative().optional(),
		consoleCrashCount: z.number().int().nonnegative().optional(),
		xrayBlockersCount: z.number().int().nonnegative().optional(),
		xrayBlockerCodes: z.array(z.string()).optional(),
		navLastItemClipped: z.boolean().optional(),
		criticalPhysicsFail: z.boolean().optional(),
		pngBytes: z.number().int().nonnegative().optional(),
	}).strict().optional(),
}).strict();

export const criticManifestSchema = z.object({
	version: z.literal(1),
	profile: profileEnum,
	runId: z.string().trim().min(1),
	blind: z.boolean(),
	commit: z.string().trim().min(1),
	createdAt: z.string().trim().min(1),
	items: z.array(criticManifestItemSchema).min(1),
}).strict();

export const uiCriticReportSchema = z.object({
	version: z.literal(1),
	profile: z.literal("ui_4state"),
	runId: z.string().trim().min(1),
	criticId: z.string().trim().min(1),
	slots: z.array(uiSlotReportSchema).min(1),
}).strict();

export const cbctCriticReportSchema = z.object({
	version: z.literal(1),
	profile: z.literal("cbct_arch_opg"),
	runId: z.string().trim().min(1),
	criticId: z.string().trim().min(1),
	slots: z.array(cbctSlotReportSchema).min(1),
}).strict();

export const criticReportSchema = z.discriminatedUnion("profile", [
	uiCriticReportSchema,
	cbctCriticReportSchema,
]);

function sha256File(filePath) {
	return crypto.createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function sha256Text(text) {
	return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function writeAtomic(filePath, content) {
	mkdirSync(path.dirname(filePath), { recursive: true });
	const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
	writeFileSync(tmp, content, "utf8");
	renameSync(tmp, filePath);
}

function detectGitCommit() {
	try {
		return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim() || "unknown";
	} catch (err) {
		process.stderr.write(`[criticRails] git rev-parse warning: ${err instanceof Error ? err.message : String(err)}\n`);
		return "unknown";
	}
}

export function extractJsonPayload(rawText) {
	const trimmed = String(rawText || "").trim();
	if (!trimmed) throw new Error("Пустой отчёт критика.");
	const fenced = trimmed.match(/```json\s*([\s\S]*?)```/i);
	const jsonCandidate = fenced ? fenced[1].trim() : trimmed;
	return JSON.parse(jsonCandidate);
}

function extractHttp5xxCount(frame) {
	if (!frame) return 0;
	if (typeof frame.http5xxCount === "number") return frame.http5xxCount;
	if (!Array.isArray(frame.http4xx5xx)) return 0;
	return frame.http4xx5xx.filter((entry) => /^5\d{2}\b/.test(String(entry).trim())).length;
}

const CONSOLE_CRASH_RE = /ReferenceError|TypeError|SyntaxError|ClinicalErrorBoundary|Rendering crash|Cannot update a component/i;

function extractConsoleCrashCount(frame) {
	if (!frame) return 0;
	if (typeof frame.consoleCrashCount === "number") return frame.consoleCrashCount;
	if (!Array.isArray(frame.consoleErrors)) return 0;
	return frame.consoleErrors.filter((entry) => CONSOLE_CRASH_RE.test(String(entry))).length;
}

function loadTelemetryByFile(telemetryPath) {
	if (!telemetryPath || !existsSync(telemetryPath)) return new Map();
	const parsed = JSON.parse(readFileSync(telemetryPath, "utf8"));
	const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.frames) ? parsed.frames : [];
	const map = new Map();
	for (const entry of list) {
		if (entry?.file) map.set(entry.file, entry);
		if (entry?.slotId) map.set(entry.slotId, entry);
	}
	return map;
}

function buildCriticPrompt({ manifest, reportPath }) {
	const isUi = manifest.profile === "ui_4state";
	const axisLabels = isUi ? UI_AXIS_LABELS : CBCT_AXIS_LABELS;
	const axisLines = Object.entries(axisLabels).map(([id, label]) => `- \`${id}\`: ${label}`);
	const slotList = manifest.items.map((it) => `- \`${it.slotId}\` -> \`${it.path}\` (${(it.bytes / 1024).toFixed(1)} KB, sha256=${it.sha256.slice(0, 12)})`);

	const schemaHint = isUi
		? `{ "version": 1, "profile": "ui_4state", "runId": "${manifest.runId}", "criticId": "flash-critic-1", "slots": [{ "slotId": "slot_01", "score": 7.5, "verdict": "WARN", "mainDefect": "Короткое описание главного дефекта", "axes": [{ "axis": 1, "status": "CLEAN", "evidence": "Конкретный факт по кадру" }], "defects": [{ "axis": 1, "severity": "P1", "scopeType": "DOMAIN_LOCAL", "zone": "header", "coordinates": "0,0,1440,180", "observation": "Что именно сломано", "designerProposal": "Как исправить" }] }] }`
		: `{ "version": 1, "profile": "cbct_arch_opg", "runId": "${manifest.runId}", "criticId": "flash-critic-1", "slots": [{ "slotId": "slot_01", "score": 7.0, "verdict": "WARN", "mainDefect": "Главный дефект геометрии или контраста", "criticalPhysicsFail": false, "axes": [{ "axis": "arch_curve", "status": "CLEAN", "evidence": "Факт по дуге" }], "defects": [{ "axis": "arch_curve", "severity": "P1", "zone": "anterior", "coordinates": "300,120,240,180", "observation": "Что не так со снимком", "designerProposal": "Что поправить в алгоритме" }] }] }`;

	return [
		`# Задание для независимого критика (${manifest.profile})`,
		"",
		`Прогон: \`${manifest.runId}\` | Коммит: \`${manifest.commit}\` | Слепой режим: \`${manifest.blind ? "да" : "нет"}\``,
		`Сохрани строгий JSON-отчёт напрямую в файл \`${reportPath}\`. Длинный текстовый ответ в чат не заменяет файл: так ни один слот не обрежется.`,
		"",
		"## Обязательные правила",
		"- Перед осмотром прочитай `CRITIQUE_RUBRIC.md` и для профиля `ui_4state` — `dente-editorial-copy/SKILL.md`, `references/ui_microcopy_playbook.md` и `references/editing_dictionary_and_qa.md`.",
		"- Смотри как арт-директор Linear/Apple, а не как робот с чеклистом: куда падает взгляд за первые 2 секунды? Где человек в перчатке промахнётся или запутается? Где дубли, забор из вложенных рамок, пустые дыры, обрезка `...`, дев-жаргон или ощущение таблицы из 2009 года?",
		"- Открой каждый PNG из списка ниже через `read_file` и оцени каждый слот отдельно.",
		"- Не пропускай ни один `slotId`: отсутствие хотя бы одного слота вернёт ошибку проверки.",
		"- Оцени каждую ось явно: `CLEAN` или `DEFECT` и краткий факт (`evidence`).",
		"- Для профиля `ui_4state` обязательно выставь в ответе `Текст / dente-editorial-copy: X/10` и отрази текстовые правки (было -> как лучше) в дефектах оси `8`.",
		"- Для каждого дефекта укажи `severity` (`P0..P3`), `zone`, `coordinates`, `observation` и `designerProposal`.",
		"- Не ставь `ACCEPT`, если есть сбой загрузки, пустой холст, экран ошибки `ClinicalErrorBoundary`, горизонтальный скролл, ошибка сервера или дефект физики снимка.",
		"- В итоговый чат верни только путь к `critic_report.json` и таблицу оценок в 3–5 строк.",
		"",
		"## Оси проверки",
		...axisLines,
		"",
		`## Слоты к проверке (${manifest.items.length})`,
		...slotList,
		"",
		"## Пример схемы `critic_report.json`",
		"```json",
		schemaHint,
		"```",
		"",
	].join("\n");
}

export function prepareCriticRun({
	runDir,
	profile = "ui_4state",
	blind = false,
	outDir = null,
	commit = null,
	runId = null,
}) {
	profileEnum.parse(profile);
	const resolvedRunDir = path.resolve(runDir);
	if (!existsSync(resolvedRunDir)) {
		throw new Error(`Каталог прогона не найден: ${resolvedRunDir}`);
	}
	const resolvedOutDir = outDir ? path.resolve(outDir) : resolvedRunDir;
	mkdirSync(resolvedOutDir, { recursive: true });

	const blindKeyExists = existsSync(path.join(resolvedRunDir, "blind_key.json"));
	const isBlind = Boolean(blind || blindKeyExists);
	const pngFiles = readdirSync(resolvedRunDir)
		.filter((name) => name.toLowerCase().endsWith(".png"))
		.sort((a, b) => a.localeCompare(b));
	if (pngFiles.length === 0) {
		throw new Error(`В каталоге ${resolvedRunDir} нет PNG-файлов.`);
	}

	const telemetryMap = loadTelemetryByFile(path.join(resolvedRunDir, "telemetry.json"));
	const expectedChecks = profile === "ui_4state"
		? UI_AXIS_IDS.map((id) => `axis_${id}`)
		: [...CBCT_AXIS_IDS];
	const padWidth = Math.max(2, String(pngFiles.length).length);
	const needsBlindStaging = isBlind && pngFiles.some((f) => !/^slot_\d+\.png$/i.test(f));
	const blindSlotsDir = needsBlindStaging ? path.join(resolvedOutDir, "blind_slots") : null;
	if (blindSlotsDir) mkdirSync(blindSlotsDir, { recursive: true });
	const generatedBlindKey = {};

	const items = pngFiles.map((fileName, idx) => {
		const absPath = path.join(resolvedRunDir, fileName);
		const stats = statSync(absPath);
		const stem = fileName.replace(/\.png$/i, "");
		const slotId = isBlind && /^slot_\d+$/i.test(stem)
			? stem.toLowerCase()
			: isBlind
				? `slot_${String(idx + 1).padStart(padWidth, "0")}`
				: stem;
		const exposedFile = isBlind ? `${slotId}.png` : fileName;
		let exposedPath = absPath;
		if (blindSlotsDir) {
			exposedPath = path.join(blindSlotsDir, exposedFile);
			copyFileSync(absPath, exposedPath);
			generatedBlindKey[slotId] = { originalFile: fileName, file: exposedFile };
		}
		const tel = telemetryMap.get(fileName) || telemetryMap.get(stem) || null;
		const xrayBlockerCodes = Array.isArray(tel?.xrayBlockers)
			? tel.xrayBlockers.map((b) => String(b?.code || "XRAY_BLOCKER"))
			: [];
		const navLastItemClipped = Array.isArray(tel?.xrayWarnings)
			? tel.xrayWarnings.some((w) => String(w?.code || "") === "NAV_LAST_ITEM_CLIPPED")
			: false;
		const telemetryFacts = tel
			? {
				isSplashOrBlank: Boolean(tel.isSplashOrBlank),
				expectedSelectorMissing: Boolean(tel.expectedSelectorMissing),
				xOverflowPx: Number(tel.xOverflowPx ?? 0),
				http5xxCount: extractHttp5xxCount(tel),
				pageErrorsCount: Array.isArray(tel.pageErrors) ? tel.pageErrors.length : Number(tel.pageErrorsCount ?? 0),
				consoleCrashCount: extractConsoleCrashCount(tel),
				xrayBlockersCount: xrayBlockerCodes.length,
				xrayBlockerCodes,
				navLastItemClipped,
				...(typeof tel.criticalPhysicsFail === "boolean" ? { criticalPhysicsFail: tel.criticalPhysicsFail } : {}),
				pngBytes: Number(tel.pngBytes ?? stats.size),
			}
			: { pngBytes: stats.size };
		return {
			slotId,
			file: exposedFile,
			path: exposedPath.replaceAll("\\", "/"),
			sha256: sha256File(absPath),
			bytes: stats.size,
			expectedChecks,
			telemetryFacts,
		};
	});

	if (blindSlotsDir) {
		writeAtomic(path.join(resolvedOutDir, "blind_key.json"), JSON.stringify(generatedBlindKey, null, 2));
	}

	const manifest = criticManifestSchema.parse({
		version: 1,
		profile,
		runId: runId || path.basename(resolvedRunDir),
		blind: isBlind,
		commit: commit || detectGitCommit(),
		createdAt: new Date().toISOString(),
		items,
	});

	const manifestPath = path.join(resolvedOutDir, "critic_manifest.json");
	const reportPath = path.join(resolvedOutDir, "critic_report.json");
	const promptPath = path.join(resolvedOutDir, "critic_prompt.md");
	const promptText = buildCriticPrompt({ manifest, reportPath: reportPath.replaceAll("\\", "/") });
	writeAtomic(manifestPath, JSON.stringify(manifest, null, 2));
	writeAtomic(promptPath, promptText);
	return { manifest, manifestPath, promptPath, reportPath, promptText };
}

export function validateCriticReport({ manifest, report, telemetryBySlot = new Map(), minBytes = MIN_PNG_BYTES }) {
	const parsedManifest = criticManifestSchema.parse(manifest);
	const errors = [];
	const disagreements = [];

	const parsedRes = criticReportSchema.safeParse(report);
	if (!parsedRes.success) {
		for (const issue of parsedRes.error.issues) {
			errors.push(`SCHEMA ${issue.path.join(".") || "root"}: ${issue.message}`);
		}
		return { ok: false, errors, disagreements, parsedReport: null };
	}
	const parsedReport = parsedRes.data;
	if (parsedReport.profile !== parsedManifest.profile) {
		errors.push(`PROFILE_MISMATCH: manifest=${parsedManifest.profile}, report=${parsedReport.profile}`);
	}

	const manifestMap = new Map(parsedManifest.items.map((it) => [it.slotId, it]));
	const reportMap = new Map();
	for (const slot of parsedReport.slots) {
		if (reportMap.has(slot.slotId)) {
			errors.push(`DUPLICATE_SLOT: ${slot.slotId}`);
		}
		reportMap.set(slot.slotId, slot);
	}

	for (const expectedId of manifestMap.keys()) {
		if (!reportMap.has(expectedId)) {
			errors.push(`MISSING_SLOT: ${expectedId}`);
		}
	}
	for (const actualId of reportMap.keys()) {
		if (!manifestMap.has(actualId)) {
			errors.push(`UNKNOWN_SLOT: ${actualId}`);
		}
	}

	const requiredAxes = parsedManifest.profile === "ui_4state" ? UI_AXIS_IDS : CBCT_AXIS_IDS;
	for (const slot of parsedReport.slots) {
		const presentAxes = new Set(slot.axes.map((a) => a.axis));
		for (const reqAxis of requiredAxes) {
			if (!presentAxes.has(reqAxis)) {
				errors.push(`MISSING_AXIS: ${slot.slotId} axis=${reqAxis}`);
			}
		}

		const mItem = manifestMap.get(slot.slotId);
		const tel = telemetryBySlot.get(slot.slotId) || mItem?.telemetryFacts || {};
		const pngBytes = tel.pngBytes ?? mItem?.bytes ?? 0;
		const isSplashOrBlank = Boolean(tel.isSplashOrBlank);
		const expectedSelectorMissing = Boolean(tel.expectedSelectorMissing);
		const xOverflowPx = Number(tel.xOverflowPx ?? 0);
		const http5xxCount = typeof tel.http5xxCount === "number" ? tel.http5xxCount : extractHttp5xxCount(tel);
		const pageErrorsCount = typeof tel.pageErrorsCount === "number"
			? tel.pageErrorsCount
			: Array.isArray(tel.pageErrors) ? tel.pageErrors.length : 0;
		const consoleCrashCount = typeof tel.consoleCrashCount === "number"
			? tel.consoleCrashCount
			: extractConsoleCrashCount(tel);
		const xrayBlockersCount = typeof tel.xrayBlockersCount === "number"
			? tel.xrayBlockersCount
			: Array.isArray(tel.xrayBlockers) ? tel.xrayBlockers.length : 0;
		const xrayBlockerCodes = Array.isArray(tel.xrayBlockerCodes)
			? tel.xrayBlockerCodes
			: Array.isArray(tel.xrayBlockers) ? tel.xrayBlockers.map((b) => String(b?.code || "XRAY_BLOCKER")) : [];
		const navLastItemClipped = Boolean(
			tel.navLastItemClipped ||
			(Array.isArray(tel.xrayWarnings) && tel.xrayWarnings.some((w) => String(w?.code || "") === "NAV_LAST_ITEM_CLIPPED")),
		);
		const critPhysics = parsedReport.profile === "cbct_arch_opg"
			? Boolean(slot.criticalPhysicsFail || tel.criticalPhysicsFail)
			: false;

		if (slot.verdict === "ACCEPT") {
			if (isSplashOrBlank) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при isSplashOrBlank=true`);
			}
			if (expectedSelectorMissing) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при expectedSelectorMissing=true`);
			}
			if (xOverflowPx > 0) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при xOverflowPx=${xOverflowPx}px`);
			}
			if (http5xxCount > 0) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при http5xx=${http5xxCount}`);
			}
			if (pageErrorsCount > 0) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при pageErrors=${pageErrorsCount}`);
			}
			if (consoleCrashCount > 0) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при consoleCrash=${consoleCrashCount}`);
			}
			if (xrayBlockersCount > 0) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при xrayBlockers=${xrayBlockersCount} (${xrayBlockerCodes.slice(0, 4).join(", ")})`);
			}
			if (navLastItemClipped) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при navLastItemClipped=true`);
			}
			if (pngBytes < minBytes) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при pngBytes=${pngBytes} < ${minBytes}`);
			}
			if (critPhysics) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при criticalPhysicsFail=true`);
			}
			if (slot.defects.some((d) => d.severity === "P0" || d.severity === "P1")) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при наличии P0/P1 дефектов`);
			}
			if (slot.score < 7) {
				disagreements.push(`DISAGREEMENT ${slot.slotId}: ACCEPT при score=${slot.score} < 7`);
			}
		}
	}

	return {
		ok: errors.length === 0 && disagreements.length === 0,
		errors,
		disagreements,
		parsedReport,
	};
}

function verdictRank(verdict) {
	if (verdict === "REJECT") return 0;
	if (verdict === "WARN") return 1;
	return 2;
}

export function buildCriticSummaryMarkdown({ manifest, report, validation }) {
	const sorted = [...report.slots].sort((a, b) =>
		verdictRank(a.verdict) - verdictRank(b.verdict) || a.score - b.score || a.slotId.localeCompare(b.slotId),
	);
	const counts = { ACCEPT: 0, WARN: 0, REJECT: 0 };
	for (const s of sorted) counts[s.verdict]++;

	const lines = [
		`# Сводка проверки критика — \`${manifest.runId}\``,
		"",
		`Профиль: \`${manifest.profile}\` | Коммит: \`${manifest.commit}\` | Критик: \`${report.criticId}\``,
		`Слоты: ${sorted.length}/${manifest.items.length} | REJECT: ${counts.REJECT} | WARN: ${counts.WARN} | ACCEPT: ${counts.ACCEPT} | Расхождений: ${validation.disagreements.length}`,
		"",
		"| Слот | Оценка | Вердикт | Главный дефект | Дефектов |",
		"| --- | ---: | --- | --- | ---: |",
		...sorted.map((s) => `| \`${s.slotId}\` | ${s.score.toFixed(1)} | ${s.verdict} | ${s.mainDefect.replaceAll("|", "/")} | ${s.defects.length} |`),
		"",
	];
	if (validation.disagreements.length > 0) {
		lines.push("## Расхождения с телеметрией", ...validation.disagreements.map((d) => `- ${d}`), "");
	}
	if (validation.errors.length > 0) {
		lines.push("## Ошибки проверки", ...validation.errors.map((e) => `- ${e}`), "");
	}
	return lines.join("\n");
}

export function runCriticValidate({
	manifestPath,
	reportPath,
	ledgerPath = null,
	summaryPath = null,
	telemetryPath = null,
}) {
	const rawManifest = readFileSync(path.resolve(manifestPath), "utf8");
	const rawReport = readFileSync(path.resolve(reportPath), "utf8");
	const manifest = JSON.parse(rawManifest);
	const report = extractJsonPayload(rawReport);
	const telemetryBySlot = loadTelemetryByFile(telemetryPath ? path.resolve(telemetryPath) : null);
	const validation = validateCriticReport({ manifest, report, telemetryBySlot });

	const outDir = path.dirname(path.resolve(reportPath));
	const finalSummaryPath = summaryPath ? path.resolve(summaryPath) : path.join(outDir, "critic_summary.md");
	const finalLedgerPath = ledgerPath ? path.resolve(ledgerPath) : path.join(outDir, "critic_ledger.jsonl");

	let summaryMd = "";
	let ledgerEntry = null;
	if (validation.parsedReport) {
		summaryMd = buildCriticSummaryMarkdown({ manifest, report: validation.parsedReport, validation });
		writeAtomic(finalSummaryPath, summaryMd);
		ledgerEntry = {
			recordedAt: new Date().toISOString(),
			runId: manifest.runId,
			profile: manifest.profile,
			commit: manifest.commit,
			criticId: validation.parsedReport.criticId,
			manifestSha256: sha256Text(rawManifest),
			reportSha256: sha256Text(rawReport),
			ok: validation.ok,
			disagreements: validation.disagreements,
			slots: validation.parsedReport.slots.map((s) => ({
				slotId: s.slotId,
				score: s.score,
				verdict: s.verdict,
				mainDefect: s.mainDefect,
				defectCount: s.defects.length,
			})),
		};
		mkdirSync(path.dirname(finalLedgerPath), { recursive: true });
		appendFileSync(finalLedgerPath, `${JSON.stringify(ledgerEntry)}\n`, "utf8");
	}
	return { ...validation, summaryPath: finalSummaryPath, ledgerPath: finalLedgerPath, summaryMd, ledgerEntry };
}

function resolveLogicalKey(slotId, keyMap) {
	const mapped = keyMap?.[slotId];
	if (mapped?.originalBaseName) return mapped.originalBaseName;
	if (mapped?.component && mapped?.stateId) return `${mapped.component}::${mapped.stateId}`;
	return slotId;
}

export function diffCriticReports({ beforeReport, afterReport, beforeKey = null, afterKey = null, outPath = null }) {
	const bParsed = criticReportSchema.parse(beforeReport);
	const aParsed = criticReportSchema.parse(afterReport);
	const beforeMap = new Map(bParsed.slots.map((s) => [resolveLogicalKey(s.slotId, beforeKey), s]));
	const afterMap = new Map(aParsed.slots.map((s) => [resolveLogicalKey(s.slotId, afterKey), s]));
	const allKeys = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort((a, b) => a.localeCompare(b));

	const rows = [];
	let regressions = 0;
	let newRejects = 0;
	let resolvedRejects = 0;
	let improvements = 0;

	for (const key of allKeys) {
		const b = beforeMap.get(key);
		const a = afterMap.get(key);
		if (!b || !a) {
			rows.push({
				key,
				beforeScore: b?.score ?? null,
				afterScore: a?.score ?? null,
				beforeVerdict: b?.verdict ?? "MISSING",
				afterVerdict: a?.verdict ?? "MISSING",
				delta: null,
				status: !b ? "ADDED" : "REMOVED",
			});
			continue;
		}
		const delta = Number((a.score - b.score).toFixed(2));
		const verdictWorsened = verdictRank(a.verdict) < verdictRank(b.verdict);
		let status = "UNCHANGED";
		if (b.verdict !== "REJECT" && a.verdict === "REJECT") {
			status = "NEW_REJECT";
			newRejects++;
			regressions++;
		} else if (delta <= -0.5 || verdictWorsened) {
			status = "REGRESSED";
			regressions++;
		} else if (b.verdict === "REJECT" && a.verdict !== "REJECT") {
			status = "RESOLVED_REJECT";
			resolvedRejects++;
			improvements++;
		} else if (delta >= 0.5 || verdictRank(a.verdict) > verdictRank(b.verdict)) {
			status = "IMPROVED";
			improvements++;
		}
		rows.push({
			key,
			beforeScore: b.score,
			afterScore: a.score,
			beforeVerdict: b.verdict,
			afterVerdict: a.verdict,
			delta,
			status,
		});
	}

	const markdown = [
		`# Сравнение отчётов критика: \`${bParsed.runId}\` → \`${aParsed.runId}\``,
		"",
		`Улучшений: ${improvements} | Регрессий: ${regressions} | Закрытых REJECT: ${resolvedRejects} | Новых REJECT: ${newRejects}`,
		"",
		"| Слот | До | После | Δ | Статус |",
		"| --- | --- | --- | ---: | --- |",
		...rows.map((r) => {
			const bStr = r.beforeScore === null ? r.beforeVerdict : `${r.beforeScore.toFixed(1)} (${r.beforeVerdict})`;
			const aStr = r.afterScore === null ? r.afterVerdict : `${r.afterScore.toFixed(1)} (${r.afterVerdict})`;
			const dStr = r.delta === null ? "—" : r.delta > 0 ? `+${r.delta.toFixed(1)}` : r.delta.toFixed(1);
			return `| \`${r.key}\` | ${bStr} | ${aStr} | ${dStr} | ${r.status} |`;
		}),
		"",
	].join("\n");

	if (outPath) writeAtomic(path.resolve(outPath), markdown);
	return { ok: regressions === 0 && newRejects === 0, regressions, newRejects, resolvedRejects, improvements, rows, markdown };
}

function getFlagValue(argv, flag) {
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === flag && argv[i + 1]) return argv[i + 1];
		if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
	}
	return null;
}

function main() {
	const [subcommand, ...rest] = process.argv.slice(2);
	if (!subcommand || subcommand === "--help" || subcommand === "-h") {
		console.log("Использование: criticRails.mjs <prepare|validate|diff> [флаги]");
		return;
	}
	if (subcommand === "prepare") {
		if (rest.includes("--help") || rest.includes("-h")) {
			console.log("criticRails.mjs prepare --run-dir <dir> [--profile ui_4state|cbct_arch_opg] [--blind] [--out-dir <dir>] [--commit <sha>] [--run-id <id>]");
			return;
		}
		const runDir = getFlagValue(rest, "--run-dir");
		if (!runDir) throw new Error("Укажите --run-dir <dir>.");
		const profile = getFlagValue(rest, "--profile") || "ui_4state";
		const outDir = getFlagValue(rest, "--out-dir");
		const commit = getFlagValue(rest, "--commit");
		const runId = getFlagValue(rest, "--run-id");
		const blind = rest.includes("--blind");
		const res = prepareCriticRun({ runDir, profile, blind, outDir, commit, runId });
		console.log(`Подготовлено: ${res.manifest.items.length} слот(ов) | profile=${res.manifest.profile} | blind=${res.manifest.blind}`);
		console.log(`  manifest: ${res.manifestPath}`);
		console.log(`  prompt:   ${res.promptPath}`);
		return;
	}
	if (subcommand === "validate") {
		const manifestPath = getFlagValue(rest, "--manifest");
		const reportPath = getFlagValue(rest, "--report");
		if (!manifestPath || !reportPath) throw new Error("Укажите --manifest <file> и --report <file>.");
		const res = runCriticValidate({
			manifestPath,
			reportPath,
			ledgerPath: getFlagValue(rest, "--ledger"),
			summaryPath: getFlagValue(rest, "--summary"),
			telemetryPath: getFlagValue(rest, "--telemetry"),
		});
		console.log(`Сводка: ${res.summaryPath} | Журнал: ${res.ledgerPath}`);
		if (!res.ok) {
			for (const e of res.errors) console.error(`ERROR: ${e}`);
			for (const d of res.disagreements) console.error(`FLAG: ${d}`);
			process.exit(1);
		}
		console.log("Проверка критика пройдена без расхождений.");
		return;
	}
	if (subcommand === "diff") {
		const beforePath = getFlagValue(rest, "--before");
		const afterPath = getFlagValue(rest, "--after");
		if (!beforePath || !afterPath) throw new Error("Укажите --before <file> и --after <file>.");
		const beforeKeyPath = getFlagValue(rest, "--before-key");
		const afterKeyPath = getFlagValue(rest, "--after-key");
		const res = diffCriticReports({
			beforeReport: extractJsonPayload(readFileSync(path.resolve(beforePath), "utf8")),
			afterReport: extractJsonPayload(readFileSync(path.resolve(afterPath), "utf8")),
			beforeKey: beforeKeyPath ? JSON.parse(readFileSync(path.resolve(beforeKeyPath), "utf8")) : null,
			afterKey: afterKeyPath ? JSON.parse(readFileSync(path.resolve(afterKeyPath), "utf8")) : null,
			outPath: getFlagValue(rest, "--out"),
		});
		console.log(res.markdown);
		if (!res.ok) process.exit(1);
		return;
	}
	console.error("Использование: criticRails.mjs <prepare|validate|diff> [флаги]");
	process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
	try {
		main();
	} catch (err) {
		console.error(`[criticRails] Ошибка: ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
}
