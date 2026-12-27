/**
 * stepOutcomeBuilder.ts — Детерминированный серверный построитель исхода шага (`stepOutcome`)
 * и безопасного намерения (`narrationRu`) для протокола прозрачности `08S §13`.
 *
 * Гарантии:
 * - 0 токенов LLM и 0 галлюцинаций: чипы, суммы, даты, диффы и источники строятся из реального ответа PG18/API.
 * - Все денежные суммы строго в копейках через SSOT `formatKopecksToRub` (0 float `/ 100`).
 * - Все даты строго в часовом поясе клиники (`resolveValidIanaTimeZone`).
 * - ПДн маскируются через `redactPreviewPii`, дев-жаргон вычищается.
 */

import {
	type AgentStepOutcome,
	formatKopecksToRub,
	resolveValidIanaTimeZone,
	sanitizeClinicalAiOutput,
} from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { getToolDescriptionRu, normalizeToolName } from "../dentalTools.js";
import { redactPreviewPii } from "./resilience/index.js";

const TOOTH_STATE_LABELS_RU: Readonly<Record<string, string>> = Object.freeze({
	healthy: "Интактный",
	intact: "Интактный",
	caries: "Кариес",
	pulpitis: "Пульпит",
	periodontitis: "Периодонтит",
	filling: "Пломба",
	crown: "Коронка",
	implant: "Имплантат",
	extracted: "Удалён",
	missing: "Отсутствует",
	root: "Корень",
	mobility: "Подвижность",
	veneer: "Винир",
	bridge: "Мостовидный протез",
	temp_filling: "Временная пломба",
});

const APPOINTMENT_STATUS_LABELS_RU: Readonly<Record<string, string>> = Object.freeze({
	planned: "Запланирован",
	scheduled: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "Пришёл",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не пришёл",
});

const PAYMENT_METHOD_LABELS_RU: Readonly<Record<string, string>> = Object.freeze({
	cash: "Наличные",
	card: "Карта",
	sbp: "СБП",
	qr: "СБП",
	deposit: "Депозит",
	transfer: "Безнал",
	dms: "ДМС",
});

const TECH_PROTOCOL_CLEANUP_RE = /\b(?:API|LLM|RAG|ReAct|BiDi|WebSocket|UUID|JSON|HTTP\s*\d{3})\b/gi;
const DATA_URI_OR_HTML_RE = /(?:data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]{16,}|<[^>]{1,120}>)/gi;
const MAX_STEP_OUTCOME_BYTES = 4_000;

export function sanitizeStepTextRu(raw: string | null | undefined, maxChars = 140): string {
	if (typeof raw !== "string") return "";
	const cleaned = sanitizeClinicalAiOutput(raw)
		.replace(DATA_URI_OR_HTML_RE, " ")
		.replace(TECH_PROTOCOL_CLEANUP_RE, "")
		.replace(/\s+/g, " ")
		.replace(/^[:;,.\-\s]+/, "")
		.trim();
	if (!cleaned) return "";
	return redactPreviewPii(cleaned, maxChars);
}

export function clampStepOutcomeToBudget(
	outcome: AgentStepOutcome,
	maxBytes = MAX_STEP_OUTCOME_BYTES,
): AgentStepOutcome {
	if (Buffer.byteLength(JSON.stringify(outcome), "utf8") <= maxBytes) {
		return outcome;
	}
	const compact: AgentStepOutcome = {
		status: outcome.status,
		whatDoneRu: outcome.whatDoneRu.slice(0, 140),
		...(outcome.chips ? { chips: outcome.chips.slice(0, 4).map((c) => c.slice(0, 48)) } : {}),
		...(outcome.diff
			? {
					diff: {
						...(outcome.diff.before ? { before: outcome.diff.before.slice(0, 80) } : {}),
						...(outcome.diff.after ? { after: outcome.diff.after.slice(0, 80) } : {}),
					},
				}
			: {}),
		...(outcome.warnings ? { warnings: outcome.warnings.slice(0, 2).map((w) => w.slice(0, 120)) } : {}),
		...(outcome.sources ? { sources: outcome.sources.slice(0, 3).map((s) => s.slice(0, 48)) } : {}),
		...(outcome.deepLink ? { deepLink: outcome.deepLink } : {}),
	};
	if (Buffer.byteLength(JSON.stringify(compact), "utf8") <= maxBytes) {
		return compact;
	}
	return {
		status: outcome.status,
		whatDoneRu: outcome.whatDoneRu.slice(0, 120),
	};
}

export function restoreStepOutcomeText(
	outcome: AgentStepOutcome,
	restoreText: (text: string) => string,
): AgentStepOutcome {
	return {
		...outcome,
		whatDoneRu: restoreText(outcome.whatDoneRu),
		...(outcome.chips ? { chips: outcome.chips.map((c) => restoreText(c)) } : {}),
		...(outcome.diff
			? {
					diff: {
						...(outcome.diff.before ? { before: restoreText(outcome.diff.before) } : {}),
						...(outcome.diff.after ? { after: restoreText(outcome.diff.after) } : {}),
					},
				}
			: {}),
		...(outcome.warnings ? { warnings: outcome.warnings.map((w) => restoreText(w)) } : {}),
		...(outcome.priceBasisRu ? { priceBasisRu: restoreText(outcome.priceBasisRu) } : {}),
	};
}

function readStr(rec: Record<string, unknown> | undefined, key: string): string | undefined {
	if (!rec) return undefined;
	const val = rec[key];
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

function readFiniteInt(rec: Record<string, unknown> | undefined, key: string): number | undefined {
	if (!rec) return undefined;
	const val = rec[key];
	if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
	if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
		const parsed = Number.parseInt(val.trim(), 10);
		return Number.isSafeInteger(parsed) ? parsed : undefined;
	}
	return undefined;
}

function readKopecksBigInt(rec: Record<string, unknown> | undefined, keys: readonly string[]): bigint | undefined {
	if (!rec) return undefined;
	for (const key of keys) {
		const val = rec[key];
		if (typeof val === "bigint") return val;
		if (typeof val === "number" && Number.isFinite(val)) return BigInt(Math.round(val));
		if (typeof val === "string" && /^-?\d+$/.test(val.trim())) return BigInt(val.trim());
	}
	return undefined;
}

function formatSlotShortRu(iso: string, tz: string): { readonly chip: string; readonly ymd?: string | undefined } {
	const trimmed = iso.trim();
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) {
		const ymdMatch = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
		return {
			chip: trimmed.slice(0, 20),
			...(ymdMatch?.[1] ? { ymd: ymdMatch[1] } : {}),
		};
	}
	const wall = getClinicWallClockParts(parsed, tz);
	const dd = String(wall.day).padStart(2, "0");
	const mm = String(wall.month).padStart(2, "0");
	const yyyy = String(wall.year).padStart(4, "0");
	const hh = String(wall.hour).padStart(2, "0");
	const min = String(wall.minute).padStart(2, "0");
	return {
		chip: `${dd}.${mm} ${hh}:${min}`,
		ymd: `${yyyy}-${mm}-${dd}`,
	};
}

function translateToothStateRu(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const lower = raw.trim().toLowerCase();
	return TOOTH_STATE_LABELS_RU[lower] ?? sanitizeStepTextRu(raw, 40);
}

function translateAppointmentStatusRu(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	const lower = raw.trim().toLowerCase();
	return APPOINTMENT_STATUS_LABELS_RU[lower] ?? sanitizeStepTextRu(raw, 40);
}

function extractTeethList(
	args: Record<string, unknown>,
	resRec: Record<string, unknown> | undefined,
): number[] {
	const collected: number[] = [];
	const pushTooth = (val: unknown): void => {
		const num = typeof val === "number" ? Math.trunc(val) : typeof val === "string" ? Number.parseInt(val.trim(), 10) : NaN;
		if (Number.isInteger(num) && ((num >= 11 && num <= 48) || (num >= 51 && num <= 85))) {
			if (!collected.includes(num)) collected.push(num);
		}
	};
	if (Array.isArray(resRec?.updatedTeeth)) {
		for (const t of resRec.updatedTeeth) pushTooth(t);
	}
	pushTooth(resRec?.toothNumber);
	pushTooth(resRec?.toothCode);
	if (collected.length === 0) {
		if (Array.isArray(args.targetTeeth)) {
			for (const t of args.targetTeeth) pushTooth(t);
		}
		pushTooth(args.toothNumber);
		pushTooth(args.toothLabel);
		pushTooth(args.toothCode);
	}
	return collected;
}

function pushUnique(target: string[], value: string | undefined, maxLen = 80, limit = 6): void {
	if (!value || target.length >= limit) return;
	const clean = sanitizeStepTextRu(value, maxLen);
	if (!clean) return;
	if (!target.includes(clean)) {
		target.push(clean);
	}
}

export function extractAndStripReasonRu(
	args: Record<string, unknown>,
	canonicalToolName?: string,
): { readonly cleanArgs: Record<string, unknown>; readonly reasonRu?: string | undefined } {
	const cleanArgs: Record<string, unknown> = { ...args };
	let rawReason = typeof cleanArgs.reason_ru === "string" ? cleanArgs.reason_ru : undefined;
	delete cleanArgs.reason_ru;

	if (canonicalToolName === "crm_call" && isPlainRecord(cleanArgs.args)) {
		const nestedCopy: Record<string, unknown> = { ...cleanArgs.args };
		if (!rawReason && typeof nestedCopy.reason_ru === "string") {
			rawReason = nestedCopy.reason_ru;
		}
		delete nestedCopy.reason_ru;
		cleanArgs.args = nestedCopy;
	}

	const sanitized = sanitizeStepTextRu(rawReason, 140);
	return {
		cleanArgs,
		...(sanitized ? { reasonRu: sanitized } : {}),
	};
}

export function buildFallbackNarrationRu(params: {
	readonly toolName: string;
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly args: Record<string, unknown>;
	readonly clinicTimezone?: string | undefined;
}): string {
	const canonical = normalizeToolName(params.toolName);
	const nestedArgs =
		canonical === "crm_call" && isPlainRecord(params.args.args)
			? params.args.args
			: params.args;
	const tz = resolveValidIanaTimeZone(params.clinicTimezone);
	const teeth = extractTeethList(nestedArgs, undefined);
	const toothPart =
		teeth.length === 1
			? `зуб ${teeth[0]}`
			: teeth.length > 1
				? `зубы ${teeth.slice(0, 4).join(", ")}`
				: undefined;
	const amountKop = readKopecksBigInt(nestedArgs, [
		"amountKopecks",
		"totalPriceKopecks",
		"priceKopecks",
		"unitPriceKopecks",
	]);
	const amountPart = amountKop !== undefined ? formatKopecksToRub(amountKop) : undefined;
	const startTime = readStr(nestedArgs, "startTime") ?? readStr(nestedArgs, "newStartTime");
	const dateKey = readStr(nestedArgs, "date");
	const timePart = startTime
		? formatSlotShortRu(startTime, tz).chip
		: dateKey
			? dateKey
			: undefined;
	const query = readStr(nestedArgs, "query") ?? readStr(nestedArgs, "codeOrName");

	const baseDesc = sanitizeStepTextRu(getToolDescriptionRu(params.toolName), 90) || "Обрабатываю запрос";
	const hints: string[] = [];
	if (toothPart) hints.push(toothPart);
	if (timePart) hints.push(timePart);
	if (amountPart) hints.push(amountPart);
	if (query && hints.length === 0) hints.push(`«${sanitizeStepTextRu(query, 32)}»`);
	if (hints.length > 0) {
		return sanitizeStepTextRu(`${baseDesc}: ${hints.join(" · ")}`, 140);
	}
	return baseDesc;
}

export interface BuildAgentStepOutcomeParams {
	readonly toolName: string;
	readonly domain?: string | undefined;
	readonly action?: string | undefined;
	readonly args: Record<string, unknown>;
	readonly result: unknown;
	readonly clinicTimezone?: string | undefined;
	readonly isConfirmationRequired?: boolean | undefined;
}

/**
 * Детерминированный Grounding Check (`08S_LLM §8.5`):
 * сверяет упомянутые в финальном ответе утверждения об успехе («записал/сохранил/обновил»),
 * номера зубов FDI, суммы в рублях/копейках и UUID/ID с реальными результатами инструментов хода.
 * Если модель нафантазировала успех при ошибке или несуществующем зубе/сумме/ID — возвращает
 * честную детерминированную поправку, никогда не скрывая сбой.
 */
export interface GroundingCheckCallRecord {
	readonly tool: string;
	readonly args: Record<string, unknown>;
	readonly result: unknown;
}

export interface GroundingCheckResult {
	readonly grounded: boolean;
	readonly issues: readonly string[];
	readonly correctionSuffixRu: string;
}

const CLAIMED_SUCCESS_VERB_RE =
	/(?:^|[^\p{L}])(?:записал[аи]?|сохранил[аи]?|обновил[аи]?|создал[аи]?|удалил[аи]?|оформил[аи]?|выставил[аи]?|перен[её]с(?:ла|ли)?|применил[аи]?|добавил[аи]?|готово\s*[:—-]|успешно\s+(?:сохран|запис|обнов|созда|выполн))/iu;
const MENTIONED_TOOTH_RE = /(?:зуб(?:а|у|е|ом|ы|ов)?\s*(?:№\s*)?|#)([1-8][1-8])(?![\p{L}\d])/giu;
const MENTIONED_RUB_RE = /(\d[\d\s\u00a0]*(?:[.,]\d{1,2})?)\s*(?:₽|руб(?:\.|лей|ля|ль)?)/gi;
const MENTIONED_UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const MENTIONED_TIME_RE = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;

function collectObservedTimeSlots(
	value: unknown,
	out: Set<string>,
	clinicTimezone: string,
	depth = 0,
): void {
	if (depth > 4 || value === null || value === undefined) return;
	if (typeof value === "string") {
		const trimmed = value.trim();
		const parsed = new Date(trimmed);
		if (trimmed.includes("T") && !Number.isNaN(parsed.getTime())) {
			const wall = getClinicWallClockParts(parsed, clinicTimezone);
			out.add(`${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`);
		}
		for (const m of value.matchAll(MENTIONED_TIME_RE)) {
			const hh = (m[1] ?? "").padStart(2, "0");
			const mm = (m[2] ?? "").padStart(2, "0");
			out.add(`${hh}:${mm}`);
		}
		return;
	}
	if (typeof value === "object") {
		if (Array.isArray(value)) {
			for (let i = 0; i < Math.min(value.length, 40); i += 1) {
				collectObservedTimeSlots(value[i], out, clinicTimezone, depth + 1);
			}
			return;
		}
		for (const [k, v] of Object.entries(value)) {
			if (/(?:time|slot|starts?At|ends?At)$/i.test(k)) {
				collectObservedTimeSlots(v, out, clinicTimezone, depth + 1);
			} else if (typeof v === "object") {
				collectObservedTimeSlots(v, out, clinicTimezone, depth + 1);
			}
		}
	}
}

function collectObservedKopecksStrings(
	value: unknown,
	out: Set<string>,
	depth = 0,
): void {
	if (depth > 4 || value === null || value === undefined) return;
	if (typeof value === "object") {
		if (Array.isArray(value)) {
			for (let i = 0; i < Math.min(value.length, 40); i += 1) {
				collectObservedKopecksStrings(value[i], out, depth + 1);
			}
			return;
		}
		for (const [k, v] of Object.entries(value)) {
			if (/kopecks$/i.test(k)) {
				if (typeof v === "bigint") {
					out.add(v.toString());
				} else if (typeof v === "number" && Number.isFinite(v)) {
					out.add(String(Math.round(v)));
				} else if (typeof v === "string" && /^-?\d+$/.test(v.trim())) {
					out.add(v.trim());
				}
			} else {
				collectObservedKopecksStrings(v, out, depth + 1);
			}
		}
	}
}

function collectObservedTeeth(
	value: unknown,
	out: Set<number>,
	depth = 0,
): void {
	if (depth > 4 || value === null || value === undefined) return;
	if (typeof value === "object") {
		if (Array.isArray(value)) {
			for (let i = 0; i < Math.min(value.length, 40); i += 1) {
				collectObservedTeeth(value[i], out, depth + 1);
			}
			return;
		}
		for (const [k, v] of Object.entries(value)) {
			if (k === "updatedTeeth" || k === "targetTeeth") {
				if (Array.isArray(v)) {
					for (const item of v) {
						const n = typeof item === "number" ? Math.trunc(item) : typeof item === "string" ? Number.parseInt(item, 10) : NaN;
						if (Number.isInteger(n) && ((n >= 11 && n <= 48) || (n >= 51 && n <= 85))) {
							out.add(n);
						}
					}
				}
			} else if (k === "toothNumber" || k === "toothCode" || k === "diagnosisTooth") {
				const n = typeof v === "number" ? Math.trunc(v) : typeof v === "string" ? Number.parseInt(v.trim(), 10) : NaN;
				if (Number.isInteger(n) && ((n >= 11 && n <= 48) || (n >= 51 && n <= 85))) {
					out.add(n);
				}
			} else {
				collectObservedTeeth(v, out, depth + 1);
			}
		}
	}
}

function parseMentionedRubToKopecks(rawNumber: string): bigint | null {
	const cleaned = rawNumber.replace(/[\s\u00a0]/g, "").replace(",", ".");
	if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
	const [rubPart = "0", kopPart = ""] = cleaned.split(".");
	const paddedKop = kopPart.padEnd(2, "0");
	if (!/^\d+$/.test(rubPart) || !/^\d{2}$/.test(paddedKop)) return null;
	return BigInt(rubPart) * 100n + BigInt(paddedKop);
}

export function verifyAnswerGrounding(
	answerText: string,
	recordedToolCalls: readonly GroundingCheckCallRecord[],
	clinicTimezone?: string | undefined,
): GroundingCheckResult {
	const trimmed = answerText.trim();
	if (!trimmed || recordedToolCalls.length === 0) {
		return { grounded: true, issues: [], correctionSuffixRu: "" };
	}
	const tz = resolveValidIanaTimeZone(clinicTimezone);

	const observedTeeth = new Set<number>();
	const observedKopecks = new Set<string>();
	const observedUuids = new Set<string>();
	const observedTimes = new Set<string>();
	const failedTools: string[] = [];
	const pendingTools: string[] = [];
	let succeededMutations = 0;

	for (const call of recordedToolCalls) {
		const resRec = isPlainRecord(call.result) ? call.result : undefined;
		const isPending =
			resRec?.status === "confirmation_required" ||
			resRec?.confirmationRequired === true ||
			resRec?.requiresConfirmation === true;
		const isFailed =
			!isPending &&
			(resRec?.success === false ||
				resRec?.ok === false ||
				resRec?.status === "failed" ||
				(typeof resRec?.error === "string" && resRec.error.trim().length > 0));

		const desc = sanitizeStepTextRu(getToolDescriptionRu(call.tool), 80) || call.tool;
		if (isPending) {
			pendingTools.push(desc);
		} else if (isFailed) {
			failedTools.push(desc);
		} else {
			succeededMutations += 1;
		}

		collectObservedTeeth(call.args, observedTeeth);
		collectObservedTeeth(call.result, observedTeeth);
		collectObservedKopecksStrings(call.args, observedKopecks);
		collectObservedKopecksStrings(call.result, observedKopecks);
		collectObservedTimeSlots(call.args, observedTimes, tz);
		collectObservedTimeSlots(call.result, observedTimes, tz);

		const serializedAll = `${JSON.stringify(call.args) ?? ""}\n${JSON.stringify(call.result) ?? ""}`;
		for (const m of serializedAll.matchAll(MENTIONED_UUID_RE)) {
			observedUuids.add(m[0].toLowerCase());
		}
	}

	const issues: string[] = [];

	// 1. Model claims success while ALL tools failed or awaited confirmation
	const claimsSuccess = CLAIMED_SUCCESS_VERB_RE.test(trimmed);
	if (claimsSuccess && failedTools.length > 0 && succeededMutations === 0) {
		issues.push(`Действие не выполнено (ошибка: ${failedTools.slice(0, 3).join(", ")}).`);
	} else if (claimsSuccess && pendingTools.length > 0 && succeededMutations === 0) {
		issues.push(`Действие ещё НЕ записано — ждёт подтверждения (${pendingTools.slice(0, 3).join(", ")}).`);
	} else if (claimsSuccess && failedTools.length > 0) {
		issues.push(`Часть шагов завершилась ошибкой: ${failedTools.slice(0, 3).join(", ")}.`);
	}

	// 2. Hallucinated FDI tooth numbers (only when tool results contained explicit teeth OR claim wrote teeth)
	const missingTeeth: number[] = [];
	for (const m of trimmed.matchAll(MENTIONED_TOOTH_RE)) {
		const num = Number.parseInt(m[1] ?? "", 10);
		if (!Number.isInteger(num)) continue;
		const isValidFdi = (num >= 11 && num <= 48 && num % 10 >= 1 && num % 10 <= 8) || (num >= 51 && num <= 85 && num % 10 >= 1 && num % 10 <= 5);
		if (!isValidFdi) continue;
		if (observedTeeth.size > 0 && !observedTeeth.has(num) && !missingTeeth.includes(num)) {
			missingTeeth.push(num);
		}
	}
	if (missingTeeth.length > 0) {
		issues.push(`В ответах инструментов не подтверждены зубы: ${missingTeeth.slice(0, 6).join(", ")}.`);
	}

	// 3. Hallucinated monetary amounts (checked strictly against exact *Kopecks from tool calls/results)
	if (observedKopecks.size > 0) {
		const missingAmounts: string[] = [];
		for (const m of trimmed.matchAll(MENTIONED_RUB_RE)) {
			const kop = parseMentionedRubToKopecks(m[1] ?? "");
			if (kop === null || kop === 0n) continue;
			if (!observedKopecks.has(kop.toString())) {
				const formatted = formatKopecksToRub(kop);
				if (!missingAmounts.includes(formatted)) missingAmounts.push(formatted);
			}
		}
		if (missingAmounts.length > 0) {
			issues.push(`В ответах инструментов не подтверждены суммы: ${missingAmounts.slice(0, 4).join(", ")}.`);
		}
	}

	// 4. Hallucinated UUIDs
	const missingUuids: string[] = [];
	for (const m of trimmed.matchAll(MENTIONED_UUID_RE)) {
		const id = m[0].toLowerCase();
		if (!observedUuids.has(id) && !missingUuids.includes(id)) {
			missingUuids.push(id);
		}
	}
	if (missingUuids.length > 0) {
		issues.push(`Упомянутый идентификатор не найден в результатах этого хода (${missingUuids.length}).`);
	}

	// 5. Hallucinated appointment time slots (when tool calls carried explicit times)
	if (observedTimes.size > 0) {
		const missingTimes: string[] = [];
		for (const m of trimmed.matchAll(MENTIONED_TIME_RE)) {
			const slot = `${(m[1] ?? "").padStart(2, "0")}:${(m[2] ?? "").padStart(2, "0")}`;
			if (!observedTimes.has(slot) && !missingTimes.includes(slot)) {
				missingTimes.push(slot);
			}
		}
		if (missingTimes.length > 0) {
			issues.push(`В ответах инструментов не подтверждено время: ${missingTimes.slice(0, 4).join(", ")}.`);
		}
	}

	if (issues.length === 0) {
		return { grounded: true, issues: [], correctionSuffixRu: "" };
	}

	const correctionSuffixRu = `Проверка фактов: ${issues.join(" ")} Проверьте данные перед продолжением.`;
	return {
		grounded: false,
		issues,
		correctionSuffixRu,
	};
}

export function buildAgentStepOutcome(params: BuildAgentStepOutcomeParams): AgentStepOutcome {
	const canonical = normalizeToolName(params.toolName);
	const tz = resolveValidIanaTimeZone(params.clinicTimezone);
	const resRec = isPlainRecord(params.result) ? params.result : undefined;
	const nestedArgs =
		canonical === "crm_call" && isPlainRecord(params.args.args)
			? params.args.args
			: params.args;
	const domain = (params.domain ?? readStr(params.args, "domain") ?? "").toLowerCase();
	const action = (params.action ?? readStr(params.args, "action") ?? "").toLowerCase();

	const isAwaitingConfirm = Boolean(
		params.isConfirmationRequired ||
			resRec?.status === "confirmation_required" ||
			resRec?.confirmationRequired === true ||
			resRec?.requiresConfirmation === true,
	);
	const isError = Boolean(
		!isAwaitingConfirm &&
			(resRec?.success === false ||
				resRec?.ok === false ||
				resRec?.status === "failed" ||
				(typeof resRec?.error === "string" && resRec.error.trim().length > 0)),
	);
	const status: AgentStepOutcome["status"] = isAwaitingConfirm
		? "awaiting_confirm"
		: isError
			? "error"
			: "done";

	const chips: string[] = [];
	const warnings: string[] = [];
	const sources: string[] = [];
	let diff: AgentStepOutcome["diff"] | undefined;
	let priceBasisRu: string | undefined;
	let deepLink: AgentStepOutcome["deepLink"] | undefined;

	const teeth = extractTeethList(nestedArgs, resRec);
	if (teeth.length === 1) {
		pushUnique(chips, `Зуб ${teeth[0]}`);
	} else if (teeth.length > 1) {
		pushUnique(chips, `Зубы ${teeth.slice(0, 4).join(", ")}${teeth.length > 4 ? " и др." : ""}`);
	}

	// Monetary amounts strictly from *Kopecks (BIGINT via formatKopecksToRub, zero float / 100)
	const totalKopecks = readKopecksBigInt(resRec, [
		"totalKopecks",
		"totalPriceKopecks",
		"amountKopecks",
		"totalInvoicedKopecks",
		"balanceDueKopecks",
		"netAmountKopecks",
		"priceKopecks",
	]) ?? readKopecksBigInt(nestedArgs, ["amountKopecks", "priceKopecks", "unitPriceKopecks"]);
	if (totalKopecks !== undefined) {
		pushUnique(chips, formatKopecksToRub(totalKopecks));
	}

	const discountKopecks =
		readKopecksBigInt(resRec, ["discountKopecks"]) ??
		readKopecksBigInt(nestedArgs, ["discountKopecks"]);

	// Date / time slot formatting strictly in clinicTimezone
	const rawIsoTime =
		readStr(resRec, "startTime") ??
		readStr(resRec, "newStartTime") ??
		readStr(nestedArgs, "newStartTime") ??
		readStr(nestedArgs, "startTime");
	let slotYmd = readStr(resRec, "date") ?? readStr(nestedArgs, "date");
	if (rawIsoTime) {
		const formattedSlot = formatSlotShortRu(rawIsoTime, tz);
		pushUnique(chips, formattedSlot.chip);
		if (!slotYmd && formattedSlot.ymd) {
			slotYmd = formattedSlot.ymd;
		}
	} else if (slotYmd) {
		pushUnique(chips, slotYmd);
	}

	const durationMinutes =
		readFiniteInt(resRec, "durationMinutes") ?? readFiniteInt(nestedArgs, "durationMinutes");
	if (durationMinutes !== undefined && durationMinutes > 0 && durationMinutes <= 480) {
		pushUnique(chips, `${durationMinutes} мин`);
	}

	// Domain-specific diff, sources, priceBasis, and deepLink
	if (canonical === "update_tooth_status" || canonical === "apply_visit_bundle" || domain === "odontogram") {
		pushUnique(sources, "Медкарта приёма");
		pushUnique(sources, "Зубная формула");
		const prevState = translateToothStateRu(readStr(resRec, "previousState"));
		const nextState = translateToothStateRu(
			readStr(resRec, "newState") ?? readStr(nestedArgs, "state"),
		);
		if (nextState) {
			pushUnique(chips, nextState);
		}
		if (prevState || nextState) {
			diff = {
				...(prevState ? { before: prevState } : {}),
				...(nextState ? { after: nextState } : {}),
			};
		}
		if (Array.isArray(nestedArgs.surfaces) && nestedArgs.surfaces.length > 0) {
			const surf = nestedArgs.surfaces.filter((s): s is string => typeof s === "string").join("");
			if (surf) pushUnique(chips, `Поверхности ${surf}`);
		}
		deepLink = teeth[0]
			? { label: `К зубу ${teeth[0]}`, target: `odontogram:${teeth[0]}` }
			: { label: "Открыть формулу", target: "odontogram" };
	} else if (
		canonical === "create_appointment" ||
		canonical === "update_appointment_status_or_reschedule" ||
		canonical === "get_available_slots" ||
		canonical === "get_schedule_overview" ||
		domain === "schedule"
	) {
		pushUnique(sources, "Расписание клиники");
		if (Array.isArray(resRec?.slots)) {
			pushUnique(chips, `Окон: ${resRec.slots.length}`);
		} else if (Array.isArray(resRec?.appointments)) {
			pushUnique(chips, `Записей: ${resRec.appointments.length}`);
		}
		const prevSlot = readStr(resRec, "previousStartTime");
		const nextSlot = readStr(resRec, "newStartTime") ?? readStr(resRec, "startTime");
		const prevApptStatus = translateAppointmentStatusRu(readStr(resRec, "previousStatus"));
		const nextApptStatus = translateAppointmentStatusRu(
			readStr(resRec, "newStatus") ?? readStr(resRec, "status") ?? readStr(nestedArgs, "status"),
		);
		if (prevSlot && nextSlot && prevSlot !== nextSlot) {
			diff = {
				before: formatSlotShortRu(prevSlot, tz).chip,
				after: formatSlotShortRu(nextSlot, tz).chip,
			};
		} else if (prevApptStatus && nextApptStatus && prevApptStatus !== nextApptStatus) {
			diff = { before: prevApptStatus, after: nextApptStatus };
		}
		deepLink = slotYmd
			? { label: "К расписанию", target: `schedule:${slotYmd}` }
			: { label: "К расписанию", target: "schedule" };
	} else if (
		canonical === "create_invoice_draft" ||
		canonical === "get_patient_billing_and_debts" ||
		canonical === "manage_billing_and_cashbox" ||
		canonical === "search_clinic_services_and_prices" ||
		domain === "billing" ||
		domain === "cashbox"
	) {
		pushUnique(sources, "Счета и касса");
		if (canonical === "search_clinic_services_and_prices" || canonical === "create_invoice_draft") {
			pushUnique(sources, "Прейскурант клиники");
		}
		const itemsCount = Array.isArray(resRec?.items)
			? resRec.items.length
			: Array.isArray(nestedArgs.items)
				? nestedArgs.items.length
				: Array.isArray(resRec?.services)
					? resRec.services.length
					: undefined;
		if (itemsCount !== undefined && itemsCount > 0) {
			pushUnique(chips, `Позиций: ${itemsCount}`);
		}
		const methodRaw = readStr(resRec, "paymentMethod") ?? readStr(nestedArgs, "paymentMethod") ?? readStr(nestedArgs, "method");
		if (methodRaw) {
			pushUnique(chips, PAYMENT_METHOD_LABELS_RU[methodRaw.toLowerCase()] ?? methodRaw);
		}
		if (canonical === "create_invoice_draft" || action === "create_invoice_draft" || action === "apply_discount") {
			const basisParts: string[] = ["Расчёт по прейскуранту клиники"];
			if (itemsCount !== undefined && itemsCount > 0) basisParts.push(`позиций: ${itemsCount}`);
			if (discountKopecks !== undefined && discountKopecks > 0n) {
				basisParts.push(`скидка ${formatKopecksToRub(discountKopecks)}`);
			}
			priceBasisRu = basisParts.join(" · ");
		}
		deepLink =
			domain === "cashbox" || action.includes("shift") || action.includes("payment")
				? { label: "Открыть кассу", target: "cashbox" }
				: canonical === "create_invoice_draft" || action === "create_invoice_draft"
					? { label: "Открыть счёт", target: "billing" }
					: { label: "Открыть счета", target: "billing" };
	} else if (canonical === "manage_treatment_plans" || domain === "plans") {
		pushUnique(sources, "План лечения");
		pushUnique(sources, "Прейскурант клиники");
		if (Array.isArray(resRec?.plans)) pushUnique(chips, `Планов: ${resRec.plans.length}`);
		if (Array.isArray(resRec?.items)) pushUnique(chips, `Позиций: ${resRec.items.length}`);
		if (totalKopecks !== undefined) {
			priceBasisRu = "Смета рассчитана по актуальному прейскуранту клиники";
		}
		deepLink = { label: "К плану лечения", target: "plans" };
	} else if (
		canonical === "get_patient_emr_and_odontogram" ||
		canonical === "record_treatment" ||
		canonical === "generate_clinical_protocol_entry" ||
		domain === "emk" ||
		domain === "specialties"
	) {
		pushUnique(sources, "Медкарта приёма");
		const mkb = readStr(nestedArgs, "diagnosisMkb") ?? readStr(resRec, "diagnosisMkb");
		if (mkb) pushUnique(chips, `МКБ-10 ${mkb}`);
		deepLink = teeth[0]
			? { label: `К зубу ${teeth[0]}`, target: `odontogram:${teeth[0]}` }
			: { label: "К карте приёма", target: "emr" };
	} else if (canonical === "patient_search" || domain === "patients") {
		pushUnique(sources, "База пациентов");
		if (Array.isArray(resRec?.patients)) pushUnique(chips, `Найдено: ${resRec.patients.length}`);
		deepLink = { label: "К пациентам", target: "patients" };
	} else if (domain === "imaging" || (canonical === "manage_communications" && action.includes("imaging"))) {
		pushUnique(sources, "Снимки и КЛКТ");
		if (Array.isArray(resRec?.studies)) pushUnique(chips, `Снимков: ${resRec.studies.length}`);
		deepLink = { label: "Открыть снимки", target: "imaging" };
	} else if (canonical === "print_document" || domain === "documents") {
		pushUnique(sources, "Документы пациента");
		deepLink = { label: "К документам", target: "documents" };
	} else if (domain === "lab") {
		pushUnique(sources, "Зуботехническая лаборатория");
		deepLink = { label: "К лаборатории", target: "lab" };
	} else if (domain === "inventory" || domain === "sanpin") {
		pushUnique(sources, domain === "sanpin" ? "Журнал автоклавирования" : "Склад клиники");
		deepLink = { label: domain === "sanpin" ? "К стерилизации" : "К складу", target: "inventory" };
	} else if (domain === "settings_ops" || canonical.includes("settings")) {
		pushUnique(sources, "Настройки клиники");
		deepLink = { label: "К настройкам", target: "settings" };
	}

	// Build clear Russian whatDoneRu & warnings
	let whatDoneRu = "";
	if (status === "awaiting_confirm") {
		const isTaintLocked = resRec?.taintLocked === true || readStr(resRec, "code") === "TAINT_LOCKED";
		const desc = sanitizeStepTextRu(getToolDescriptionRu(params.toolName), 100);
		whatDoneRu = desc ? `Ждёт подтверждения: ${desc.toLowerCase()}` : "Действие ждёт подтверждения врача";
		pushUnique(
			warnings,
			isTaintLocked
				? "В диалоге были внешние данные — проверьте параметры перед подтверждением"
				: "Изменение выполнится только после вашего подтверждения",
			200,
		);
	} else if (status === "error") {
		const errCode = (readStr(resRec, "code") ?? readStr(resRec, "errorCode") ?? "").toUpperCase();
		if (errCode === "FORBIDDEN_ROLE" || errCode === "FORBIDDEN" || errCode === "403") {
			whatDoneRu = "Не хватает прав роли для этой операции";
			pushUnique(warnings, "Операция доступна администратору или руководителю клиники", 200);
		} else if (errCode === "CONFLICT" || errCode === "409") {
			whatDoneRu = "Выбранное время или запись уже изменились";
			pushUnique(warnings, "Выберите другое свободное окно и повторите шаг", 200);
		} else if (errCode === "DESKTOP_DENIED") {
			whatDoneRu = "Операция доступна только в настольном приложении на компьютере";
		} else {
			const rawErr =
				readStr(resRec, "message") ??
				readStr(resRec, "error") ??
				"Не удалось выполнить шаг";
			whatDoneRu = sanitizeStepTextRu(rawErr, 180) || "Не удалось выполнить шаг";
		}
		const stuckWarning = readStr(resRec, "stuckDetectionWarning");
		if (stuckWarning) {
			pushUnique(warnings, "Повторные попытки остановлены — уточните параметры шага", 200);
		}
	} else {
		const explicitMsg = readStr(resRec, "summaryRu") ?? readStr(resRec, "message");
		const sanitizedMsg = sanitizeStepTextRu(explicitMsg, 180);
		whatDoneRu = sanitizedMsg || sanitizeStepTextRu(getToolDescriptionRu(params.toolName), 140) || "Шаг выполнен";
	}

	return clampStepOutcomeToBudget({
		status,
		whatDoneRu,
		...(chips.length > 0 ? { chips } : {}),
		...(diff ? { diff } : {}),
		...(warnings.length > 0 ? { warnings } : {}),
		...(sources.length > 0 ? { sources } : {}),
		...(priceBasisRu ? { priceBasisRu } : {}),
		...(deepLink ? { deepLink } : {}),
	});
}
