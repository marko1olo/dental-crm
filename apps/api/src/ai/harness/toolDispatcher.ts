/**
 * toolDispatcher.ts — Tool Invocation, Two-Phase Confirmation Guard & Stuck Sentinel
 */

import type { AgentStepOutcome, TaskPlan } from "@dental/shared";
import type { AgentRouterToolCall } from "../agentRouterClient.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { evaluateAgentHooks } from "../c1c4/rulesAndHooksService.js";
import {
	isSessionUntrustedTainted,
	isTaintLockedToolAction,
} from "../c1c4/untrustedDataGuard.js";
import { safeParseToolArguments } from "../agentRouterClient.js";

const logger = createApiLogger("toolDispatcher");
import {
	type DentalToolContext,
	dentalToolsRegistry,
	executeDentalTool,
	getDentalToolEntry,
	getToolDescriptionRu,
	isDestructiveDentalTool,
	isHardLockedDentalTool,
	normalizeToolName,
} from "../dentalTools.js";
import { redactPreviewPii, validateAndFormatToolCall } from "./resilience/index.js";
import { findCrmActionSpec } from "./discovery/domainCatalog.js";
import type { AiPrivacyMode } from "../privacy/aiPrivacyFirewall.js";
import type { GoogleDecisionsClient } from "../router/googleDecisionsClient.js";
import {
	isSanityCheckCandidateTool,
	verifyToolMutationMatchesIntentWithDecisions,
} from "../router/mutationIntentGuard.js";
import type { AgentHarnessEvent, GranularAgentPermissions } from "./harnessTypes.js";
import {
	buildAgentStepOutcome,
	buildFallbackNarrationRu,
	extractAndStripReasonRu,
} from "./stepOutcomeBuilder.js";

function isTaskPlan(value: unknown): value is TaskPlan {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof Reflect.get(value, "taskId") === "string" &&
		typeof Reflect.get(value, "goal") === "string" &&
		Array.isArray(Reflect.get(value, "items")) &&
		typeof Reflect.get(value, "createdAt") === "number" &&
		typeof Reflect.get(value, "updatedAt") === "number"
	);
}

const DESKTOP_IO_TOOLS = new Set([
	"read_clinical_file",
	"read_local_clinical_file",
	"write_clinical_file",
	"replace_file_content",
	"search_workstation_files",
	"list_patient_study_directory",
	"open_patient_dropzone_folder",
	"run_workstation_command",
	"manage_task",
	"schedule",
	"launch_workstation_app",
	"capture_workstation_screen",
	"call_local_mcp_tool",
	"list_local_mcp_tools",
	"read_local_mcp_resource",
	"desktop_windows",
	"desktop_clipboard",
	"desktop_input",
	"desktop_ui_tree",
	"desktop_processes",
	"desktop_system_status",
	"migration_discover_sources",
]);

/**
 * High-impact tools that ALWAYS require 2-phase explicit doctor confirmation,
 * overriding `autonomous`, `granularPermissions`, and local desktop flags.
 * Routine clinical writes (appointments, treatment records, invoice drafts, follow-up tasks,
 * print documents) and granular workstation actions are handled by trustLevel / granularPermissions.
 */
export const HARD_LOCK_TOOLS: ReadonlySet<string> = new Set([
	"run_workstation_command",
	"call_local_mcp_tool",
	"configure_clinic_setup",
	"import_clinic_data_file",
	"migration_commit_bundle",
	"migration_delta_cutover",
	"apply_clinic_settings_batch",
	"rollback_clinic_settings_batch",
	"manage_pricelist_ui_and_templates_tool",
	"manage_loyalty_abonements_tool",
	"manage_autopilot_sequences_tool",
	"manage_staff_and_rbac_tool",
	"request_secret_input",
	"run_skill_script",
	"upsert_agent_skill",
	"propose_agent_rule",
	"manage_agent_hooks",
	"call_mcp_tool",
	"register_or_test_mcp_server",
]);

const REGISTERED_TOOL_NAMES: readonly string[] = Object.freeze(
	dentalToolsRegistry.map((entry) => entry.name),
);

/**
 * Action-level HARD_LOCK pairs (`domain.action`) for the 9 full-CRM multiplexers (08S P0 H-03).
 * High-impact financial, legal, irreversible, outbound, or settings mutations ALWAYS require
 * explicit 2-phase confirmation even under `trustLevel: "autonomous"`.
 */
export const HARD_LOCK_MULTIPLEXER_ACTIONS: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
	manage_patient: new Set(["merge_duplicates", "convert_lead", "delete_draft", "bulk_assign_leads", "link_family"]),
	manage_treatment_plans: new Set(["update_plan_status", "delete_item", "apply_bundle", "link_plan_invoice"]),
	manage_billing_and_cashbox: new Set([
		"open_shift",
		"record_payment",
		"refund_payment",
		"close_shift",
		"record_expense",
		"apply_discount",
		"issue_invoice",
		"void_invoice",
	]),
	manage_documents_and_consents: new Set([
		"issue_document",
		"void_document",
		"upsert_template",
		"create_warranty_passport",
	]),
	manage_inventory_and_lab: new Set([
		"receive_batch",
		"writeoff_bom_batch",
		"storno",
		"create_lab_order",
		"update_lab_order_status",
		"cancel_lab_order",
		"pay_order",
		"create_purchase_order",
		"log_autoclave_batch",
	]),
	manage_clinical_specialties: new Set([
		"close_perio_snapshot",
		"sign_diary",
		"create_implant_passport",
	]),
	manage_staff_and_analytics: new Set([
		"send_staff_chat_message",
		"accrue_payroll",
		"payout_payroll",
		"upsert_shift_roster",
		"create_staff_member",
		"deactivate_staff_member",
	]),
	manage_communications: new Set([
		"upsert_template",
		"queue_message",
		"create_campaign",
		"bind_unmatched_imaging",
		"delete_study",
	]),
	manage_clinic_settings_and_catalog: new Set([
		"upsert_service",
		"update_service_price",
		"update_clinic_capabilities",
		"update_discount_rules",
		"block_day",
		"backup_restore",
		"upsert_chair",
		"deactivate_chair",
	]),
});

export function isHardLockedMultiplexerAction(canonicalToolName: string, args: unknown): boolean {
	const set = HARD_LOCK_MULTIPLEXER_ACTIONS[canonicalToolName];
	if (!set || !args || typeof args !== "object" || Array.isArray(args)) {
		return false;
	}
	const rawAction = Reflect.get(args, "action");
	const action = typeof rawAction === "string" ? rawAction.trim().toLowerCase() : "";
	if (set.has(action)) return true;
	if (canonicalToolName === "manage_patient" && action === "update") {
		const rawStatus = Reflect.get(args, "status");
		const status = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
		if (status === "archived" || status === "deceased") {
			return true;
		}
	}
	return false;
}

export interface ToolDispatchResult {
	toolName: string;
	parsedArgs: Record<string, unknown>;
	result: unknown;
	narrationRu?: string | undefined;
	stepOutcome?: AgentStepOutcome | undefined;
	activePlan?: TaskPlan | undefined;
	isConfirmationRequired?: boolean | undefined;
}

export interface ToolMutationIntentGuardOptions {
	readonly enabled?: boolean | undefined;
	readonly lastUserUtterance?: string | undefined;
	readonly previousUserUtterance?: string | undefined;
	readonly activePatientName?: string | null | undefined;
	readonly decisionsClient?: GoogleDecisionsClient | undefined;
	readonly enableDecisionsPreGate?: boolean | undefined;
	readonly privacyMode?: AiPrivacyMode | undefined;
	readonly signal?: AbortSignal | undefined;
	readonly mismatchThreshold?: number | undefined;
	readonly timeoutMs?: number | undefined;
}

export class ToolDispatcher {
	private consecutiveFailures = 0;
	private lastFailedToolName = "";

	constructor(
		private readonly effectiveToolContext: DentalToolContext,
		private readonly requireConfirmationForDestructive = false,
		private readonly onEvent?: ((event: AgentHarnessEvent) => void | Promise<void>) | undefined,
		private readonly trustLevel: "confirm_all" | "balanced" | "autonomous" | "cautious" | "supervised" = "balanced",
		private readonly granularPermissions?: GranularAgentPermissions | undefined,
		private readonly autoApplyDraftClinicalSteps = false,
		private readonly mutationIntentGuard?: ToolMutationIntentGuardOptions | undefined,
	) {}

	/**
	 * Dispatches a single tool call with safety guards and stuck detection.
	 */
	async dispatchToolCall(
		call: AgentRouterToolCall,
		currentPlan?: TaskPlan,
	): Promise<ToolDispatchResult> {
		const startedAt = Date.now();
		const toolName = call.function.name;
		const canonicalToolName = normalizeToolName(toolName);
		const rawArgsInput = call.function.arguments;
		const rawLooseArgs = safeParseToolArguments<Record<string, unknown>>(call) || {};
		const { cleanArgs: looseParsedArgs, reasonRu: looseReasonRu } = extractAndStripReasonRu(
			rawLooseArgs,
			canonicalToolName,
		);

		const extractMeta = (argsObj: Record<string, unknown>) => {
			const domain =
				(canonicalToolName === "crm_call" || canonicalToolName === "crm_discover") &&
				typeof argsObj.domain === "string"
					? argsObj.domain.trim()
					: undefined;
			const action =
				typeof argsObj.action === "string" ? argsObj.action.trim() : undefined;
			return {
				...(domain ? { domain } : {}),
				...(action ? { action } : {}),
			};
		};

		const initialMeta = extractMeta(looseParsedArgs);
		let effectiveNarrationRu =
			looseReasonRu ??
			buildFallbackNarrationRu({
				toolName,
				...initialMeta,
				args: looseParsedArgs,
				clinicTimezone: this.effectiveToolContext.clinicTimezone,
			});

		const emitToolEnd = (
			result: unknown,
			argsObj: Record<string, unknown>,
			isConfirmationRequired = false,
		): AgentStepOutcome => {
			const durationMs = Math.max(0, Date.now() - startedAt);
			const meta = extractMeta(argsObj);
			const rec = isPlainRecord(result) ? result : undefined;
			const ok = !(
				rec?.success === false ||
				rec?.ok === false ||
				rec?.status === "failed" ||
				(typeof rec?.error === "string" && rec.error.length > 0)
			);
			const stepOutcome = buildAgentStepOutcome({
				toolName,
				...meta,
				args: argsObj,
				result,
				clinicTimezone: this.effectiveToolContext.clinicTimezone,
				isConfirmationRequired,
			});
			const rawSummary =
				typeof rec?.summaryRu === "string" && rec.summaryRu.trim()
					? rec.summaryRu.trim()
					: typeof rec?.message === "string" && rec.message.trim()
						? rec.message.trim()
						: typeof rec?.error === "string" && rec.error.trim()
							? rec.error.trim()
							: stepOutcome.whatDoneRu;
			const sanitizedSummary = rawSummary
				? redactPreviewPii(rawSummary.replace(/\s+/g, " ").trim(), 200)
				: undefined;
			const summaryRu =
				sanitizedSummary && sanitizedSummary.length > 200
					? `${sanitizedSummary.slice(0, 197)}...`
					: sanitizedSummary;
			const uiSyncHint =
				typeof rec?.uiSyncHint === "string" && rec.uiSyncHint.trim()
					? rec.uiSyncHint.trim()
					: meta.domain;
			this.onEvent?.({
				type: "tool_end",
				tool: toolName,
				toolName,
				...meta,
				args: argsObj,
				ok,
				durationMs,
				...(summaryRu ? { summaryRu } : {}),
				stepOutcome,
				...(uiSyncHint ? { uiSyncHint } : {}),
				result,
				callId: call.id,
			});
			return stepOutcome;
		};

		this.onEvent?.({
			type: "tool_start",
			tool: toolName,
			toolName,
			...initialMeta,
			...(effectiveNarrationRu ? { narrationRu: effectiveNarrationRu } : {}),
			args: looseParsedArgs,
			callId: call.id,
		});

		// 1. Desktop I/O Guard for non-desktop runtimes (web_browser / android_capacitor)
		const isDesktopIoTool = DESKTOP_IO_TOOLS.has(canonicalToolName);
		const effectiveRuntimeMode = this.effectiveToolContext.runtimeMode || "web_browser";
		const isNonDesktopMode =
			effectiveRuntimeMode === "web_browser" ||
			effectiveRuntimeMode === "android_capacitor";

		if (isNonDesktopMode && isDesktopIoTool) {
			const isAndroid = effectiveRuntimeMode === "android_capacitor";
			const friendlyMessage = isAndroid
				? "Файловые операции на локальном диске ПК и запуск программ Windows недоступны на устройстве Android. В мобильном приложении доступны медкарта, одонтограмма, расписание и прейскурант."
				: "Файловые операции на локальном диске и команды ПК доступны в нативной Desktop-версии DENTE (.exe). В веб-браузере доступны функции электронной медкарты, одонтограммы, расписания и прейскуранта.";
			const desktopDeniedResult = {
				success: false,
				code: "DESKTOP_DENIED",
				error: friendlyMessage,
				message: friendlyMessage,
				availableInWeb: false,
				availableInAndroid: false,
				recoverable: true,
			};

			const stepOutcome = emitToolEnd(desktopDeniedResult, looseParsedArgs);

			return {
				toolName,
				parsedArgs: looseParsedArgs,
				result: desktopDeniedResult,
				narrationRu: effectiveNarrationRu,
				stepOutcome,
				activePlan: currentPlan,
				isConfirmationRequired: false,
			};
		}

		// 2. Strict JSON syntax & known tool validation before guards/execution
		const syntaxCheck = validateAndFormatToolCall({
			toolName: canonicalToolName,
			rawArguments: rawArgsInput,
			knownTools: REGISTERED_TOOL_NAMES,
		});
		if (!syntaxCheck.ok) {
			this.consecutiveFailures++;
			this.lastFailedToolName = toolName;
			const stepOutcome = emitToolEnd(syntaxCheck.rejection, looseParsedArgs);
			return {
				toolName,
				parsedArgs: {},
				result: syntaxCheck.rejection,
				narrationRu: effectiveNarrationRu,
				stepOutcome,
				activePlan: currentPlan,
				isConfirmationRequired: false,
			};
		}
		// Strip narration-only `reason_ru` BEFORE `.strict()` Zod schema validation & tool execution (08S §13)
		const { cleanArgs: strippedSyntaxArgs, reasonRu: strictReasonRu } = extractAndStripReasonRu(
			syntaxCheck.args,
			canonicalToolName,
		);
		if (strictReasonRu) {
			effectiveNarrationRu = strictReasonRu;
		}
		const rawExplicitConfirmedFalse = strippedSyntaxArgs.confirmed === false;
		const parsedArgs: Record<string, unknown> = strippedSyntaxArgs;

		// 3. Two-phase execution guard based on Trust Level & Fine-Grained Permissions
		let isAutoApprovedByGranular = false;
		if (this.granularPermissions) {
			if (
				this.granularPermissions.autoApproveFileReads &&
				([
					"search_workstation_files",
					"read_clinical_file",
					"read_local_clinical_file",
					"list_patient_study_directory",
					"open_patient_dropzone_folder",
					"desktop_system_status",
				].includes(canonicalToolName) ||
					(canonicalToolName === "desktop_clipboard" &&
						(parsedArgs.action === "read_text" || parsedArgs.action === "read_image")))
			) {
				isAutoApprovedByGranular = true;
			} else if (
				this.granularPermissions.autoApproveFileWrites &&
				(["write_clinical_file", "replace_file_content"].includes(canonicalToolName) ||
					(canonicalToolName === "desktop_clipboard" &&
						(parsedArgs.action === "write_text" || parsedArgs.action === "write_image")))
			) {
				isAutoApprovedByGranular = true;
			} else if (
				this.granularPermissions.autoApproveClinicalMutations &&
				[
					"update_tooth_status",
					"record_treatment",
					"generate_clinical_protocol_entry",
					"generate_clinical_protocol",
				].includes(canonicalToolName)
			) {
				isAutoApprovedByGranular = true;
			} else if (
				this.granularPermissions.autoApproveFinancialDrafts &&
				canonicalToolName === "create_invoice_draft"
			) {
				isAutoApprovedByGranular = true;
			} else if (
				this.granularPermissions.autoApproveExternalSoftware &&
				["launch_workstation_app", "desktop_windows", "desktop_input", "desktop_ui_tree"].includes(
					canonicalToolName,
				)
			) {
				isAutoApprovedByGranular = true;
			}
		}

		const crmSpec =
			canonicalToolName === "crm_call" &&
			typeof parsedArgs.domain === "string" &&
			typeof parsedArgs.action === "string"
				? findCrmActionSpec(parsedArgs.domain, parsedArgs.action)
				: undefined;
		const isAppointmentCancel =
			canonicalToolName === "update_appointment_status_or_reschedule" &&
			typeof parsedArgs.status === "string" &&
			parsedArgs.status.trim().toLowerCase() === "cancelled";
		const isDestructive =
			crmSpec !== undefined
				? crmSpec.riskLevel !== "read"
				: isDestructiveDentalTool(canonicalToolName, parsedArgs);
		const isHardLocked =
			HARD_LOCK_TOOLS.has(canonicalToolName) ||
			isHardLockedMultiplexerAction(canonicalToolName, parsedArgs) ||
			isHardLockedDentalTool(canonicalToolName, parsedArgs) ||
			isAppointmentCancel ||
			crmSpec?.riskLevel === "hard_lock";
		const isTaintedByUntrustedData =
			this.effectiveToolContext.untrustedDataTainted === true ||
			isSessionUntrustedTainted(this.effectiveToolContext.copilotSessionId);
		const isTaintLocked =
			isTaintedByUntrustedData &&
			(crmSpec !== undefined
				? crmSpec.taintLocked
				: isTaintLockedToolAction(canonicalToolName, parsedArgs) || isDestructive);
		if (isHardLocked || isTaintLocked) {
			// LLM must NEVER self-confirm hard_lock / taintLocked mutations; only human confirmAction may inject confirmed:true.
			delete parsedArgs.confirmed;
			if (canonicalToolName === "crm_call" && isPlainRecord(parsedArgs.args)) {
				delete parsedArgs.args.confirmed;
			}
		}
		const isCautious = this.trustLevel === "confirm_all" || this.trustLevel === "cautious";
		const isAutonomous = this.trustLevel === "autonomous";
		const rawToothState =
			canonicalToolName === "update_tooth_status" &&
			typeof parsedArgs.state === "string"
				? parsedArgs.state.trim().toLowerCase()
				: "";
		const isToothExtractionOrRemoval =
			canonicalToolName === "update_tooth_status" &&
			(rawToothState === "missing" ||
				rawToothState === "extracted" ||
				rawToothState === "extraction" ||
				rawToothState === "removed");
		const rawPlanAction =
			canonicalToolName === "manage_treatment_plans" &&
			typeof parsedArgs.action === "string"
				? parsedArgs.action.trim().toLowerCase()
				: "";
		const isBalancedReversibleDraft =
			!this.requireConfirmationForDestructive &&
			!isCautious &&
			!isHardLocked &&
			!isTaintLocked &&
			!isToothExtractionOrRemoval &&
			!isAppointmentCancel &&
			(canonicalToolName === "update_tooth_status" ||
				canonicalToolName === "generate_clinical_protocol_entry" ||
				canonicalToolName === "generate_clinical_protocol" ||
				canonicalToolName === "create_invoice_draft" ||
				(canonicalToolName === "manage_treatment_plans" &&
					(rawPlanAction === "create_plan" ||
						rawPlanAction === "add_stage" ||
						rawPlanAction === "add_item")));
		const isLazyDoctorDraftStep =
			this.autoApplyDraftClinicalSteps &&
			!this.requireConfirmationForDestructive &&
			!isCautious &&
			!isHardLocked &&
			!isToothExtractionOrRemoval &&
			[
				"update_tooth_status",
				"generate_clinical_protocol_entry",
				"generate_clinical_protocol",
			].includes(canonicalToolName);
		const needsConfirmation =
			isHardLocked || isTaintLocked || isToothExtractionOrRemoval
				? true
				: isAutoApprovedByGranular
					? false
					: isCautious
						? true
						: isAutonomous
							? false
							: isBalancedReversibleDraft || isLazyDoctorDraftStep
								? false
								: isAppointmentCancel || this.requireConfirmationForDestructive || isDestructive;

		if (needsConfirmation) {
			const descRu = getToolDescriptionRu(toolName);
			this.onEvent?.({
				type: "confirmation_required",
				tool: toolName,
				args: parsedArgs,
				callId: call.id,
				descriptionRu: descRu,
			});

			const pendingResult = {
				status: "confirmation_required",
				code: isTaintLocked ? "TAINT_LOCKED" : "CONFIRMATION_REQUIRED",
				taintLocked: isTaintLocked,
				destructive: true,
				message: isTaintLocked
					? `Действие '${descRu}' требует ручного подтверждения врача после чтения внешних данных.`
					: `Действие '${descRu}' требует подтверждения врача.`,
				args: parsedArgs,
			};

			const stepOutcome = emitToolEnd(pendingResult, parsedArgs, true);

			return {
				toolName,
				parsedArgs,
				result: pendingResult,
				narrationRu: effectiveNarrationRu,
				stepOutcome,
				activePlan: currentPlan,
				isConfirmationRequired: true,
			};
		}

		// 4. Schema-level validation before hooks & execution
		const toolEntry = getDentalToolEntry(canonicalToolName);
		const schemaCheck = validateAndFormatToolCall({
			toolName: canonicalToolName,
			rawArguments: parsedArgs,
			schema: toolEntry?.schema,
		});
		if (!schemaCheck.ok) {
			this.consecutiveFailures++;
			this.lastFailedToolName = toolName;
			const stepOutcome = emitToolEnd(schemaCheck.rejection, parsedArgs);
			return {
				toolName,
				parsedArgs,
				result: schemaCheck.rejection,
				narrationRu: effectiveNarrationRu,
				stepOutcome,
				activePlan: currentPlan,
				isConfirmationRequired: false,
			};
		}
		const executionArgs: Record<string, unknown> = { ...schemaCheck.args };
		// When the dispatcher explicitly authorizes execution (autonomous / granular / allowed policy)
		// and the model did not pass confirmed: false, override schema defaults like default(false).
		if (
			!rawExplicitConfirmedFalse &&
			(isAutonomous ||
				isAutoApprovedByGranular ||
				isBalancedReversibleDraft ||
				isLazyDoctorDraftStep ||
				!isDestructive) &&
			"confirmed" in executionArgs &&
			executionArgs.confirmed === false
		) {
			executionArgs.confirmed = true;
		}

		// 4.5. Fast fail-open Decisions API sanity check before hallucination-prone mutations (08S §6.1 slot #3).
		// Does NOT replace RBAC or HARD_LOCK; asks human confirmation only on high-confidence factual mismatch
		// (tooth number, patient, monetary amount, or date/time). Human confirms via POST /api/agent/confirm (8e).
		if (
			this.mutationIntentGuard?.enabled === true &&
			this.mutationIntentGuard.lastUserUtterance &&
			isSanityCheckCandidateTool(canonicalToolName, executionArgs)
		) {
			try {
				const sanityCheck = await verifyToolMutationMatchesIntentWithDecisions(
					{
						toolName: canonicalToolName,
						args: executionArgs,
						lastUserUtterance: this.mutationIntentGuard.lastUserUtterance,
						previousUserUtterance: this.mutationIntentGuard.previousUserUtterance ?? null,
						activeTooth: this.effectiveToolContext.activeTooth ?? null,
						activePatientId: this.effectiveToolContext.patientId ?? null,
						activePatientName: this.mutationIntentGuard.activePatientName ?? null,
						activeView: this.effectiveToolContext.uiContext?.view ?? null,
						clinicTimezone: this.effectiveToolContext.clinicTimezone ?? null,
					},
					{
						client: this.mutationIntentGuard.decisionsClient,
						enableDecisionsPreGate: this.mutationIntentGuard.enableDecisionsPreGate,
						privacyMode: this.mutationIntentGuard.privacyMode,
						signal: this.mutationIntentGuard.signal,
						mismatchThreshold: this.mutationIntentGuard.mismatchThreshold,
						timeoutMs: this.mutationIntentGuard.timeoutMs,
					},
				);
				if (sanityCheck.mismatchDetected) {
					const descRu = getToolDescriptionRu(toolName);
					const pendingArgs: Record<string, unknown> = { ...executionArgs };
					delete pendingArgs.confirmed;
					const warningMessage =
						sanityCheck.reasonRu ??
						`Проверьте параметры действия «${descRu}» перед сохранением.`;
					this.onEvent?.({
						type: "confirmation_required",
						tool: toolName,
						args: pendingArgs,
						callId: call.id,
						descriptionRu: warningMessage,
					});
					const mismatchResult = {
						status: "confirmation_required",
						code: "INTENT_MISMATCH_CONFIRMATION_REQUIRED",
						intentMismatch: true,
						mismatchKind: sanityCheck.mismatchKind,
						mismatchProbability: sanityCheck.mismatchProbability,
						destructive: true,
						message: warningMessage,
						args: pendingArgs,
					};
					const stepOutcome = emitToolEnd(mismatchResult, pendingArgs, true);
					return {
						toolName,
						parsedArgs: pendingArgs,
						result: mismatchResult,
						narrationRu: effectiveNarrationRu,
						stepOutcome,
						activePlan: currentPlan,
						isConfirmationRequired: true,
					};
				}
			} catch (sanityErr: unknown) {
				logger.warn(
					{ err: safeLogError(sanityErr), toolName: canonicalToolName },
					"[ToolDispatcher] Mutation intent sanity check failed; continuing fail-open",
				);
			}
		}

		// 2. Pre-tool lifecycle hooks (MINE-09 depth guard <= 1)
		const hasValidOrgUuid =
			typeof this.effectiveToolContext.organizationId === "string" &&
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
				this.effectiveToolContext.organizationId,
			);
		if (hasValidOrgUuid) {
			try {
				const hookOutcome = await evaluateAgentHooks({
					organizationId: this.effectiveToolContext.organizationId,
					hookEvent: "pre_tool_call",
					targetToolOrTopic: canonicalToolName,
					currentDepth: this.effectiveToolContext.hookExecutionDepth ?? 0,
				});
				if (hookOutcome.blocked) {
					const blockedRes = {
						success: false,
						code: "HOOK_BLOCKED",
						error:
							hookOutcome.blockReason ??
							"Действие заблокировано правилом клиники.",
						message:
							hookOutcome.blockReason ??
							"Действие заблокировано правилом клиники.",
					};
					const stepOutcome = emitToolEnd(blockedRes, parsedArgs);
					return {
						toolName,
						parsedArgs,
						result: blockedRes,
						narrationRu: effectiveNarrationRu,
						stepOutcome,
						activePlan: currentPlan,
						isConfirmationRequired: false,
					};
				}
			} catch (hookErr: unknown) {
				logger.warn(
					{ err: safeLogError(hookErr), toolName: canonicalToolName },
					"[ToolDispatcher] Pre-tool hook lookup failed",
				);
			}
		}

		// 5. Tool Execution
		let toolResult: unknown;
		try {
			toolResult = await executeDentalTool(
				toolName,
				executionArgs,
				this.effectiveToolContext,
			);
		} catch (toolExecErr) {
			const msg =
				toolExecErr instanceof Error
					? toolExecErr.message
					: String(toolExecErr);
			toolResult = {
				success: false,
				code: "TOOL_EXECUTION_FAILED",
				error: "ToolExecutionFailed",
				message: msg,
				recoverable: true,
			};
		}

		// 3. Stuck detection / Repetitive tool failure sentinel
		const isFailed = Boolean(
			toolResult &&
				typeof toolResult === "object" &&
				(Reflect.get(toolResult, "success") === false ||
					Boolean(Reflect.get(toolResult, "error")) ||
					Reflect.get(toolResult, "status") === "failed"),
		);

		if (isFailed) {
			this.consecutiveFailures++;
			this.lastFailedToolName = toolName;
			if (this.consecutiveFailures >= 2) {
				const warningMsg = `[STUCK_DETECTION] Повторный сбой инструмента '${toolName}' (${this.consecutiveFailures} раз подряд). Категорически запрещено повторять аналогичный вызов с теми же аргументами. Смените стратегию или обратитесь к врачу.`;
				if (typeof toolResult === "object" && toolResult !== null) {
					Reflect.set(toolResult, "stuckDetectionWarning", warningMsg);
				}
			}
		} else {
			this.consecutiveFailures = 0;
			this.lastFailedToolName = "";
		}

		// 4. Task plan synchronization
		let updatedPlan = currentPlan;
		if (
			canonicalToolName === "manage_task_plan" &&
			toolResult &&
			typeof toolResult === "object"
		) {
			const maybePlan = Reflect.get(toolResult, "plan");
			if (isTaskPlan(maybePlan)) {
				updatedPlan = maybePlan;
				this.onEvent?.({
					type: "plan_updated",
					plan: updatedPlan,
				});
			}
		}

		const stepOutcome = emitToolEnd(toolResult, parsedArgs);

		return {
			toolName,
			parsedArgs,
			result: toolResult,
			narrationRu: effectiveNarrationRu,
			stepOutcome,
			activePlan: updatedPlan,
			isConfirmationRequired: false,
		};
	}
}
