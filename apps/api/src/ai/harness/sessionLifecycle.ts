/**
 * sessionLifecycle.ts — ReAct Loop Runner, Harness v2 Resilience & Deterministic Reporting
 */

import { randomUUID } from "node:crypto";
import {
	type AgentStepOutcome,
	type AgentTurnSummary,
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	type TaskPlan,
	formatKopecksToRub,
	pruneToolResultToBudget,
	resolveValidIanaTimeZone,
	sanitizeClinicalAiOutput,
	stripReasoning,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { buildC1C4Zone1IndexSection } from "../c1c4/zone1PromptInjector.js";
import { markSessionUntrustedTainted } from "../c1c4/untrustedDataGuard.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterChatResponse,
	type AgentRouterToolCall,
	agentRouterClient,
	computePromptCacheHitPct,
	maskKeysInText,
	AgentRouterAllKeysExhaustedError,
	AgentRouterModelOverloadedError,
	AgentRouterProviderBudgetExhaustedError,
	AgentRouterPreFlightSkipError,
	DEFAULT_CHAIRSIDE_TIMEOUT_MS,
	DEFAULT_TIMEOUT_MS,
} from "../agentRouterClient.js";
import {
	type AgentRuntimeMode,
	type DentalToolContext,
	getToolDescriptionRu,
	normalizeToolName,
} from "../dentalTools.js";
import {
	computeContextFillPct,
	estimateConversationTokens,
	estimateTextTokens,
	resolveEffectiveContextBudget,
} from "../tokenCounter.js";
import {
	type AgentHarnessEvent,
	type AgentHarnessParams,
	type AgentHarnessResult,
	type AgentHarnessTokenUsage,
	MAX_REACT_ITERATIONS,
} from "./harnessTypes.js";
import {
	CRM_DOMAINS,
	CRM_DOMAIN_ACTIONS,
	CRM_DOMAIN_IDS,
	CRM_DOMAIN_META_BY_ID,
	type CrmDomainId,
	buildCompactStaticPrefix,
	findCrmActionSpec,
	getFrozenCoreTools,
	measurePrefixBudget,
} from "./discovery/index.js";
import {
	type CompactionTier,
	DoomLoopDetector,
	type ExecutableToolCall,
	type ObservationMaskingHysteresisOptions,
	StreamingDsmlLeakGuard,
	detectDsmlOrMarkupToolLeak,
	executeToolCallsWithConcurrency,
	injectInitialSummaryIfNeeded,
	isContextLengthExceededError,
	isManualCompactCommand,
	redactPreviewPii,
	repairJsonString,
	runObservationMaskingWithHysteresis,
	runStructuredCompactionPass,
	sanitizeMessagesForProvider,
} from "./resilience/index.js";
import { buildSplitAgentSystemPrompt } from "./systemPromptBuilder.js";
import { buildAgentStepOutcome, restoreStepOutcomeText, verifyAnswerGrounding } from "./stepOutcomeBuilder.js";
import {
	StreamingTurnSummaryFilter,
	extractCleanInterimStepNote,
	extractTurnSummaryFromText,
	mergeTurnSummaryWithOutcomes,
	restoreTurnSummaryText,
} from "./turnSummaryExtractor.js";
import { HARD_LOCK_TOOLS, ToolDispatcher, isHardLockedMultiplexerAction } from "./toolDispatcher.js";
import { isProviderBudgetExhaustedError, runDeterministicClinicalFallback } from "./reactFallbackRunner.js";
import { routeClinicalTask } from "../clinicalModelRouter.js";
import {
	evaluateTurnDecisionsPreGateAndDomains,
	isDecisionsPreGateEnabled,
} from "../router/decisionsWorkflows.js";
import {
	AiByokKeyRequiredError,
	AiPrivacyBlockedError,
	AiPrivacySession,
	AiQuotaExceededError,
	AiQuotaOrganizationRequiredError,
	getActiveAiPrivacyContext,
} from "../privacy/index.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";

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
		if (!spec) {
			return { readOnly: false, hardLocked: false, entityKey };
		}
		return {
			readOnly: spec.riskLevel === "read",
			hardLocked: spec.riskLevel === "hard_lock",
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

function formatIsoSlotInTz(iso: string, tz: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return iso;
	return `${new Intl.DateTimeFormat("ru-RU", {
		timeZone: tz,
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	}).format(parsed)} (${tz})`;
}

function extractReportDetails(call: RecordedToolCallEntry, tz: string): string {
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
		parts.push(`время ${formatIsoSlotInTz(rec.startTime, tz)}`);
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
		const details = extractReportDetails(call, tz);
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

/**
 * Opt-in privacy session: enabled ONLY when `params.maskPhiData === true`.
 */
function createHarnessPrivacySession(params: AgentHarnessParams): AiPrivacySession | null {
	if (params.maskPhiData !== true) {
		return null;
	}
	const activePrivacy = getActiveAiPrivacyContext();
	const session = new AiPrivacySession(
		activePrivacy?.privacyMode ?? "anonymized_cloud",
		true,
	);
	session.registerKnownNames([
		...(activePrivacy?.knownPiiNames ?? []),
		...(params.knownPiiNames ?? []),
	]);
	return session;
}

function scrubChatMessageWithSession(
	session: AiPrivacySession,
	message: AgentRouterChatMessage,
): AgentRouterChatMessage {
	const scrubbedContent =
		typeof message.content === "string"
			? message.role === "tool"
				? session.sanitizeJsonString(message.content)
				: session.sanitizeText(message.content)
			: undefined;
	return {
		...message,
		...(scrubbedContent !== undefined ? { content: scrubbedContent } : {}),
		...(typeof message.reasoning_content === "string"
			? { reasoning_content: session.sanitizeText(message.reasoning_content) }
			: {}),
		...(Array.isArray(message.tool_calls)
			? {
					tool_calls: message.tool_calls.map((tc) => ({
						...tc,
						function: {
							...tc.function,
							arguments: session.sanitizeJsonString(tc.function.arguments),
						},
					})),
				}
			: {}),
	};
}

function restoreRecordUnknown(
	session: AiPrivacySession | null,
	value: unknown,
): Record<string, unknown> {
	if (!session) {
		return isPlainRecord(value) ? value : {};
	}
	const restored = session.restoreUnknownValue(value);
	return isPlainRecord(restored) ? restored : {};
}

async function runContextCompactionPass(
	history: AgentRouterChatMessage[],
	leadingSystemCount: number,
	currentSummary: string,
	params: Pick<
		AgentHarnessParams,
		| "contextLimitTokens"
		| "compactThresholdTokens"
		| "slidingWindowRetainedTurns"
		| "forceCompact"
		| "summarizeWithLlm"
		| "knownPiiNames"
		| "signal"
		| "onEvent"
	>,
	meta: {
		readonly model?: string | undefined;
		readonly toolsTokens: number;
		readonly organizationId?: string | undefined;
		readonly userId?: string | undefined;
		readonly forceCompact?: boolean | undefined;
		readonly emergencyOverflow?: boolean | undefined;
	},
	privacySession: AiPrivacySession | null,
	emitEvent?: ((event: AgentHarnessEvent) => void) | undefined,
): Promise<{
	compacted: boolean;
	tier?: CompactionTier | undefined;
	history: AgentRouterChatMessage[];
	summary: string;
	beforeTokens: number;
	afterTokens: number;
	tokensSaved: number;
	workingContextBudgetTokens: number;
	contextFillPct: number;
}> {
	const compactResult = await runStructuredCompactionPass({
		history,
		leadingSystemCount,
		currentSummary,
		model: meta.model,
		contextLimitTokens: params.contextLimitTokens,
		compactThresholdTokens: params.compactThresholdTokens,
		toolsTokens: meta.toolsTokens,
		retainedRecentTurns: params.slidingWindowRetainedTurns,
		forceCompact: meta.forceCompact ?? params.forceCompact,
		emergencyOverflow: meta.emergencyOverflow,
		organizationId: meta.organizationId,
		userId: meta.userId,
		signal: params.signal,
		alreadyPhiSanitized: privacySession !== null,
		knownPiiNames: params.knownPiiNames,
		summarizeWithLlm: params.summarizeWithLlm,
	});

	if (!compactResult.compacted) {
		return {
			compacted: false,
			history,
			summary: currentSummary,
			beforeTokens: compactResult.beforeTokens,
			afterTokens: compactResult.afterTokens,
			tokensSaved: 0,
			workingContextBudgetTokens: compactResult.workingContextBudgetTokens,
			contextFillPct: compactResult.contextFillPct,
		};
	}

	const nextSummary = privacySession
		? privacySession.sanitizeText(compactResult.summary)
		: compactResult.summary;
	const compactedMessages = compactResult.history;
	const nextHistory = privacySession
		? compactedMessages.map((msg) => scrubChatMessageWithSession(privacySession, msg))
		: compactedMessages;

	const emitTarget = emitEvent ?? params.onEvent;
	emitTarget?.({
		type: "compact_triggered",
		beforeTokens: compactResult.beforeTokens,
		afterTokens: compactResult.afterTokens,
		tokensSaved: compactResult.tokensSaved,
		prunedToolOutputsCount: compactResult.prunedToolOutputsCount,
		compressedMessagesCount: compactResult.compressedMessagesCount,
		summary: nextSummary,
		...(compactResult.tier ? { compactionTier: compactResult.tier } : {}),
		workingContextBudgetTokens: compactResult.workingContextBudgetTokens,
		contextFillPct: compactResult.contextFillPct,
	});

	return {
		compacted: true,
		...(compactResult.tier ? { tier: compactResult.tier } : {}),
		history: nextHistory,
		summary: nextSummary,
		beforeTokens: compactResult.beforeTokens,
		afterTokens: compactResult.afterTokens,
		tokensSaved: compactResult.tokensSaved,
		workingContextBudgetTokens: compactResult.workingContextBudgetTokens,
		contextFillPct: compactResult.contextFillPct,
	};
}

/**
 * Tier-1 Batch Observation Masking with KV-Cache hysteresis.
 * When `options` is provided, uses hysteresis (`>= 65%` budget or `>= 6` heavy old tools) so the
 * prompt prefix remains byte-identical across turns and never churns KV-cache.
 * When called directly without options (legacy unit tests), preserves safe single-pass masking
 * with `keepLastTurns: 2` and `maxUnmaskedToolChars: 600` (and zero `[SAFETY_ANCHOR]` churn).
 */
export function applyObservationMaskingPass(
	history: AgentRouterChatMessage[],
	leadingSystemCount: number,
	options?: ObservationMaskingHysteresisOptions,
): AgentRouterChatMessage[] {
	const effectiveOptions: ObservationMaskingHysteresisOptions = options
		? options
		: {
				keepLastTurns: 2,
				maxUnmaskedToolChars: 600,
				minHeavyToolOutputsForBatch: 1,
				minHeavyToolCharsForBatch: 601,
			};
	const result = runObservationMaskingWithHysteresis(
		history,
		leadingSystemCount,
		effectiveOptions,
	);
	return result.history;
}

function injectDynamicContextIntoLastUser(
	messages: readonly AgentRouterChatMessage[],
	dynamicContextContent: string,
): AgentRouterChatMessage[] {
	const trimmed = dynamicContextContent.trim();
	const copy = messages.map((m) => ({ ...m }));
	if (!trimmed) {
		return copy;
	}
	let lastUserIdx = -1;
	for (let i = copy.length - 1; i >= 0; i--) {
		if (copy[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	const contextBlock = `<turn_context>\n${trimmed}\n</turn_context>`;
	if (lastUserIdx === -1) {
		copy.push({ role: "user", content: contextBlock });
		return copy;
	}
	const target = copy[lastUserIdx];
	if (target) {
		const existingContent = typeof target.content === "string" ? target.content : "";
		copy[lastUserIdx] = {
			...target,
			content: existingContent.trim()
				? `${contextBlock}\n\n${existingContent}`
				: contextBlock,
		};
	}
	return copy;
}

function appendNoteToLastUserTurnContext(
	messages: readonly AgentRouterChatMessage[],
	note: string,
): AgentRouterChatMessage[] {
	const trimmed = note.trim();
	if (!trimmed) return messages.map((m) => ({ ...m }));
	const copy = messages.map((m) => ({ ...m }));
	let lastUserIdx = -1;
	for (let i = copy.length - 1; i >= 0; i--) {
		if (copy[i]?.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	if (lastUserIdx === -1) {
		copy.push({ role: "user", content: `<turn_context>\n${trimmed}\n</turn_context>` });
		return copy;
	}
	const target = copy[lastUserIdx];
	if (target) {
		const existing = typeof target.content === "string" ? target.content : "";
		const closeTag = "</turn_context>";
		const closeIdx = existing.indexOf(closeTag);
		if (closeIdx >= 0) {
			copy[lastUserIdx] = {
				...target,
				content: `${existing.slice(0, closeIdx)}\n${trimmed}\n${existing.slice(closeIdx)}`,
			};
		} else {
			copy[lastUserIdx] = {
				...target,
				content: existing.trim()
					? `<turn_context>\n${trimmed}\n</turn_context>\n\n${existing}`
					: `<turn_context>\n${trimmed}\n</turn_context>`,
			};
		}
	}
	return copy;
}

function buildDeviceSwitchContextNote(runtimeMode: AgentRuntimeMode): string {
	if (runtimeMode === "desktop_native") {
		return "[Смена устройства: ранее в этом диалоге использовались инструменты другого устройства; сейчас сессия открыта в DENTE Desktop (ПК): доступны все CRM-инструменты и локальные ПК-инструменты (с учётом уровня доверия и подтверждений), но мобильные инструменты телефона (mobile_ops) недоступны.]";
	}
	if (runtimeMode === "android_capacitor") {
		return "[Смена устройства: ранее в этом диалоге использовались локальные инструменты другого устройства; сейчас сессия открыта в мобильном приложении (android_capacitor): доступны CRM-инструменты и mobile_ops, локальные ПК-инструменты недоступны — честно предложи выполнить ПК-действие на компьютере.]";
	}
	return "[Смена устройства: ранее в этом диалоге использовались локальные инструменты другого устройства; сейчас сессия открыта в браузере (web_browser): доступны CRM-инструменты, локальные ПК- и мобильные инструменты недоступны — честно скажи, если действие требует настольного приложения или телефона.]";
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

function hasRecordedUndoableMutation(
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
				(domain === "odontogram" && (action === "update_tooth_status" || action === "extract_tooth")) ||
				(domain === "emk" && (action === "record_treatment" || action === "save_visit_diary")) ||
				(domain === "schedule" && (action === "book" || action === "reschedule" || action === "update_status")) ||
				(domain === "billing" && action === "create_invoice_draft") ||
				(domain === "specialties" && action === "save_visit_diary")
			) {
				return true;
			}
		}
	}
	return false;
}

function safeParseArgsObject(raw: string | undefined): Record<string, unknown> {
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

/**
 * Runs the autonomous ReAct execution loop for the clinical dental assistant.
 */
export async function runAgentHarness(
	params: AgentHarnessParams,
): Promise<AgentHarnessResult> {
	const {
		messages,
		context,
		runtimeMode = context.runtimeMode || "web_browser",
		client = agentRouterClient,
		maxIterations = MAX_REACT_ITERATIONS,
		onEvent,
		signal,
		initialPlan,
		swarmRole,
	} = params;

	let activePlan: TaskPlan | undefined = initialPlan;

	const effectiveActiveTooth =
		params.activeTooth !== undefined
			? (params.activeTooth ?? undefined)
			: context.activeTooth !== undefined
				? (context.activeTooth ?? undefined)
				: undefined;

	const effectiveUndoBatchId = params.undoBatchId ?? context.undoBatchId ?? randomUUID();
	const effectiveClinicTimezone = resolveValidIanaTimeZone(
		context.clinicTimezone ?? context.uiContext?.clinicTimezone,
	);
	const effectiveToolContext: DentalToolContext = {
		...context,
		runtimeMode,
		clinicTimezone: effectiveClinicTimezone,
		activeTooth: effectiveActiveTooth,
		undoBatchId: effectiveUndoBatchId,
		...(params.sessionId !== undefined
			? { copilotSessionId: params.sessionId }
			: {}),
	};

	const interactionMode = params.interactionMode ?? "agent";
	const normalizedTrustLevel: "confirm_all" | "balanced" | "autonomous" | undefined =
		!params.trustLevel
			? undefined
			: params.trustLevel === "autonomous"
				? "autonomous"
				: params.trustLevel === "confirm_all" || params.trustLevel === "cautious"
					? "confirm_all"
					: "balanced";

	const privacySession = createHarnessPrivacySession(params);
	let c1c4DynamicIndexSection = "";
	const hasValidOrgUuid =
		typeof effectiveToolContext.organizationId === "string" &&
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
			effectiveToolContext.organizationId,
		);
	if (hasValidOrgUuid) {
		try {
			c1c4DynamicIndexSection = await buildC1C4Zone1IndexSection({
				organizationId: effectiveToolContext.organizationId,
				userRole: effectiveToolContext.userRole,
				userId: effectiveToolContext.userId,
				branchId: effectiveToolContext.branchId,
			});
		} catch (zone1Err: unknown) {
			logger.warn(
				{ err: safeLogError(zone1Err) },
				"[sessionLifecycle] Failed to build C1-C4 Zone 1 index",
			);
		}
	}

	// KV-cache contract: 1st system message is strictly byte-identical compactStaticPrefix.
	// Dynamic patient/visit/notation/locale/C1-C4 context sits in the 2nd system message.
	const frozenStaticPrefix = buildCompactStaticPrefix(runtimeMode);
	const splitPrompt = buildSplitAgentSystemPrompt(
		runtimeMode,
		effectiveToolContext,
		activePlan,
		swarmRole,
		params.customInstructions,
		params.memoryFacts,
		params.doctorSpecialization,
		effectiveActiveTooth,
		effectiveToolContext.activeVisitId,
		messages,
		normalizedTrustLevel,
		interactionMode,
		params.doctorStylePrompt,
		c1c4DynamicIndexSection,
	);
	const effectiveDynamicPrompt = privacySession
		? privacySession.sanitizeText(splitPrompt.dynamicContext)
		: splitPrompt.dynamicContext;

	const effectiveMessages = privacySession
		? messages.map((msg) => scrubChatMessageWithSession(privacySession, msg))
		: messages;

	// Prompt Cache Lock contract (RT-R2-16):
	// - history[0] is strictly byte-identical `frozenStaticPrefix` (0 dynamic fields).
	// - Dynamic context (time/screen/patient/tooth/visit/plan/C1-C4) is embedded as a
	//   `<turn_context>...</turn_context>` prefix inside the last `user` message (never as a
	//   mid-array `role: "system"` message) so `[staticPrefix, ...immutablePriorTurns]` stays
	//   100% byte-identical for KV-cache and clean user text is preserved in PG18 history.
	const leadingSystemCount = 1;
	let history: AgentRouterChatMessage[] = [
		{ role: "system", content: frozenStaticPrefix },
		...injectDynamicContextIntoLastUser(effectiveMessages, effectiveDynamicPrompt),
	];

	let hasCompacted = false;
	let lastCompactionTier: CompactionTier | undefined;
	let currentSummary =
		privacySession && params.initialSummary
			? privacySession.sanitizeText(params.initialSummary)
			: params.initialSummary || "";

	// Preserve persisted summary across HTTP turns right after frozenStaticPrefix (without duplicating it)
	if (currentSummary.trim()) {
		history = injectInitialSummaryIfNeeded(history, leadingSystemCount, currentSummary);
	}

	const resolveInitialRoutingModel = (): string | undefined => {
		try {
			return routeClinicalTask({
				messages: effectiveMessages,
				speedMode: params.speedMode,
				doctorSpecialization: params.doctorSpecialization,
				modelRoutingMode: params.modelRoutingMode,
				byokProvider: params.byokProvider,
				byokApiKey: params.byokApiKey,
				byokModel: params.byokModel,
				byokBaseUrl: params.byokBaseUrl,
			}).model;
		} catch (routeErr: unknown) {
			logger.debug(
				{ err: safeLogError(routeErr) },
				"[sessionLifecycle] Deferred initial routing model resolution until ReAct loop",
			);
			return params.byokModel;
		}
	};

	const initialRoutingModel = resolveInitialRoutingModel();
	const frozenToolsTokenOverhead =
		interactionMode === "chat" ? 0 : measurePrefixBudget(runtimeMode).frozenToolsTokens;

	let cumulativePromptTokens = 0;
	let cumulativeCompletionTokens = 0;
	let cumulativeCachedPromptTokens = 0;
	let sawProviderCacheTelemetry = false;
	let lastTurnPromptTokens = 0;
	let lastRecordedUsage: AgentHarnessTokenUsage | undefined;

	const emitHarnessEvent = onEvent
		? (event: AgentHarnessEvent): void => {
				if (!privacySession) {
					onEvent(event);
					return;
				}
				if (event.type === "token" || event.type === "reasoning" || event.type === "step_note") {
					onEvent({ ...event, text: privacySession.restoreText(event.text) });
					return;
				}
				if (event.type === "tool_start") {
					onEvent({
						...event,
						args: restoreRecordUnknown(privacySession, event.args),
						...(event.narrationRu ? { narrationRu: privacySession.restoreText(event.narrationRu) } : {}),
					});
					return;
				}
				if (event.type === "confirmation_required") {
					onEvent({
						...event,
						args: restoreRecordUnknown(privacySession, event.args),
					});
					return;
				}
				if (event.type === "tool_end") {
					onEvent({
						...event,
						...(event.args ? { args: restoreRecordUnknown(privacySession, event.args) } : {}),
						...(event.stepOutcome
							? {
									stepOutcome: restoreStepOutcomeText(event.stepOutcome, (t) =>
										privacySession.restoreText(t),
									),
								}
							: {}),
					});
					return;
				}
				if (event.type === "turn_summary") {
					onEvent({
						...event,
						summary: restoreTurnSummaryText(event.summary, (t) => privacySession.restoreText(t)),
					});
					return;
				}
				if (event.type === "done") {
					onEvent({
						...event,
						text: privacySession.restoreText(event.text),
						...(event.turnSummary
							? {
									turnSummary: restoreTurnSummaryText(event.turnSummary, (t) =>
										privacySession.restoreText(t),
									),
								}
							: {}),
					});
					return;
				}
				onEvent(event);
			}
		: undefined;

	const isManualCompact =
		params.forceCompact === true || isManualCompactCommand(effectiveMessages);
	const isSlashCompactOnly = isManualCompactCommand(effectiveMessages);

	if (isManualCompact) {
		const manualCompact = await runContextCompactionPass(
			history,
			leadingSystemCount,
			currentSummary,
			params,
			{
				model: initialRoutingModel,
				toolsTokens: frozenToolsTokenOverhead,
				organizationId: effectiveToolContext.organizationId,
				userId: effectiveToolContext.userId ?? effectiveToolContext.doctorId,
				forceCompact: true,
			},
			privacySession,
			emitHarnessEvent,
		);
		if (manualCompact.compacted) {
			hasCompacted = true;
			lastCompactionTier = manualCompact.tier;
			history = manualCompact.history;
			currentSummary = manualCompact.summary;
		}

		// Explicit `/compact` command returns an immediate Russian report without wasting an extra LLM chat turn
		if (isSlashCompactOnly) {
			const compactReportText = manualCompact.compacted
				? `Диалог сжат: сохранены зубы FDI, суммы, план и открытые шаги (сэкономлено ${manualCompact.tokensSaved.toLocaleString("ru-RU")} токенов, заполнение окна ${manualCompact.contextFillPct}%).`
				: "История диалога пока короткая — сжатие не требуется, весь контекст уже в активном окне.";
			const usageForManual: AgentHarnessTokenUsage = {
				promptTokens: manualCompact.afterTokens,
				completionTokens: 0,
				totalTokens: manualCompact.afterTokens,
				estimatedPromptTokens: manualCompact.afterTokens,
				lastTurnPromptTokens: manualCompact.afterTokens,
				workingContextBudgetTokens: manualCompact.workingContextBudgetTokens,
				contextFillPct: manualCompact.contextFillPct,
				...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
			};
			emitHarnessEvent?.({ type: "token", text: compactReportText });
			emitHarnessEvent?.({
				type: "done",
				text: compactReportText,
				toolCallsCount: 0,
				iterations: 0,
				tokenUsage: usageForManual,
				compacted: hasCompacted,
				...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
				plan: activePlan,
			});
			return {
				text: compactReportText,
				toolCalls: [],
				iterations: 0,
				undoBatchId: effectiveUndoBatchId,
				compacted: hasCompacted,
				...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
				summary: currentSummary || undefined,
				tokenUsage: usageForManual,
				plan: activePlan,
			};
		}
	} else if (params.enableAutoCompaction !== false) {
		const initialCompact = await runContextCompactionPass(
			history,
			leadingSystemCount,
			currentSummary,
			params,
			{
				model: initialRoutingModel,
				toolsTokens: frozenToolsTokenOverhead,
				organizationId: effectiveToolContext.organizationId,
				userId: effectiveToolContext.userId ?? effectiveToolContext.doctorId,
			},
			privacySession,
			emitHarnessEvent,
		);
		if (initialCompact.compacted) {
			hasCompacted = true;
			lastCompactionTier = initialCompact.tier;
			history = initialCompact.history;
			currentSummary = initialCompact.summary;
		}
	}

	const userMessagesOnly = effectiveMessages.filter((m) => m.role === "user");
	const lastUserMessageObj = userMessagesOnly[userMessagesOnly.length - 1];
	const previousUserMessageObj =
		userMessagesOnly.length >= 2 ? userMessagesOnly[userMessagesOnly.length - 2] : undefined;
	const lastUserUtterance =
		typeof lastUserMessageObj?.content === "string"
			? lastUserMessageObj.content.trim()
			: "";
	const previousUserUtterance =
		typeof previousUserMessageObj?.content === "string"
			? previousUserMessageObj.content.trim()
			: "";
	const shouldRunDecisionsWorkflows =
		params.enableDecisionsPreGate !== false &&
		isDecisionsPreGateEnabled() &&
		(params.decisionsClient !== undefined || params.client === undefined);
	const activePrivacyMode = getActiveAiPrivacyContext()?.privacyMode;
	const availableDomainsForSuggestion: readonly CrmDomainId[] =
		effectiveToolContext.clinicMode === "solo_doctor"
			? CRM_DOMAINS.filter((d) => d.soloDoctorVisible).map((d) => d.id)
			: CRM_DOMAIN_IDS;

	const toolDispatcher = new ToolDispatcher(
		effectiveToolContext,
		Boolean(params.requireConfirmationForDestructive),
		emitHarnessEvent,
		params.trustLevel || "balanced",
		params.granularPermissions,
		Boolean(params.autoApplyDraftClinicalSteps),
		{
			enabled: shouldRunDecisionsWorkflows && interactionMode === "agent",
			lastUserUtterance,
			previousUserUtterance,
			activePatientName: privacySession ? null : (params.knownPiiNames?.[0] ?? null),
			decisionsClient: params.decisionsClient,
			enableDecisionsPreGate: params.enableDecisionsPreGate,
			privacyMode: activePrivacyMode,
			signal,
		},
	);
	const doomDetector = new DoomLoopDetector();

	const recordedToolCalls: Array<{
		tool: string;
		args: Record<string, unknown>;
		result: unknown;
		narrationRu?: string | undefined;
		stepOutcome?: AgentStepOutcome | undefined;
	}> = [];
	const recordedStepOutcomes: AgentStepOutcome[] = [];
	let latestLlmTurnSummary: AgentTurnSummary | null = null;

	const emitAndResolveTurnSummary = (
		llmSummaryCandidate: AgentTurnSummary | null,
	): AgentTurnSummary | undefined => {
		const rawMerged = mergeTurnSummaryWithOutcomes(
			llmSummaryCandidate,
			recordedStepOutcomes,
			recordedToolCalls.length,
		);
		if (!rawMerged) return undefined;
		const resolved = privacySession
			? restoreTurnSummaryText(rawMerged, (t) => privacySession.restoreText(t))
			: rawMerged;
		emitHarnessEvent?.({
			type: "turn_summary",
			summary: rawMerged,
		});
		return resolved;
	};

	let iteration = 0;
	let previousRoutingModel: string | null = null;
	let frozenRunTools: ReturnType<typeof getFrozenCoreTools> | undefined;
	let domainHintInjected = false;
	let suggestedCrmDomains: readonly CrmDomainId[] | undefined;
	let finalResponseText = "";
	let malformedNativeRetried = false;
	let lengthRetried = false;
	let overflowRetried = false;
	let budgetFailoverCount = 0;
	const budgetSkippedModels = new Set<string>();
	let finishReasonFallback: DeterministicReportReason | null = null;
	const seenConfirmationCalls = new Set<string>();

	const buildAbortedReturn = (): AgentHarnessResult => {
		const reportText =
			finalResponseText.trim() ||
			(recordedToolCalls.length > 0
				? buildDeterministicActionReport(recordedToolCalls, {
						reason: "aborted",
						iterations: iteration,
						maxIterations,
						clinicTimezone: effectiveClinicTimezone,
					})
				: "");
		onEvent?.({
			type: "error",
			error: "Запрос был прерван клиентом (Connection aborted)",
			code: "ABORTED",
		});
		return {
			text: reportText,
			toolCalls: recordedToolCalls,
			iterations: iteration,
			undoBatchId: effectiveUndoBatchId,
			aborted: true,
			compacted: hasCompacted,
			summary: currentSummary || undefined,
			tokenUsage: lastRecordedUsage,
			plan: activePlan,
		};
	};

	while (iteration < maxIterations) {
		if (signal?.aborted) {
			return buildAbortedReturn();
		}

		iteration++;

		let streamEmittedTokens = false;
		let activeModelForTurn: string | undefined = previousRoutingModel ?? initialRoutingModel;

		try {
			const shouldUseDecisionsPreGate =
				iteration === 1 &&
				params.enableDecisionsPreGate !== false &&
				(params.decisionsClient !== undefined || params.client === undefined);
			const shouldSuggestDomains =
				shouldRunDecisionsWorkflows &&
				iteration === 1 &&
				interactionMode === "agent" &&
				!domainHintInjected &&
				lastUserUtterance.length >= 12;
			const isSkippedOrBannedModel = (m: string): boolean =>
				budgetSkippedModels.has(m) || agentRouterClient.isModelBanned(m);
			const baseRouting = routeClinicalTask({
				messages: effectiveMessages,
				speedMode: params.speedMode,
				doctorSpecialization: params.doctorSpecialization,
				modelRoutingMode: params.modelRoutingMode,
				byokProvider: params.byokProvider,
				byokApiKey: params.byokApiKey,
				byokModel: params.byokModel,
				byokBaseUrl: params.byokBaseUrl,
				isModelBanned: isSkippedOrBannedModel,
			});
			const includeMergedPreGate =
				shouldUseDecisionsPreGate &&
				isDecisionsPreGateEnabled(params.enableDecisionsPreGate) &&
				baseRouting.tier === "chairside_fast" &&
				params.speedMode === undefined &&
				params.modelRoutingMode !== "custom_byok" &&
				lastUserUtterance.length >= 12;

			let routing = baseRouting;
			let promptInjectionSuspectedOnTurn = false;
			let domainSuggestion: Awaited<ReturnType<typeof evaluateTurnDecisionsPreGateAndDomains>>["domainSuggestion"] = null;

			if (includeMergedPreGate || shouldSuggestDomains) {
				try {
					const mergedDecisions = await evaluateTurnDecisionsPreGateAndDomains(
						lastUserUtterance,
						{
							includePreGate: includeMergedPreGate,
							includeDomainSuggestion: shouldSuggestDomains,
							availableDomains: availableDomainsForSuggestion,
							client: params.decisionsClient,
							privacyMode: activePrivacyMode,
							enableDecisionsPreGate: params.enableDecisionsPreGate,
							signal,
						},
					);
					domainSuggestion = mergedDecisions.domainSuggestion;
					if (mergedDecisions.preTriage) {
						if (mergedDecisions.preTriage.promptInjectionSuspected) {
							promptInjectionSuspectedOnTurn = true;
						}
						if (mergedDecisions.preTriage.ok && mergedDecisions.shouldUpgradeToReasoning) {
							const upgraded = routeClinicalTask({
								messages: effectiveMessages,
								speedMode: "deep_reasoning",
								doctorSpecialization: params.doctorSpecialization,
								modelRoutingMode: params.modelRoutingMode,
								byokProvider: params.byokProvider,
								byokApiKey: params.byokApiKey,
								byokModel: params.byokModel,
								byokBaseUrl: params.byokBaseUrl,
								isModelBanned: isSkippedOrBannedModel,
							});
							routing = {
								...upgraded,
								rationale: `${upgraded.rationale} (pre-gate ${mergedDecisions.preTriage.modelUsed ?? "decisions"})`,
							};
						}
					}
				} catch (mergedErr: unknown) {
					logger.debug(
						{ err: safeLogError(mergedErr) },
						"[sessionLifecycle] Merged Decisions pre-gate/domain call failed; continuing fail-open",
					);
				}
			}
			if (
				domainSuggestion &&
				domainSuggestion.ok &&
				domainSuggestion.suggestedDomains.length > 0
			) {
				domainHintInjected = true;
				suggestedCrmDomains = domainSuggestion.suggestedDomains;
				const formattedDomains = domainSuggestion.suggestedDomains
					.map((d) => `${d} (${CRM_DOMAIN_META_BY_ID[d].titleRu})`)
					.join(", ");
				// 08S_LLM §8.3: Pre-Attach compact domain action schemas into <turn_context> (user tail ONLY),
				// eliminating an extra crm_discover RTT while keeping system + tools[] 100% byte-identical for KV-cache!
				const suggestedDomainSet = new Set<CrmDomainId>(domainSuggestion.suggestedDomains);
				const preAttachedLines = CRM_DOMAIN_ACTIONS.filter(
					(spec) =>
						suggestedDomainSet.has(spec.domain) &&
						Boolean(spec.existingToolRef) &&
						(effectiveToolContext.clinicMode !== "solo_doctor" || spec.soloDoctorVisible),
				)
					.slice(0, 12)
					.map(
						(spec) =>
							`- ${spec.domain}.${spec.action} [${spec.riskLevel}] ${spec.argsHint} -> ${spec.summaryRu}`,
					);
				const preAttachBlock =
					preAttachedLines.length > 0
						? `\n[Готовые схемы выбранных разделов (можно сразу crm_call / crm_call_batch без crm_discover):\n${preAttachedLines.join("\n")}]`
						: "";
				// KV-cache lock: domain hint & pre-attached schemas go strictly into dynamic <turn_context> of the last user message,
				// keeping history[0] (`compactStaticPrefix`) and `tools[]` byte-identical.
				history = appendNoteToLastUserTurnContext(
					history,
					`[Вероятные разделы для crm_discover: ${formattedDomains}. При необходимости других операций доступен поиск по всем разделам CRM.]${preAttachBlock}`,
				);
			}
			if (promptInjectionSuspectedOnTurn) {
				effectiveToolContext.untrustedDataTainted = true;
				markSessionUntrustedTainted(
					effectiveToolContext.copilotSessionId,
					"decisions:prompt_injection_suspected",
				);
			}
			activeModelForTurn = routing.model;

			const turnBudget = resolveEffectiveContextBudget({
				model: routing.model,
				contextLimitTokens: params.contextLimitTokens,
				compactThresholdTokens: params.compactThresholdTokens,
				toolsTokens: frozenToolsTokenOverhead,
			});

			if (params.enableAutoCompaction !== false) {
				const effectiveBeforeTurnTokens =
					estimateConversationTokens(history) +
					turnBudget.toolsTokens +
					turnBudget.outputReserveTokens;
				// Tier 1: Batch Observation Masking with KV-cache hysteresis (0 churn below threshold!)
				const maskedPass = runObservationMaskingWithHysteresis(
					history,
					leadingSystemCount,
					{
						workingContextBudget: turnBudget.workingContextBudget,
						effectivePromptTokens: effectiveBeforeTurnTokens,
						keepLastTurns: 4,
						maxUnmaskedToolChars: 800,
					},
				);
				if (maskedPass.triggered) {
					history = maskedPass.history;
					if (!lastCompactionTier) {
						lastCompactionTier = "observation_masking";
					}
				}
				if (iteration > 1) {
					const midCompact = await runContextCompactionPass(
						history,
						leadingSystemCount,
						currentSummary,
						params,
						{
							model: routing.model,
							toolsTokens: frozenToolsTokenOverhead,
							organizationId: effectiveToolContext.organizationId,
							userId: effectiveToolContext.userId ?? effectiveToolContext.doctorId,
						},
						privacySession,
						emitHarnessEvent,
					);
					if (midCompact.compacted) {
						hasCompacted = true;
						lastCompactionTier = midCompact.tier;
						history = midCompact.history;
						currentSummary = midCompact.summary;
					}
				}
			}

			if (
				iteration > 1 &&
				previousRoutingModel !== null &&
				routing.model !== previousRoutingModel
			) {
				const switchNotice = `Модель ${previousRoutingModel} временно недоступна (лимит провайдера). Автопереключение на резервную модель ${routing.model}.`;
				emitHarnessEvent?.({ type: "reasoning", text: switchNotice });
				if (interactionMode === "chat") {
					emitHarnessEvent?.({ type: "token", text: switchNotice });
				}
				logger.warn(
					{ previousModel: previousRoutingModel, newModel: routing.model },
					"Model switched between ReAct iterations after provider rate limit — reported to the doctor",
				);
			}
			previousRoutingModel = routing.model;

			const turnTools =
				interactionMode === "chat"
					? undefined
					: (frozenRunTools ??= getFrozenCoreTools(runtimeMode));
			const effectiveTurnTools =
				turnTools && turnTools.length > 0 ? [...turnTools] : undefined;

			// Guarantee strict tool_call pairing, PC->Mobile/Web tool-call folding & DeepSeek reasoning invariants
			const allowedToolNames =
				interactionMode === "chat"
					? new Set<string>()
					: new Set((effectiveTurnTools ?? []).map((t) => t.function.name));
			const sanitizedResult = sanitizeMessagesForProvider(history, {
				provider: routing.provider,
				model: routing.model,
				allowedToolNames,
				runtimeMode,
			});
			if (sanitizedResult.foldedTaintedToolCallsCount > 0) {
				effectiveToolContext.untrustedDataTainted = true;
				markSessionUntrustedTainted(
					effectiveToolContext.copilotSessionId,
					"folded_cross_device_taint",
				);
			}
			let sanitizedHistory = sanitizedResult.messages;
			const deviceSwitched =
				sanitizedResult.foldedIncompatibleToolCallsCount > 0 ||
				(params.previousRuntimeMode !== undefined &&
					params.previousRuntimeMode !== runtimeMode);
			if (deviceSwitched) {
				const switchNote = buildDeviceSwitchContextNote(runtimeMode);
				const alreadyHasNote = sanitizedHistory.some(
					(m) => typeof m.content === "string" && m.content.includes("[Смена устройства:"),
				);
				if (!alreadyHasNote) {
					sanitizedHistory = appendNoteToLastUserTurnContext(
						sanitizedHistory,
						switchNote,
					);
				}
			}

			const isStreamingRequested =
				params.stream !== false &&
				typeof client.createStreamingChatCompletion === "function";

			const effectiveTimeoutMs =
				params.timeoutMs ??
				(routing.tier === "chairside_fast"
					? DEFAULT_CHAIRSIDE_TIMEOUT_MS
					: DEFAULT_TIMEOUT_MS);

			const commonChatParams = {
				messages: sanitizedHistory,
				model: routing.model,
				provider: routing.provider,
				apiKey: routing.apiKey,
				baseUrl: routing.baseUrl,
				...(routing.tier !== "custom_byok"
					? {
							enforceSealedRelay: true as const,
							manifestSlot: routing.tier,
						}
					: {}),
				isByok: routing.tier === "custom_byok",
				organizationId: effectiveToolContext.organizationId,
				userId: effectiveToolContext.doctorId,
				...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
				feature: "agent_copilot",
				knownPiiNames: params.knownPiiNames,
				...(effectiveTurnTools
					? { tools: effectiveTurnTools, tool_choice: "auto" as const }
					: {}),
				temperature: params.temperature ?? 0.2,
				signal,
				timeoutMs: effectiveTimeoutMs,
			};

			let completion: AgentRouterChatResponse;
			let pendingStreamTail = "";
			let streamDsmlLeaked = false;
			let turnExtractedSummary: AgentTurnSummary | null = null;

			const emitStreamCleanDelta = (cleanChunk: string): void => {
				if (!cleanChunk) return;
				if (!privacySession) {
					streamEmittedTokens = true;
					onEvent?.({ type: "token", text: cleanChunk });
					return;
				}
				const combined = pendingStreamTail + cleanChunk;
				const openBracket = combined.lastIndexOf("[");
				const tailCandidate = openBracket >= 0 ? combined.slice(openBracket) : "";
				const hasUnclosedTag =
					openBracket >= 0 &&
					!tailCandidate.includes("]") &&
					/^\[(?:[А-ЯЁA-Z0-9_]*)$/.test(tailCandidate);
				if (hasUnclosedTag) {
					const emitPart = combined.slice(0, openBracket);
					pendingStreamTail = combined.slice(openBracket);
					if (emitPart) {
						streamEmittedTokens = true;
						emitHarnessEvent?.({ type: "token", text: emitPart });
					}
				} else {
					pendingStreamTail = "";
					streamEmittedTokens = true;
					emitHarnessEvent?.({ type: "token", text: combined });
				}
			};

			const turnSummaryFilter = new StreamingTurnSummaryFilter({
				onCleanDelta: emitStreamCleanDelta,
				onSummaryExtracted: (summary) => {
					turnExtractedSummary = summary;
					latestLlmTurnSummary = summary;
				},
			});

			const dsmlGuard = new StreamingDsmlLeakGuard({
				onCleanDelta: (cleanChunk) => {
					turnSummaryFilter.feed(cleanChunk);
				},
				onLeakDetected: () => {
					streamDsmlLeaked = true;
				},
			});

			if (isStreamingRequested) {
				completion = await client.createStreamingChatCompletion(
					commonChatParams,
					{
						onChunk: (chunk) => {
							dsmlGuard.feed(chunk);
						},
						onReasoningChunk: (reasoningChunk) => {
							emitHarnessEvent?.({ type: "reasoning", text: reasoningChunk });
						},
					},
				);
				dsmlGuard.flush();
				turnSummaryFilter.flush();
				if (pendingStreamTail) {
					streamEmittedTokens = true;
					emitHarnessEvent?.({ type: "token", text: pendingStreamTail });
					pendingStreamTail = "";
				}
			} else {
				completion = await client.createChatCompletion(commonChatParams);
				const reasoning = completion.choices[0]?.message?.reasoning_content;
				if (reasoning) {
					emitHarnessEvent?.({ type: "reasoning", text: reasoning });
				}
			}

			const choice = completion.choices[0];
			if (!choice?.message) {
				throw new Error("AgentRouter returned an empty choices array.");
			}

			const estimatedTurnPromptTokens =
				estimateConversationTokens(sanitizedHistory) + frozenToolsTokenOverhead;
			if (completion.usage) {
				const hasHitField =
					typeof completion.usage.prompt_cache_hit_tokens === "number" &&
					Number.isFinite(completion.usage.prompt_cache_hit_tokens);
				const hasDetailsCachedField =
					typeof completion.usage.prompt_tokens_details?.cached_tokens === "number" &&
					Number.isFinite(completion.usage.prompt_tokens_details.cached_tokens);
				if (hasHitField || hasDetailsCachedField) {
					sawProviderCacheTelemetry = true;
				}
				const rawCachedTokens = hasHitField
					? completion.usage.prompt_cache_hit_tokens ?? 0
					: hasDetailsCachedField
						? completion.usage.prompt_tokens_details?.cached_tokens ?? 0
						: 0;
				const turnPromptTokens = Math.max(0, Math.trunc(completion.usage.prompt_tokens));
				const turnCompletionTokens = Math.max(0, Math.trunc(completion.usage.completion_tokens));
				const turnCachedTokens = Math.min(
					turnPromptTokens,
					Math.max(0, Math.trunc(rawCachedTokens)),
				);
				cumulativePromptTokens += turnPromptTokens;
				cumulativeCompletionTokens += turnCompletionTokens;
				cumulativeCachedPromptTokens += turnCachedTokens;
				lastTurnPromptTokens = turnPromptTokens;
			} else {
				const compEst = estimateTextTokens(choice.message.content || "");
				cumulativePromptTokens += estimatedTurnPromptTokens;
				cumulativeCompletionTokens += compEst;
				lastTurnPromptTokens = estimatedTurnPromptTokens;
			}
			const cumulativeTotalTokens = cumulativePromptTokens + cumulativeCompletionTokens;
			const contextFillPct = computeContextFillPct(
				lastTurnPromptTokens,
				turnBudget.workingContextBudget,
			);
			const cacheHitPct = sawProviderCacheTelemetry
				? computePromptCacheHitPct(cumulativePromptTokens, cumulativeCachedPromptTokens)
				: null;
			lastRecordedUsage = {
				promptTokens: cumulativePromptTokens,
				completionTokens: cumulativeCompletionTokens,
				totalTokens: cumulativeTotalTokens,
				...(cumulativeCachedPromptTokens > 0
					? { cachedPromptTokens: cumulativeCachedPromptTokens }
					: {}),
				...(cacheHitPct !== null ? { cacheHitPct } : {}),
				estimatedPromptTokens: estimatedTurnPromptTokens,
				lastTurnPromptTokens,
				workingContextBudgetTokens: turnBudget.workingContextBudget,
				contextFillPct,
				...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
			};

			const message = choice.message;
			const toolCalls = message.tool_calls;
			const content = message.content;
			const rawFinishReason =
				typeof choice.finish_reason === "string"
					? choice.finish_reason.trim()
					: "";
			const dsmlLeakCheck = detectDsmlOrMarkupToolLeak(content || "");
			const isMalformedNativeTool =
				rawFinishReason.toUpperCase() === "MALFORMED_NATIVE_TOOL_CALL" ||
				streamDsmlLeaked ||
				dsmlLeakCheck.leaked;

			// Honest retry once on malformed native tool call / leaked DSML markup without burning user iteration budget
			if (isMalformedNativeTool && !malformedNativeRetried) {
				malformedNativeRetried = true;
				iteration = Math.max(0, iteration - 1);
				history.push({
					role: "user",
					content:
						"[Корректировка ответа] Предыдущий ответ содержал некорректную внутреннюю разметку вызова инструмента. Повтори корректный вызов инструмента либо дай короткий ясный отчёт на русском языке без служебных тегов.",
				});
				continue;
			}

			// CASE 1: Model returned text without tool calls -> Final Answer reached
			if (!toolCalls || toolCalls.length === 0) {
				if (rawFinishReason === "length" && !lengthRetried) {
					lengthRetried = true;
					iteration = Math.max(0, iteration - 1);
					if (content && content.trim()) {
						history.push({ role: "assistant", content });
					}
					history.push({
						role: "user",
						content: "Продолжи и кратко заверши ответ по сути без повторов.",
					});
					continue;
				}

				const cleanRawContent = dsmlLeakCheck.leaked
					? dsmlLeakCheck.cleanPrefix
					: content || "";
				const extractedFinal = extractTurnSummaryFromText(cleanRawContent);
				const resolvedLlmSummary =
					turnExtractedSummary ?? extractedFinal.summary ?? latestLlmTurnSummary;
				const restoredContent = privacySession
					? privacySession.restoreText(extractedFinal.cleanText)
					: extractedFinal.cleanText;
				let candidateText = sanitizeClinicalAiOutput(stripReasoning(restoredContent));

				if (!candidateText.trim() && recordedToolCalls.length > 0) {
					const reportReason: DeterministicReportReason = isMalformedNativeTool
						? "malformed_native_tool_call"
						: rawFinishReason === "length"
							? "length_truncated"
							: "empty_text";
					candidateText = buildDeterministicActionReport(recordedToolCalls, {
						reason: reportReason,
						iterations: iteration,
						maxIterations,
						clinicTimezone: effectiveClinicTimezone,
					});
				} else if (isMalformedNativeTool && candidateText.trim()) {
					candidateText = `${candidateText}\n\nПримечание: часть ответа модели была отброшена из-за сбоя разметки инструмента.`;
				} else if (rawFinishReason === "length" && candidateText.trim()) {
					candidateText = `${candidateText}\n\nПримечание: ответ был сокращён по лимиту длины — уточните вопрос, чтобы получить продолжение.`;
				} else if (isMalformedNativeTool && !candidateText.trim()) {
					candidateText = buildDeterministicActionReport(recordedToolCalls, {
						reason: "malformed_native_tool_call",
						iterations: iteration,
						maxIterations,
						clinicTimezone: effectiveClinicTimezone,
					});
				}

				finalResponseText = candidateText;
				if (recordedToolCalls.length > 0 && finalResponseText.trim()) {
					const grounding = verifyAnswerGrounding(
						finalResponseText,
						recordedToolCalls,
						effectiveClinicTimezone,
					);
					if (!grounding.grounded && grounding.correctionSuffixRu) {
						finalResponseText = `${finalResponseText}\n\n${grounding.correctionSuffixRu}`;
						if (streamEmittedTokens) {
							emitHarnessEvent?.({
								type: "token",
								text: `\n\n${grounding.correctionSuffixRu}`,
							});
						}
					}
				}
				if (finalResponseText && !streamEmittedTokens) {
					emitHarnessEvent?.({ type: "token", text: finalResponseText });
				}
				const finalTurnSummary = emitAndResolveTurnSummary(resolvedLlmSummary);
				const undoBatchForDone = hasRecordedUndoableMutation(recordedToolCalls)
					? effectiveUndoBatchId
					: undefined;
				emitHarnessEvent?.({
					type: "done",
					text: finalResponseText,
					toolCallsCount: recordedToolCalls.length,
					iterations: iteration,
					tokenUsage: lastRecordedUsage,
					compacted: hasCompacted,
					...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
					plan: activePlan,
					...(finalTurnSummary ? { turnSummary: finalTurnSummary } : {}),
					...(undoBatchForDone ? { undoBatchId: undoBatchForDone } : {}),
				});
				return {
					text: finalResponseText,
					toolCalls: recordedToolCalls,
					iterations: iteration,
					undoBatchId: effectiveUndoBatchId,
					compacted: hasCompacted,
					...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
					summary: currentSummary || undefined,
					...(finalTurnSummary ? { turnSummary: finalTurnSummary } : {}),
					tokenUsage: lastRecordedUsage,
					plan: activePlan,
					...(suggestedCrmDomains ? { suggestedCrmDomains } : {}),
				};
			}

			// CASE 2: Model returned tool_calls -> Execute via parallelReadExecutor + DoomLoopDetector
			const restoredToolCalls: AgentRouterToolCall[] = privacySession
				? toolCalls.map((tc) => ({
						...tc,
						function: {
							...tc.function,
							arguments: privacySession.restoreText(tc.function.arguments),
						},
					}))
				: toolCalls;

			const assistantToolMessage: AgentRouterChatMessage = {
				role: "assistant",
				content: content
					? privacySession
						? privacySession.sanitizeText(content)
						: content
					: null,
				...(typeof message.reasoning_content === "string"
					? {
							reasoning_content: privacySession
								? privacySession.sanitizeText(message.reasoning_content)
								: message.reasoning_content,
						}
					: {}),
				tool_calls: privacySession
					? restoredToolCalls.map((tc) => ({
							...tc,
							function: {
								...tc.function,
								arguments: privacySession.sanitizeJsonString(tc.function.arguments),
							},
						}))
					: restoredToolCalls,
			};
			history.push(assistantToolMessage);

			if (content && !dsmlLeakCheck.leaked) {
				const interimNote = extractCleanInterimStepNote(content);
				if (interimNote) {
					emitHarnessEvent?.({
						type: "step_note",
						text: interimNote,
						iteration,
						...(streamEmittedTokens ? { replacesStreamedInterim: true } : {}),
					});
				}
			}

			const callById = new Map<string, AgentRouterToolCall>(
				restoredToolCalls.map((tc) => [tc.id, tc]),
			);
			const executableCalls: ExecutableToolCall[] = restoredToolCalls.map((tc) => ({
				id: tc.id,
				name: tc.function.name,
				args: safeParseArgsObject(tc.function.arguments),
			}));

			const dispatchedByCallId = new Map<
				string,
				{
					tool: string;
					args: Record<string, unknown>;
					result: unknown;
					narrationRu?: string | undefined;
					stepOutcome?: AgentStepOutcome | undefined;
					isConfirmationRequired: boolean;
				}
			>();
			let doomLoopBroken = false;

			const outcomes = await executeToolCallsWithConcurrency(
				executableCalls,
				async (execCall) => {
					const routerCall = callById.get(execCall.id);
					if (!routerCall) {
						return { ok: false, code: "TOOL_EXECUTION_FAILED", error: "Вызов инструмента не найден." };
					}
					const cls = classifyToolCallForConcurrency(execCall.name, execCall.args);
					const preCheck = doomDetector.checkBeforeExecution({
						toolName: execCall.name,
						args: execCall.args,
						isReadOnly: cls.readOnly,
						isMutation: !cls.readOnly,
					});
					if (!preCheck.allowed) {
						const blockedSummary = redactPreviewPii(
							preCheck.reason ?? "Повторный вызов остановлен.",
							200,
						);
						const blockedPayload = {
							success: false,
							ok: false,
							code: preCheck.code ?? "DOOM_LOOP_BREAKER",
							error: preCheck.reason ?? "Повторный вызов остановлен.",
							message: preCheck.reason ?? "Повторный вызов остановлен.",
							summaryRu: blockedSummary,
						};
						const canonicalBlocked = normalizeToolName(execCall.name);
						const blockedDomain =
							(canonicalBlocked === "crm_call" || canonicalBlocked === "crm_discover") &&
							typeof execCall.args.domain === "string"
								? execCall.args.domain.trim()
								: undefined;
						const blockedAction =
							typeof execCall.args.action === "string"
								? execCall.args.action.trim()
								: undefined;
						const blockedOutcome = buildAgentStepOutcome({
							toolName: execCall.name,
							...(blockedDomain ? { domain: blockedDomain } : {}),
							...(blockedAction ? { action: blockedAction } : {}),
							args: execCall.args,
							result: blockedPayload,
							clinicTimezone: effectiveClinicTimezone,
						});
						emitHarnessEvent?.({
							type: "tool_end",
							tool: execCall.name,
							toolName: execCall.name,
							...(blockedDomain ? { domain: blockedDomain } : {}),
							...(blockedAction ? { action: blockedAction } : {}),
							args: execCall.args,
							ok: false,
							durationMs: 0,
							summaryRu: blockedSummary,
							stepOutcome: blockedOutcome,
							result: blockedPayload,
							callId: execCall.id,
						});
						dispatchedByCallId.set(execCall.id, {
							tool: execCall.name,
							args: execCall.args,
							result: blockedPayload,
							stepOutcome: blockedOutcome,
							isConfirmationRequired: false,
						});
						if (preCheck.circuitBreak) {
							doomLoopBroken = true;
						}
						return blockedPayload;
					}

					const dispatch = await toolDispatcher.dispatchToolCall(routerCall, activePlan);
					activePlan = dispatch.activePlan;

					const resRec = isPlainRecord(dispatch.result) ? dispatch.result : undefined;
					const callOk = !(
						resRec?.success === false ||
						resRec?.ok === false ||
						resRec?.status === "failed"
					);
					const errCode = typeof resRec?.code === "string" ? resRec.code : undefined;
					const outcomeStatus = doomDetector.recordOutcome({
						toolName: dispatch.toolName,
						args: dispatch.parsedArgs,
						ok: callOk,
						result: dispatch.result,
						isReadOnly: cls.readOnly,
						isMutation: !cls.readOnly && dispatch.isConfirmationRequired !== true,
						errorCode: errCode,
					});
					if (outcomeStatus.circuitBreak) {
						doomLoopBroken = true;
					}

					dispatchedByCallId.set(execCall.id, {
						tool: dispatch.toolName,
						args: dispatch.parsedArgs,
						result: dispatch.result,
						...(dispatch.narrationRu ? { narrationRu: dispatch.narrationRu } : {}),
						...(dispatch.stepOutcome ? { stepOutcome: dispatch.stepOutcome } : {}),
						isConfirmationRequired: dispatch.isConfirmationRequired === true,
					});
					return dispatch.result;
				},
				{
					maxConcurrency: 4,
					signal,
					classifyCall: (call) => classifyToolCallForConcurrency(call.name, call.args),
					isCircuitBroken: () => doomLoopBroken,
				},
			);

			let shouldAbortRepeatedConfirmationLoop = false;
			let repeatedConfirmationMessage = "";

			for (const outcome of outcomes) {
				const recorded = dispatchedByCallId.get(outcome.callId);
				const effectiveTool = recorded?.tool ?? outcome.name;
				const effectiveArgs = recorded?.args ?? {};
				const effectiveResult = recorded?.result ?? outcome.result;

				recordedToolCalls.push({
					tool: effectiveTool,
					args: effectiveArgs,
					result: effectiveResult,
					...(recorded?.narrationRu ? { narrationRu: recorded.narrationRu } : {}),
					...(recorded?.stepOutcome ? { stepOutcome: recorded.stepOutcome } : {}),
				});
				if (recorded?.stepOutcome) {
					recordedStepOutcomes.push(recorded.stepOutcome);
				}

				const serializedResult = serializeToolOutputWithCap(effectiveResult);
				const toolMessageContent = privacySession
					? privacySession.sanitizeJsonString(serializedResult)
					: serializedResult;

				history.push({
					role: "tool",
					tool_call_id: outcome.callId,
					content: toolMessageContent,
				});

				const resultRecord = isPlainRecord(effectiveResult)
					? effectiveResult
					: undefined;
				const isConfirmationRequiredResult =
					recorded?.isConfirmationRequired === true ||
					resultRecord?.status === "confirmation_required";
				if (isConfirmationRequiredResult) {
					const routerCall = callById.get(outcome.callId);
					const signature = `${effectiveTool}::${routerCall?.function.arguments ?? ""}`;
					if (seenConfirmationCalls.has(signature)) {
						shouldAbortRepeatedConfirmationLoop = true;
						repeatedConfirmationMessage =
							typeof resultRecord?.message === "string"
								? resultRecord.message
								: "Действие требует подтверждения врача.";
					}
					seenConfirmationCalls.add(signature);
				}
			}

			if (signal?.aborted) {
				return buildAbortedReturn();
			}

			if (doomLoopBroken) {
				finishReasonFallback = "doom_loop";
				finalResponseText = buildDeterministicActionReport(recordedToolCalls, {
					reason: "doom_loop",
					iterations: iteration,
					maxIterations,
					clinicTimezone: effectiveClinicTimezone,
				});
				emitHarnessEvent?.({ type: "token", text: finalResponseText });
				break;
			}

			if (shouldAbortRepeatedConfirmationLoop) {
				finishReasonFallback = "repeated_confirmation";
				if (!finalResponseText.trim()) {
					finalResponseText = buildDeterministicActionReport(recordedToolCalls, {
						reason: "repeated_confirmation",
						iterations: iteration,
						maxIterations,
						clinicTimezone: effectiveClinicTimezone,
						extraNote: repeatedConfirmationMessage,
					});
					emitHarnessEvent?.({ type: "token", text: finalResponseText });
				}
				break;
			}

			if (iteration >= maxIterations) {
				finishReasonFallback = "max_iterations";
				const restoredFinal = privacySession
					? privacySession.restoreText(finalResponseText)
					: finalResponseText;
				let synthesizedText = "";
				try {
					const synthesisMessages: AgentRouterChatMessage[] = [
						...sanitizeMessagesForProvider(history, {
							provider: routing.provider,
							model: routing.model,
							allowedToolNames,
							runtimeMode,
						}).messages,
						{
							role: "user",
							content:
								"Достигнут потолок шагов инструментов. Не вызывай инструменты — кратко и предметно отчитайся врачу на русском языке по выполненным действиям, найденным данным и следующим шагам.",
						},
					];
					const { tools: _omitTools, tool_choice: _omitChoice, ...synthesisBaseParams } = commonChatParams;
					const synthesisParams = {
						...synthesisBaseParams,
						messages: synthesisMessages,
					};
					const synthCompletion = isStreamingRequested
						? await client.createStreamingChatCompletion(synthesisParams, {})
						: await client.createChatCompletion(synthesisParams);
					const synthMsg = synthCompletion.choices[0]?.message;
					const synthHasToolCalls = Boolean(synthMsg?.tool_calls && synthMsg.tool_calls.length > 0);
					if (!synthHasToolCalls && typeof synthMsg?.content === "string" && synthMsg.content.trim()) {
						const synthLeak = detectDsmlOrMarkupToolLeak(synthMsg.content);
						const cleanSynth = synthLeak.leaked ? synthLeak.cleanPrefix : synthMsg.content;
						const extractedSynth = extractTurnSummaryFromText(cleanSynth);
						if (extractedSynth.summary) {
							latestLlmTurnSummary = extractedSynth.summary;
						}
						const restoredSynth = privacySession
							? privacySession.restoreText(extractedSynth.cleanText)
							: extractedSynth.cleanText;
						synthesizedText = sanitizeClinicalAiOutput(stripReasoning(restoredSynth)).trim();
					}
				} catch (synthErr: unknown) {
					logger.warn(
						{ err: safeLogError(synthErr), iteration, maxIterations },
						"[sessionLifecycle] Final max-iterations synthesis call failed; falling back to deterministic report",
					);
				}

				const report = synthesizedText
					? synthesizedText
					: buildDeterministicActionReport(recordedToolCalls, {
							reason: "max_iterations",
							iterations: iteration,
							maxIterations,
							clinicTimezone: effectiveClinicTimezone,
						});
				finalResponseText = restoredFinal.trim()
					? `${restoredFinal.trim()}\n\n${report}`
					: report;
				emitHarnessEvent?.({ type: "token", text: report });
				const maxIterSummary = emitAndResolveTurnSummary(latestLlmTurnSummary);
				const undoBatchForDone = hasRecordedUndoableMutation(recordedToolCalls)
					? effectiveUndoBatchId
					: undefined;
				emitHarnessEvent?.({
					type: "done",
					text: finalResponseText,
					toolCallsCount: recordedToolCalls.length,
					iterations: iteration,
					tokenUsage: lastRecordedUsage,
					compacted: hasCompacted,
					...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
					plan: activePlan,
					...(maxIterSummary ? { turnSummary: maxIterSummary } : {}),
					...(undoBatchForDone ? { undoBatchId: undoBatchForDone } : {}),
				});
				return {
					text: finalResponseText,
					toolCalls: recordedToolCalls,
					iterations: iteration,
					undoBatchId: effectiveUndoBatchId,
					compacted: hasCompacted,
					...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
					summary: currentSummary || undefined,
					...(maxIterSummary ? { turnSummary: maxIterSummary } : {}),
					tokenUsage: lastRecordedUsage,
					plan: activePlan,
					...(suggestedCrmDomains ? { suggestedCrmDomains } : {}),
				};
			}
		} catch (turnErr: unknown) {
			if (signal?.aborted) {
				return buildAbortedReturn();
			}

			// Tier-3 Reactive Recovery: HTTP 400 context_length_exceeded -> emergency compact to 45% & retry ONCE
			// Strictly gated on !streamEmittedTokens so an already-started SSE response is never corrupted.
			if (
				!overflowRetried &&
				!streamEmittedTokens &&
				isContextLengthExceededError(turnErr)
			) {
				overflowRetried = true;
				logger.warn(
					{
						err: safeLogError(turnErr),
						iteration,
						model: activeModelForTurn,
						historyLength: history.length,
					},
					"[sessionLifecycle] Provider returned context_length_exceeded — running Tier-3 emergency compaction to 45% budget and retrying once",
				);
				const emergencyCompact = await runContextCompactionPass(
					history,
					leadingSystemCount,
					currentSummary,
					params,
					{
						model: activeModelForTurn,
						toolsTokens: frozenToolsTokenOverhead,
						organizationId: effectiveToolContext.organizationId,
						userId: effectiveToolContext.userId ?? effectiveToolContext.doctorId,
						forceCompact: true,
						emergencyOverflow: true,
					},
					privacySession,
					emitHarnessEvent,
				);
				if (emergencyCompact.compacted) {
					hasCompacted = true;
					lastCompactionTier = "reactive_overflow";
					history = emergencyCompact.history;
					currentSummary = emergencyCompact.summary;
					// Allow one extra retry turn without consuming user's logical iteration budget
					if (iteration >= maxIterations) {
						iteration = Math.max(0, maxIterations - 1);
					}
					continue;
				}
			}

			// Workspace-wide HTTP 403 daily budget exhaustion: advance immediately to the next live cascade model/provider
			if (
				turnErr instanceof AgentRouterProviderBudgetExhaustedError &&
				!streamEmittedTokens &&
				params.modelRoutingMode !== "custom_byok" &&
				budgetFailoverCount < 3
			) {
				if (activeModelForTurn) {
					budgetSkippedModels.add(activeModelForTurn);
				}
				const nextRoute = routeClinicalTask({
					messages: effectiveMessages,
					speedMode: params.speedMode,
					doctorSpecialization: params.doctorSpecialization,
					modelRoutingMode: params.modelRoutingMode,
					isModelBanned: (m) =>
						budgetSkippedModels.has(m) || agentRouterClient.isModelBanned(m),
				});
				if (!budgetSkippedModels.has(nextRoute.model)) {
					budgetFailoverCount += 1;
					emitHarnessEvent?.({
						type: "reasoning",
						text: `Провайдер модели ${activeModelForTurn ?? turnErr.model} исчерпал дневной лимит — переключаемся на резервную модель ${nextRoute.model}.`,
					});
					if (iteration >= maxIterations) {
						iteration = Math.max(0, maxIterations - 1);
					} else {
						iteration -= 1;
					}
					continue;
				}
			}

			const safeErrMsg =
				turnErr instanceof Error
					? maskKeysInText(turnErr.message)
					: "Внутренняя ошибка выполнения модели";

			const isKeyOrAuthError = isCloudLlmFailoverError(turnErr);
			if (isKeyOrAuthError && params.fallbackToDeterministicAgent !== false) {
				return await runDeterministicClinicalFallback(
					params,
					safeErrMsg,
					recordedToolCalls,
					activePlan,
					hasCompacted,
					currentSummary,
				);
			}

			if (
				turnErr instanceof AiByokKeyRequiredError ||
				turnErr instanceof AiQuotaExceededError ||
				turnErr instanceof AiQuotaOrganizationRequiredError ||
				turnErr instanceof AiPrivacyBlockedError
			) {
				onEvent?.({
					type: "error",
					error: safeErrMsg,
					code: turnErr.code,
				});
				throw turnErr;
			}

			onEvent?.({
				type: "error",
				error: safeErrMsg,
			});

			throw new Error(safeErrMsg);
		}
	}

	const restoredLoopText = privacySession
		? privacySession.restoreText(finalResponseText)
		: finalResponseText;
	finalResponseText = sanitizeClinicalAiOutput(stripReasoning(restoredLoopText));
	if (!finalResponseText.trim() && recordedToolCalls.length > 0) {
		finalResponseText = buildDeterministicActionReport(recordedToolCalls, {
			reason: finishReasonFallback ?? "empty_text",
			iterations: iteration,
			maxIterations,
			clinicTimezone: effectiveClinicTimezone,
		});
	}

	const loopEndTurnSummary = emitAndResolveTurnSummary(latestLlmTurnSummary);
	const finalUndoBatchId = hasRecordedUndoableMutation(recordedToolCalls)
		? effectiveUndoBatchId
		: undefined;
	emitHarnessEvent?.({
		type: "done",
		text: finalResponseText,
		toolCallsCount: recordedToolCalls.length,
		iterations: iteration,
		tokenUsage: lastRecordedUsage,
		compacted: hasCompacted,
		...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
		plan: activePlan,
		...(loopEndTurnSummary ? { turnSummary: loopEndTurnSummary } : {}),
		...(finalUndoBatchId ? { undoBatchId: finalUndoBatchId } : {}),
	});

	return {
		text: finalResponseText,
		toolCalls: recordedToolCalls,
		iterations: iteration,
		undoBatchId: effectiveUndoBatchId,
		compacted: hasCompacted,
		...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
		summary: currentSummary || undefined,
		...(loopEndTurnSummary ? { turnSummary: loopEndTurnSummary } : {}),
		tokenUsage: lastRecordedUsage,
		plan: activePlan,
		...(suggestedCrmDomains ? { suggestedCrmDomains } : {}),
	};
}
