/**
 * @file apps/api/src/ai/router/mutationIntentGuard.ts
 * @description Slot #3 Google Decisions API sanity check before hallucination-prone CRM mutations
 * (`08S §6.1`, ROT-071). Extracted from `decisionsWorkflows.ts` for clean module sizing (< 500L).
 *
 * Security & Mandate invariants:
 * - Does NOT replace server RBAC (`PERMISSIONS`) and NEVER diagnoses (`MINE-10`).
 * - Read-only tools and non-target metadata-only `crm_call` writes return immediately with ZERO network calls.
 * - Strictly fail-open: under `rf_only`/`disabled`/`DENTE_AI_DECISIONS_PREGATE="off"`, NaN, or timeout -> `mismatchDetected: false`.
 */

import { formatKopecksToRub } from "@dental/shared";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { isTaintLockedToolAction } from "../c1c4/untrustedDataGuard.js";
import { findCrmActionSpec, type CrmDomainId } from "../harness/discovery/domainCatalog.js";
import {
	googleDecisionsClient,
	isDecisionsPreGateEnabled,
	parseFiniteUnitScore,
	type GoogleDecisionCallOptions,
	type GoogleDecisionQuestionsMap,
	type GoogleDecisionResultMode,
	type GoogleDecisionsClient,
} from "./googleDecisionsClient.js";
import { maskKeysInText } from "./keyPoolManager.js";

export const MUTATION_INTENT_MISMATCH_THRESHOLD = 0.88;
export const MUTATION_INTENT_DEFAULT_TIMEOUT_MS = 1_500;

export const MUTATION_INTENT_MISMATCH_KINDS = [
	"none",
	"tooth_mismatch",
	"patient_mismatch",
	"amount_mismatch",
	"other_mismatch",
] as const;

export type MutationIntentMismatchKind = (typeof MUTATION_INTENT_MISMATCH_KINDS)[number];

const MUTATION_SANITY_CRM_DOMAINS: ReadonlySet<CrmDomainId> = new Set<CrmDomainId>([
	"odontogram",
	"emk",
	"patients",
	"schedule",
	"plans",
	"billing",
	"cashbox",
	"documents",
	"leads",
	"specialties",
	"inventory",
	"lab",
]);

const DIRECT_MUTATION_SANITY_TOOLS: ReadonlySet<string> = new Set([
	"update_tooth_status",
	"record_treatment",
	"generate_clinical_protocol_entry",
	"generate_clinical_protocol",
	"create_appointment",
	"update_appointment_status_or_reschedule",
	"create_invoice_draft",
]);

const MULTIPLEXER_MUTATION_SANITY_TOOLS: ReadonlySet<string> = new Set([
	"manage_patient",
	"manage_treatment_plans",
	"manage_billing_and_cashbox",
	"manage_documents_and_consents",
	"manage_inventory_and_lab",
	"manage_clinical_specialties",
	"manage_staff_and_analytics",
	"manage_communications",
	"manage_clinic_settings_and_catalog",
]);

const TOOTH_TARGET_KEYS = ["toothNumber", "tooth", "toothId", "toothCode", "targetTeeth"] as const;
const PATIENT_TARGET_KEYS = [
	"patientId",
	"patientName",
	"fullName",
	"name",
	"sourcePatientId",
	"targetPatientId",
] as const;
const MONEY_TARGET_KEYS = [
	"amountKopecks",
	"totalPriceKopecks",
	"priceKopecks",
	"unitPriceKopecks",
	"discountKopecks",
	"totalKopecks",
] as const;
const TIME_TARGET_KEYS = [
	"startsAt",
	"startTime",
	"newStartTime",
	"date",
	"endsAt",
	"durationMinutes",
] as const;

const VALID_MISMATCH_KIND_SET: ReadonlySet<string> = new Set<string>(MUTATION_INTENT_MISMATCH_KINDS);

const MISMATCH_REASON_RU: Readonly<Record<MutationIntentMismatchKind, string>> = Object.freeze({
	none: "Параметры действия совпадают с запросом.",
	tooth_mismatch:
		"Проверьте номер зуба: в параметрах действия указан другой зуб, чем в вашем запросе.",
	patient_mismatch:
		"Проверьте пациента: выбранная карточка может не совпадать с вашим запросом.",
	amount_mismatch:
		"Проверьте сумму или скидку: значение в параметрах действия отличается от вашего запроса.",
	other_mismatch:
		"Проверьте параметры действия: они могут не совпадать с вашим последним запросом.",
});

function hasNonEmptyValue(value: unknown): boolean {
	if (typeof value === "string") return value.trim().length > 0;
	if (typeof value === "number") return Number.isFinite(value);
	if (typeof value === "bigint") return true;
	if (Array.isArray(value)) return value.length > 0;
	return false;
}

function hasHighRiskTargetArg(nested: Readonly<Record<string, unknown>>): boolean {
	for (const key of TOOTH_TARGET_KEYS) {
		if (hasNonEmptyValue(nested[key])) return true;
	}
	for (const key of PATIENT_TARGET_KEYS) {
		if (hasNonEmptyValue(nested[key])) return true;
	}
	for (const key of MONEY_TARGET_KEYS) {
		if (key in nested && hasNonEmptyValue(nested[key])) return true;
	}
	if (typeof nested.discountPercent === "number" && Number.isFinite(nested.discountPercent)) {
		return true;
	}
	for (const key of TIME_TARGET_KEYS) {
		if (hasNonEmptyValue(nested[key])) return true;
	}
	return false;
}

/**
 * Returns true ONLY for mutating tools vulnerable to silent hallucination of tooth,
 * patient, monetary amount, or scheduling slot (`08S §6.1` slot #3).
 * Read-only tools, empty multiplexer actions, and non-`hard_lock` `crm_call` writes
 * carrying no tooth/patient/money/time target arguments always return `false`.
 */
export function isSanityCheckCandidateTool(
	canonicalToolName: string,
	args: Readonly<Record<string, unknown>>,
): boolean {
	if (canonicalToolName === "crm_call") {
		const domain = typeof args.domain === "string" ? args.domain.trim() : "";
		const action = typeof args.action === "string" ? args.action.trim() : "";
		if (!domain || !action) return false;
		const spec = findCrmActionSpec(domain, action);
		if (!spec || spec.riskLevel === "read") return false;
		if (spec.riskLevel === "hard_lock") return true;
		if (!MUTATION_SANITY_CRM_DOMAINS.has(spec.domain)) return false;
		const nested = isPlainRecord(args.args) ? args.args : args;
		return hasHighRiskTargetArg(nested);
	}
	if (DIRECT_MUTATION_SANITY_TOOLS.has(canonicalToolName)) {
		return true;
	}
	if (MULTIPLEXER_MUTATION_SANITY_TOOLS.has(canonicalToolName)) {
		const rawAction = typeof args.action === "string" ? args.action.trim() : "";
		if (!rawAction) return false;
		return isTaintLockedToolAction(canonicalToolName, args);
	}
	return false;
}

function stringifyMoneyArgFromKopecks(raw: unknown): string | null {
	if (typeof raw === "bigint") return formatKopecksToRub(raw);
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return formatKopecksToRub(BigInt(Math.round(raw)));
	}
	if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) {
		return formatKopecksToRub(BigInt(raw.trim()));
	}
	return null;
}

function summarizeMutationTargetArgs(
	toolName: string,
	args: Readonly<Record<string, unknown>>,
): string {
	const nested = toolName === "crm_call" && isPlainRecord(args.args) ? args.args : args;
	const parts: string[] = [];

	if (toolName === "crm_call") {
		const d = typeof args.domain === "string" ? args.domain.trim() : "";
		const a = typeof args.action === "string" ? args.action.trim() : "";
		if (d || a) parts.push(`crm_action=${d}.${a}`);
	} else if (typeof args.action === "string" && args.action.trim()) {
		parts.push(`action=${args.action.trim()}`);
	}

	for (const key of TOOTH_TARGET_KEYS) {
		const val = nested[key];
		if (typeof val === "number" || typeof val === "string") {
			parts.push(`${key}=${String(val).slice(0, 32)}`);
		} else if (Array.isArray(val) && val.length > 0) {
			parts.push(`${key}=[${val.slice(0, 12).map(String).join(",")}]`);
		}
	}

	for (const key of PATIENT_TARGET_KEYS) {
		const val = nested[key];
		if (typeof val === "string" && val.trim()) {
			parts.push(`${key}=${val.trim().slice(0, 80)}`);
		}
	}

	for (const key of MONEY_TARGET_KEYS) {
		if (key in nested) {
			const formatted = stringifyMoneyArgFromKopecks(nested[key]);
			if (formatted) parts.push(`${key}=${formatted}`);
		}
	}
	if (typeof nested.discountPercent === "number" && Number.isFinite(nested.discountPercent)) {
		parts.push(`discountPercent=${nested.discountPercent}%`);
	}

	for (const key of TIME_TARGET_KEYS) {
		const val = nested[key];
		if ((typeof val === "string" && val.trim()) || (typeof val === "number" && Number.isFinite(val))) {
			parts.push(`${key}=${String(val).slice(0, 48)}`);
		}
	}

	for (const key of ["state", "newState", "status", "diagnosisMkb", "diagnosis"] as const) {
		const val = nested[key];
		if (typeof val === "string" && val.trim()) {
			parts.push(`${key}=${val.trim().slice(0, 64)}`);
		}
	}
	if (Array.isArray(nested.surfaces) && nested.surfaces.length > 0) {
		parts.push(`surfaces=[${nested.surfaces.slice(0, 8).map(String).join(",")}]`);
	}
	if (Array.isArray(nested.items) && nested.items.length > 0) {
		parts.push(`itemsCount=${nested.items.length}`);
	}

	return parts.join("; ").slice(0, 1_200);
}

const MUTATION_INTENT_QUESTIONS: GoogleDecisionQuestionsMap = {
	has_clear_mismatch: {
		type: "noul",
		instructions:
			"Check ONLY whether the structured tool call arguments clearly contradict the staff member's latest utterance (and previous utterance / active screen context) regarding FDI tooth number, patient ID/name, monetary amount/discount, or date/time. NEVER judge medical diagnosis or clinical appropriateness. Understand natural Russian chairside speech: colloquial tooth names map to FDI (e.g. 'шестёрка слева снизу' means FDI 36, 'восьмёрка справа сверху' means FDI 18, 'двойка сверху слева' means FDI 22, 'пятёрка снизу справа' means FDI 45 or deciduous 85); colloquial times map to 24h local time in clinicTimezone (e.g. 'полпятого' means 16:30, 'без четверти три' means 14:45); pronouns like 'туда же'/'этот зуб'/'ей' refer to activeTooth, activePatientName, or previousUserUtterance.",
		criteria: {
			true_description:
				"Unmistakable factual contradiction after accounting for Russian colloquial tooth/time phrasing and active screen context (for example doctor said 'зуб 36' or 'шестёрка слева снизу' but argument says tooth 16; doctor said '5000 рублей' but argument says 50000 RUB; different patient explicitly named).",
			false_description:
				"Arguments match the utterance directly or via Russian colloquial tooth/time equivalents (e.g. 'шестёрка слева снизу' -> 36, 'полпятого' -> 16:30), properly reuse activeTooth/activePatientId/previousUserUtterance ('туда же'), or leave no clear contradiction.",
		},
	},
	mismatch_kind: {
		type: "choice",
		instructions:
			"If has_clear_mismatch is true, identify the single main factual mismatch type. Otherwise choose 'none'.",
		criteria: {
			none: "No clear contradiction between utterance and tool arguments.",
			tooth_mismatch: "Different tooth number (FDI) in utterance vs tool arguments.",
			patient_mismatch: "Different patient name or ID in utterance vs tool arguments.",
			amount_mismatch: "Different monetary amount or discount percent in utterance vs tool arguments.",
			other_mismatch: "Other clear factual mismatch (such as wrong date/time or contradictory action).",
		},
	},
};

export interface VerifyToolMutationIntentInput {
	readonly toolName: string;
	readonly args: Readonly<Record<string, unknown>>;
	readonly lastUserUtterance: string;
	readonly previousUserUtterance?: string | null | undefined;
	readonly activeTooth?: number | null | undefined;
	readonly activePatientId?: string | null | undefined;
	readonly activePatientName?: string | null | undefined;
	readonly activeView?: string | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export interface VerifyToolMutationIntentOptions extends GoogleDecisionCallOptions {
	readonly client?: GoogleDecisionsClient | undefined;
	readonly mismatchThreshold?: number | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
}

export interface VerifyToolMutationIntentResult {
	readonly ok: boolean;
	readonly mode: GoogleDecisionResultMode;
	readonly fallbackToDeterministic: boolean;
	readonly mismatchDetected: boolean;
	readonly mismatchProbability: number;
	readonly mismatchKind: MutationIntentMismatchKind;
	readonly reasonRu?: string | undefined;
	readonly modelUsed?: string | undefined;
	readonly error?: string | undefined;
}

function sanitizeErrorText(raw: string | undefined): string | undefined {
	if (!raw) return undefined;
	return maskKeysInText(raw).slice(0, 200);
}

/**
 * Fast fail-open `noul` + `choice` sanity check before hallucination-prone CRM mutations
 * (`08S §6.1` slot #3, ROT-071).
 */
export async function verifyToolMutationMatchesIntentWithDecisions(
	input: VerifyToolMutationIntentInput,
	options?: VerifyToolMutationIntentOptions,
): Promise<VerifyToolMutationIntentResult> {
	if (!isDecisionsPreGateEnabled(options?.enableDecisionsPreGate)) {
		return {
			ok: false,
			mode: "disabled_bypass",
			fallbackToDeterministic: true,
			mismatchDetected: false,
			mismatchProbability: 0,
			mismatchKind: "none",
			error: "decisions_pregate_disabled",
		};
	}

	const utterance =
		typeof input.lastUserUtterance === "string"
			? input.lastUserUtterance.trim().slice(-800)
			: "";
	const canonicalToolName = typeof input.toolName === "string" ? input.toolName.trim() : "";

	if (!canonicalToolName || !isSanityCheckCandidateTool(canonicalToolName, input.args)) {
		return {
			ok: true,
			mode: "ok",
			fallbackToDeterministic: false,
			mismatchDetected: false,
			mismatchProbability: 0,
			mismatchKind: "none",
		};
	}

	if (utterance.length === 0) {
		return {
			ok: false,
			mode: "invalid_input",
			fallbackToDeterministic: true,
			mismatchDetected: false,
			mismatchProbability: 0,
			mismatchKind: "none",
			error: "empty_user_utterance",
		};
	}

	const argsSummary = summarizeMutationTargetArgs(canonicalToolName, input.args);
	if (!argsSummary) {
		return {
			ok: true,
			mode: "ok",
			fallbackToDeterministic: false,
			mismatchDetected: false,
			mismatchProbability: 0,
			mismatchKind: "none",
		};
	}

	const ctxParts: string[] = [];
	if (typeof input.activeTooth === "number" && Number.isFinite(input.activeTooth)) {
		ctxParts.push(`activeTooth=${input.activeTooth}`);
	}
	if (typeof input.activePatientId === "string" && input.activePatientId.trim()) {
		ctxParts.push(`activePatientId=${input.activePatientId.trim().slice(0, 64)}`);
	}
	if (typeof input.activePatientName === "string" && input.activePatientName.trim()) {
		ctxParts.push(`activePatientName=${input.activePatientName.trim().slice(0, 80)}`);
	}
	if (typeof input.activeView === "string" && input.activeView.trim()) {
		ctxParts.push(`activeView=${input.activeView.trim().slice(0, 48)}`);
	}
	if (typeof input.clinicTimezone === "string" && input.clinicTimezone.trim()) {
		ctxParts.push(`clinicTimezone=${input.clinicTimezone.trim().slice(0, 64)}`);
	}

	const prevUtterance =
		typeof input.previousUserUtterance === "string"
			? input.previousUserUtterance.trim().slice(-400)
			: "";

	const decisionInput = [
		...(prevUtterance ? [`PreviousUtterance: ${prevUtterance}`] : []),
		`Utterance: ${utterance}`,
		`Tool: ${canonicalToolName}`,
		`Context: ${ctxParts.length > 0 ? ctxParts.join(", ") : "none"}`,
		`Arguments: ${argsSummary}`,
	].join("\n");

	const client = options?.client ?? googleDecisionsClient;
	const res = await client.decide(decisionInput, MUTATION_INTENT_QUESTIONS, {
		timeoutMs: options?.timeoutMs ?? MUTATION_INTENT_DEFAULT_TIMEOUT_MS,
		...(options?.models ? { models: options.models } : {}),
		...(options?.privacyMode ? { privacyMode: options.privacyMode } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
		...(options?.apiKeys ? { apiKeys: options.apiKeys } : {}),
		...(options?.isByok !== undefined ? { isByok: options.isByok } : {}),
		...(options?.allowDirectFallback !== undefined
			? { allowDirectFallback: options.allowDirectFallback }
			: {}),
	});

	if (!res.ok) {
		const safeErr = sanitizeErrorText(res.error);
		return {
			ok: false,
			mode: res.mode,
			fallbackToDeterministic: true,
			mismatchDetected: false,
			mismatchProbability: 0,
			mismatchKind: "none",
			...(safeErr ? { error: safeErr } : {}),
		};
	}

	const mismatchAns = res.answers.has_clear_mismatch;
	const mismatchProbability =
		mismatchAns?.type === "noul" ? parseFiniteUnitScore(mismatchAns.probability) : 0;

	const rawThreshold = options?.mismatchThreshold;
	const effectiveThreshold =
		typeof rawThreshold === "number" && Number.isFinite(rawThreshold)
			? parseFiniteUnitScore(rawThreshold)
			: MUTATION_INTENT_MISMATCH_THRESHOLD;

	const kindAns = res.answers.mismatch_kind;
	let mismatchKind: MutationIntentMismatchKind = "none";
	if (kindAns?.type === "choice" && kindAns.choice && VALID_MISMATCH_KIND_SET.has(kindAns.choice)) {
		mismatchKind = kindAns.choice as MutationIntentMismatchKind;
	}

	const mismatchDetected = mismatchProbability >= effectiveThreshold;
	if (mismatchDetected && mismatchKind === "none") {
		mismatchKind = "other_mismatch";
	}
	if (!mismatchDetected) {
		mismatchKind = "none";
	}

	return {
		ok: true,
		mode: "ok",
		fallbackToDeterministic: false,
		mismatchDetected,
		mismatchProbability,
		mismatchKind,
		...(mismatchDetected ? { reasonRu: MISMATCH_REASON_RU[mismatchKind] } : {}),
		...(res.modelUsed ? { modelUsed: res.modelUsed } : {}),
	};
}
