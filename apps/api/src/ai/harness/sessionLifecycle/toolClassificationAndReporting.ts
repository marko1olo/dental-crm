/**
 * toolClassificationAndReporting.ts — Concurrency classification, capped tool output
 * serialization, undo detection, failover classification, and deterministic Russian reporting.
 */

import {
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	type AgentStepOutcome,
	formatKopecksToRub,
	pruneToolResultToBudget,
	resolveValidIanaTimeZone,
	sanitizeClinicalAiOutput,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	AgentRouterAllKeysExhaustedError,
	AgentRouterModelOverloadedError,
	AgentRouterPreFlightSkipError,
} from "../../agentRouterClient.js";
import {
	getToolDescriptionRu,
	isHardLockedDentalTool,
	normalizeToolName,
} from "../../dentalTools.js";
import { MAX_REACT_ITERATIONS } from "../harnessTypes.js";
import { findCrmActionSpec } from "../discovery/index.js";
import { repairJsonString } from "../resilience/index.js";
import { HARD_LOCK_TOOLS, isHardLockedMultiplexerAction } from "../toolDispatcher.js";
import { isProviderBudgetExhaustedError } from "../reactFallbackRunner.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
} from "../../privacy/index.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";

const logger = createApiLogger("sessionLifecycle");

const PURE_READ_TOOLS: ReadonlySet<string> = new Set([
	"patient_search",
	"get_patient_emr_and_odontogram",
	"lookup_patient_360",
	"get_schedule_overview",
	"get_available_slots",
	"search_clinic_services_and_prices",
	"get_patient_billing_and_debts",
	"get_clinic_operations_snapshot",
	"read_skill",
	"read_skill_file",
	"crm_discover",
	"crm_call_batch",
	"search_workstation_files",
	"read_clinical_file",
	"read_local_clinical_file",
	"list_patient_study_directory",
	"list_local_mcp_tools",
	"read_local_mcp_resource",
	"catalog_mcp_entries",
	"search_mcp_tools",
	"inspect_mcp_tool",
	"search_and_read_clinic_settings",
]);

const MULTIPLEXER_READ_ACTIONS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
	manage_treatment_plans: new Set(["list_plans", "get_plan", "list_bundles"]),
	manage_billing_and_cashbox: new Set([
		"list_cashboxes",
		"list_shifts",
		"list_operations",
		"list_expenses",
		"list_installments",
		"get_family_wallet",
		"insurance_registry",
	]),
	manage_communications: new Set([
		"get_patient_history",
		"list_templates",
		"list_outbox_status",
		"list_patient_imaging",
		"list_unmatched_imaging",
		"list_clinical_tasks",
	]),
	manage_patient: new Set(["search", "get", "list_family", "list_waitlist", "list_recalls", "list_leads"]),
	manage_documents_and_consents: new Set(["list_patient_documents", "list_documents", "list_templates", "get_template", "get_document", "list_warranties"]),
	manage_inventory_and_lab: new Set([
		"list_inventory",
		"list_items",
		"list_low_stock",
		"list_batches",
		"list_tech_cards",
		"list_lab_orders",
		"list_sterilization_logs",
		"list_pso_logs",
	]),
	manage_clinical_specialties: new Set([
		"get_periodontogram",
		"list_ortho_courses",
		"get_pediatric_indices",
		"list_implant_passports",
		"list_diary_templates",
		"get_visit_diary",
		"get_tooth_history",
	]),
	manage_staff_and_analytics: new Set([
		"list_staff_and_chairs",
		"list_staff",
		"list_shift_rosters",
		"get_doctor_payroll",
		"get_executive_kpi_pnl",
		"get_chair_utilization",
		"get_noshow_heatmap",
		"get_curator_queue",
		"get_marketing_leads_summary",
		"get_revenue_summary",
		"list_staff_chat",
	]),
	manage_clinic_settings_and_catalog: new Set([
		"list_catalog",
		"list_services",
		"get_clinic_profile_and_capabilities",
		"get_clinic_capabilities",
		"get_discount_rules",
		"list_audit_events",
		"list_audit_log",
		"list_chairs",
		"get_bots_and_backup_status",
	]),
	mcp_gateway: new Set(["catalog", "search", "inspect", "list_resources", "read_resource", "get_prompt"]),
});

export function classifyToolCallForConcurrency(toolName: string, args: Record<string, unknown>): {
	readOnly: boolean;
	hardLocked: boolean;
	entityKey?: string | undefined;
} {
	const canonical = normalizeToolName(toolName);
	if (canonical === "crm_call") {
		const domain = typeof args.domain === "string" ? args.domain.trim() : "";
		const action = typeof args.action === "string" ? args.action.trim() : "";
		const nestedArgs = isPlainRecord(args.args) ? args.args : undefined;
		const nestedPatientId =
			nestedArgs && typeof nestedArgs.patientId === "string" ? nestedArgs.patientId.trim() : "";
		const outerPatientId = typeof args.patientId === "string" ? args.patientId.trim() : "";
		const resolvedPatientId = nestedPatientId || outerPatientId;
		const entityKey = resolvedPatientId ? `patient:${resolvedPatientId}` : undefined;
		const spec = findCrmActionSpec(domain, action);
		const hardLocked =
			spec?.riskLevel === "hard_lock" || isHardLockedDentalTool("crm_call", args);
		if (!spec) {
			return { readOnly: false, hardLocked, entityKey };
		}
		return {
			readOnly: !hardLocked && spec.riskLevel === "read",
			hardLocked,
			entityKey,
		};
	}
	const hardLocked =
		HARD_LOCK_TOOLS.has(canonical) ||
		isHardLockedMultiplexerAction(canonical, args);
	const patientId = typeof args.patientId === "string" ? args.patientId.trim() : "";
	const entityKey = patientId ? `patient:${patientId}` : undefined;

	if (hardLocked) {
		return { readOnly: false, hardLocked: true, entityKey };
	}
	if (PURE_READ_TOOLS.has(canonical)) {
		return { readOnly: true, hardLocked: false, entityKey };
	}
	const readSet = MULTIPLEXER_READ_ACTIONS[canonical];
	if (readSet) {
		const rawAction = typeof args.action === "string" ? args.action.trim().toLowerCase() : "";
		return { readOnly: rawAction.length > 0 && readSet.has(rawAction), hardLocked: false, entityKey };
	}
	return { readOnly: false, hardLocked: false, entityKey };
}

export type DeterministicReportReason =
	| "empty_text"
	| "max_iterations"
	| "repeated_confirmation"
	| "doom_loop"
	| "aborted"
	| "malformed_native_tool_call"
	| "length_truncated";

export interface RecordedToolCallEntry {
	readonly tool: string;
	readonly args: Record<string, unknown>;
	readonly result: unknown;
}

export interface RecordedHarnessToolCall {
	tool: string;
	args: Record<string, unknown>;
	result: unknown;
	narrationRu?: string | undefined;
	stepOutcome?: AgentStepOutcome | undefined;
}

function formatIsoSlotInTz(
	iso: string,
	tz: string,
	locale?: string | undefined,
): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	const resolvedLocale = locale?.trim() || undefined;
	return `${new Intl.DateTimeFormat(resolvedLocale, {
		timeZone: tz,
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).format(parsed)} (${tz})`;
}

function extractReportDetails(
	call: RecordedToolCallEntry,
	tz: string,
	locale?: string | undefined,
): string {
	const rec = isPlainRecord(call.result) ? call.result : undefined;
	const parts: string[] = [];

	const idCandidates: Array<[string, unknown]> = [
		["ID", rec?.appointmentId],
		["ID", rec?.recordId],
		["ID", rec?.invoiceId],
		["ID", rec?.documentId],
		["ID", rec?.taskId],
		["ID", rec?.planId],
	];
	for (const [label, value] of idCandidates) {
		if (typeof value === "string" && value.trim()) {
			parts.push(`${label}: ${value.trim()}`);
			break;
		}
	}

	if (Array.isArray(rec?.updatedTeeth) && rec.updatedTeeth.length > 0) {
		parts.push(`зубы ${rec.updatedTeeth.join(", ")}`);
	} else if (typeof rec?.toothNumber === "number") {
		const prev = typeof rec.previousState === "string" ? `${rec.previousState} → ` : "";
		const next = typeof rec.newState === "string" ? rec.newState : "";
		parts.push(next ? `зуб ${rec.toothNumber}: ${prev}${next}` : `зуб ${rec.toothNumber}`);
	}

	const kopecksCandidate =
		rec?.amountKopecks ?? rec?.totalPriceKopecks ?? rec?.balanceDueKopecks ?? rec?.totalInvoicedKopecks;
	if (typeof kopecksCandidate === "number" && Number.isFinite(kopecksCandidate)) {
		parts.push(formatKopecksToRub(BigInt(Math.round(kopecksCandidate))));
	} else if (typeof kopecksCandidate === "string" && /^-?\d+$/.test(kopecksCandidate)) {
		parts.push(formatKopecksToRub(BigInt(kopecksCandidate)));
	}

	if (typeof rec?.startTime === "string" && rec.startTime.trim()) {
		parts.push(`время ${formatIsoSlotInTz(rec.startTime, tz, locale)}`);
	}

	const summaryMsg =
		typeof rec?.message === "string" && rec.message.trim()
			? rec.message.trim()
			: typeof rec?.error === "string" && rec.error.trim()
				? rec.error.trim()
				: "";

	const detailSuffix = parts.length > 0 ? ` [${parts.join("; ")}]` : "";
	return summaryMsg ? `${summaryMsg}${detailSuffix}` : detailSuffix.trim();
}

/**
 * Детерминированный русский отчёт после выполнения инструментов, когда модель
 * вернула пустой текст, исчерпала лимит итераций, упёрлась в подтверждение/цикл или обрыв.
 */
export function buildDeterministicActionReport(
	recordedToolCalls: readonly RecordedToolCallEntry[],
	options: {
		readonly reason: DeterministicReportReason;
		readonly iterations?: number | undefined;
		readonly maxIterations?: number | undefined;
		readonly clinicTimezone?: string | undefined;
		readonly locale?: string | undefined;
		readonly extraNote?: string | undefined;
	},
): string {
	const tz = resolveValidIanaTimeZone(options.clinicTimezone);
	const done: string[] = [];
	const pending: string[] = [];
	const failed: string[] = [];

	for (const call of recordedToolCalls) {
		const title = getToolDescriptionRu(call.tool);
		const rec = isPlainRecord(call.result) ? call.result : undefined;
		const details = extractReportDetails(call, tz, options.locale);
		const line = details ? `- ${title}: ${details}` : `- ${title}`;

		if (rec?.status === "confirmation_required") {
			pending.push(line);
		} else if (rec?.success === false || rec?.ok === false || rec?.status === "failed") {
			failed.push(line);
		} else {
			done.push(line);
		}
	}

	const sections: string[] = [];
	if (done.length > 0) {
		sections.push(`Выполнено:\n${done.join("\n")}`);
	}
	if (pending.length > 0) {
		sections.push(`Ожидает подтверждения:\n${pending.join("\n")}`);
	}
	if (failed.length > 0) {
		sections.push(`Ошибки или пропущено:\n${failed.join("\n")}`);
	}

	let nextStep = "";
	switch (options.reason) {
		case "max_iterations":
			nextStep = `Достигнут лимит шагов (${options.iterations ?? options.maxIterations ?? MAX_REACT_ITERATIONS} из ${options.maxIterations ?? MAX_REACT_ITERATIONS}). Все выполненные действия сохранены — продолжите запрос при необходимости.`;
			break;
		case "repeated_confirmation":
			nextStep = "Подтвердите указанное действие кнопкой ниже, чтобы продолжить.";
			break;
		case "doom_loop":
			nextStep = "Выполнение остановлено из-за повторяющихся одинаковых вызовов. Уточните параметры или выполните шаг вручную.";
			break;
		case "aborted":
			nextStep = "Запрос прерван до завершения ответа. Проверьте выполненные пункты выше.";
			break;
		case "malformed_native_tool_call":
			nextStep = "Не удалось корректно разобрать ответ модели после повтора. Повторите запрос или уточните формулировку.";
			break;
		case "length_truncated":
			nextStep = "Ответ модели был обрезан по длине. Уточните вопрос, чтобы получить продолжение.";
			break;
		case "empty_text":
			nextStep = pending.length > 0
				? "Проверьте действия, ожидающие подтверждения."
				: "Если нужно дополнительное действие или пояснение, напишите об этом.";
			break;
	}

	if (options.extraNote?.trim()) {
		sections.push(options.extraNote.trim());
	}
	if (nextStep) {
		sections.push(`Следующий шаг: ${nextStep}`);
	}

	return sanitizeClinicalAiOutput(sections.join("\n\n"));
}

/**
 * Robustly matches all model overload, key exhaustion, rate limit, quota,
 * or network errors to trigger seamless deterministic clinical fallback.
 */
export function isCloudLlmFailoverError(turnErr: unknown): boolean {
	if (!turnErr) return false;
	if (
		turnErr instanceof AiByokKeyRequiredError ||
		turnErr instanceof AiQuotaExceededError ||
		turnErr instanceof AiQuotaOrganizationRequiredError ||
		turnErr instanceof AiPrivacyBlockedError
	) {
		return false;
	}
	if (
		turnErr instanceof AgentRouterAllKeysExhaustedError ||
		turnErr instanceof AgentRouterModelOverloadedError ||
		turnErr instanceof AgentRouterPreFlightSkipError
	) {
		return true;
	}
	const errRecord = isPlainRecord(turnErr) ? turnErr : undefined;
	const errName = typeof errRecord?.name === "string" ? errRecord.name : "";
	if (
		errName === "AgentRouterAllKeysExhaustedError" ||
		errName === "AgentRouterModelOverloadedError" ||
		errName === "AllKeysExhaustedError"
	) {
		return true;
	}
	if (isProviderBudgetExhaustedError(turnErr)) {
		return true;
	}
	const statusCode =
		typeof errRecord?.status === "number"
			? errRecord.status
			: typeof errRecord?.statusCode === "number"
				? errRecord.statusCode
				: undefined;
	if (statusCode === 429 || statusCode === 402 || statusCode === 503) {
		return true;
	}
	const msg = (turnErr instanceof Error ? turnErr.message : String(turnErr)).toLowerCase();
	return (
		msg.includes("agentrouterallkeysexhaustederror") ||
		msg.includes("agentroutermodeloverloadederror") ||
		msg.includes("allkeysexhaustederror") ||
		msg.includes("exhausted all keys") ||
		msg.includes("all agentrouter api keys are currently cooling down") ||
		msg.includes("failed to select agentrouter api key") ||
		msg.includes("all keys in pool are currently cooling down") ||
		msg.includes("model is currently in 402") ||
		msg.includes("budget pool") ||
		msg.includes("quota") ||
		msg.includes("rate limit") ||
		msg.includes("ratelimit") ||
		msg.includes("too many requests") ||
		/429|402|503|502|504|server error|auth error|401|403|unauthorized|forbidden|invalid api key|enotfound|econnrefused|etimedout|fetch failed|network|timed out|timeout|исчерпали лимиты|все 0 ключей/i.test(msg)
	);
}

const TOOL_OUTPUT_LIST_KEYS = [
	"items",
	"rows",
	"services",
	"patients",
	"appointments",
	"results",
	"data",
	"leads",
	"records",
	"invoices",
	"payments",
	"tasks",
] as const;

const TOOL_OUTPUT_PRESERVED_SCALAR_KEYS = [
	"ok",
	"success",
	"error",
	"message",
	"code",
	"status",
	"statusCode",
	"id",
	"patientId",
	"visitId",
	"appointmentId",
	"invoiceId",
	"toothNumber",
	"targetTeeth",
	"totalKopecks",
	"amountKopecks",
	"balanceKopecks",
	"debtKopecks",
	"priceKopecks",
	"paidKopecks",
	"total",
	"totalCount",
	"count",
	"page",
	"limit",
] as const;

export function serializeToolOutputWithCap(effectiveResult: unknown): string {
	const rawSerializedResult = JSON.stringify(effectiveResult) ?? "null";
	const maxChars = C1C4_SEMANTIC_PRUNER_MAX_TOKENS * 3;
	if (rawSerializedResult.length <= maxChars) {
		return rawSerializedResult;
	}
	if (isPlainRecord(effectiveResult)) {
		for (const listKey of TOOL_OUTPUT_LIST_KEYS) {
			const val = effectiveResult[listKey];
			if (!Array.isArray(val)) continue;
			const metadata: Record<string, unknown> = {
				truncated: true,
				totalCount: val.length,
				hint: "Результат сокращён по размеру. Используйте фильтр (query, limit, patientId, period) для уточнения.",
			};
			for (const scalarKey of TOOL_OUTPUT_PRESERVED_SCALAR_KEYS) {
				if (scalarKey in effectiveResult && effectiveResult[scalarKey] !== undefined) {
					metadata[scalarKey] = effectiveResult[scalarKey];
				}
			}
			// Keep critical scalars/errors intact while pruning only the verbose list elements
			const metaBudgetChars = JSON.stringify(metadata).length + 48;
			const remainingTokens = Math.max(64, Math.floor((maxChars - metaBudgetChars) / 3));
			const prunedList = pruneToolResultToBudget(val, remainingTokens);
			let keptItems: unknown = prunedList.prunedText;
			try {
				const parsedList: unknown = JSON.parse(prunedList.prunedText);
				if (isPlainRecord(parsedList) && Array.isArray(parsedList.items)) {
					keptItems = parsedList.items;
				}
			} catch (parseErr: unknown) {
				logger.debug(
					{ err: safeLogError(parseErr) },
					"[sessionLifecycle] Pruned tool list preview kept as string",
				);
			}
			return JSON.stringify({
				...metadata,
				omittedCount: prunedList.omittedCount,
				[listKey]: keptItems,
			});
		}
	}
	const pruned = pruneToolResultToBudget(
		effectiveResult,
		C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	);
	return JSON.stringify({
		truncated: true,
		...(pruned.totalItems !== null ? { totalCount: pruned.totalItems } : {}),
		omittedCount: pruned.omittedCount,
		hint: "Результат сокращён по размеру. Используйте фильтр (query, limit, patientId, period) для уточнения.",
		preview: pruned.prunedText,
	});
}

export function hasRecordedUndoableMutation(
	calls: readonly RecordedToolCallEntry[],
): boolean {
	for (const call of calls) {
		const rec = isPlainRecord(call.result) ? call.result : undefined;
		const failed =
			rec?.success === false ||
			rec?.ok === false ||
			rec?.status === "failed" ||
			rec?.status === "confirmation_required";
		if (failed) continue;
		const canonical = normalizeToolName(call.tool);
		if (
			canonical === "update_tooth_status" ||
			canonical === "record_treatment" ||
			canonical === "create_appointment" ||
			canonical === "update_appointment_status_or_reschedule" ||
			canonical === "create_invoice_draft" ||
			rec?.undoRecorded === true ||
			(typeof rec?.undoBatchId === "string" && rec.undoBatchId.trim().length > 0)
		) {
			return true;
		}
		if (canonical === "apply_visit_bundle") {
			return true;
		}
		if (canonical === "manage_clinical_specialties") {
			const action = typeof call.args.action === "string" ? call.args.action : "";
			if (action === "save_visit_diary") {
				return true;
			}
		}
		if (canonical === "crm_call") {
			const domain = typeof call.args.domain === "string" ? call.args.domain : "";
			const action = typeof call.args.action === "string" ? call.args.action : "";
			if (
				(domain === "odontogram" &&
					(action === "set_surfaces_batch" ||
						action === "extract_tooth" ||
						action === "clear_formula")) ||
				(domain === "emk" &&
					(action === "apply_visit_bundle" ||
						action === "record_treatment" ||
						action === "save_visit_diary")) ||
				(domain === "schedule" &&
					(action === "create_appointment" ||
						action === "reschedule" ||
						action === "cancel")) ||
				(domain === "billing" && action === "create_invoice_draft") ||
				(domain === "specialties" && action === "save_visit_diary")
			) {
				return true;
			}
		}
	}
	return false;
}

export function safeParseArgsObject(raw: string | undefined): Record<string, unknown> {
	if (!raw || !raw.trim()) return {};
	try {
		const parsed: unknown = JSON.parse(raw);
		return isPlainRecord(parsed) ? parsed : {};
	} catch (err: unknown) {
		const repaired = repairJsonString(raw);
		if (repaired.repaired && isPlainRecord(repaired.parsed)) {
			return repaired.parsed;
		}
		logger.debug({ err: safeLogError(err) }, "[sessionLifecycle] Non-JSON tool args passed to concurrency classifier");
		return {};
	}
}
