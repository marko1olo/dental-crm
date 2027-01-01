/**
 * sessionInit.ts — Harness session initialization: context normalization,
 * Zone-1 C1-C4 index, KV-cache split prompt, initial/manual `/compact` compaction,
 * ToolDispatcher, DoomLoopDetector, and shared `HarnessLoopState`.
 */

import { randomUUID } from "node:crypto";
import { type AgentStepOutcome, type AgentTurnSummary, type TaskPlan, resolveValidIanaTimeZone } from "@dental/shared";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { buildC1C4Zone1IndexSection } from "../../c1c4/zone1PromptInjector.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterClient,
	agentRouterClient,
} from "../../agentRouterClient.js";
import type { AgentRuntimeMode, DentalToolContext } from "../../dentalTools.js";
import {
	type AgentHarnessEvent,
	type AgentHarnessParams,
	type AgentHarnessResult,
	type AgentHarnessTokenUsage,
	MAX_REACT_ITERATIONS,
} from "../harnessTypes.js";
import {
	CRM_DOMAINS,
	CRM_DOMAIN_IDS,
	type CrmDomainId,
	buildCompactStaticPrefix,
	type getFrozenCoreTools,
	measurePrefixBudget,
} from "../discovery/index.js";
import {
	type CompactionTier,
	DoomLoopDetector,
	injectInitialSummaryIfNeeded,
	isManualCompactCommand,
} from "../resilience/index.js";
import { buildAgentDynamicContext } from "../systemPromptBuilder.js";
import { ToolDispatcher } from "../toolDispatcher.js";
import { routeClinicalTask } from "../../clinicalModelRouter.js";
import { isDecisionsPreGateEnabled } from "../../router/decisionsWorkflows.js";
import { type AiPrivacyMode, type AiPrivacySession, getActiveAiPrivacyContext } from "../../privacy/index.js";
import type { DeterministicReportReason, RecordedHarnessToolCall } from "./toolClassificationAndReporting.js";
import {
	createHarnessPrivacySession,
	createPrivacyAwareEventEmitter,
	injectDynamicContextIntoLastUser,
	runContextCompactionPass,
	scrubChatMessageWithSession,
} from "./privacyAndContextSupport.js";

const logger = createApiLogger("sessionLifecycle");

export interface HarnessLoopState {
	readonly params: AgentHarnessParams;
	readonly runtimeMode: AgentRuntimeMode;
	readonly interactionMode: "agent" | "chat";
	readonly client: AgentRouterClient;
	readonly maxIterations: number;
	readonly signal: AbortSignal | undefined;
	readonly effectiveUndoBatchId: string;
	readonly effectiveClinicTimezone: string;
	readonly effectiveToolContext: DentalToolContext;
	readonly privacySession: AiPrivacySession | null;
	readonly effectiveMessages: AgentRouterChatMessage[];
	readonly leadingSystemCount: number;
	readonly initialRoutingModel: string | undefined;
	readonly frozenToolsTokenOverhead: number;
	readonly emitHarnessEvent: ((event: AgentHarnessEvent) => void) | undefined;
	readonly lastUserUtterance: string;
	readonly shouldRunDecisionsWorkflows: boolean;
	readonly activePrivacyMode: AiPrivacyMode | undefined;
	readonly availableDomainsForSuggestion: readonly CrmDomainId[];
	readonly toolDispatcher: ToolDispatcher;
	readonly doomDetector: DoomLoopDetector;
	readonly recordedToolCalls: RecordedHarnessToolCall[];
	readonly recordedStepOutcomes: AgentStepOutcome[];
	readonly seenConfirmationCalls: Set<string>;
	readonly budgetSkippedModels: Set<string>;

	activePlan: TaskPlan | undefined;
	history: AgentRouterChatMessage[];
	hasCompacted: boolean;
	lastCompactionTier: CompactionTier | undefined;
	currentSummary: string;
	cumulativePromptTokens: number;
	cumulativeCompletionTokens: number;
	cumulativeCachedPromptTokens: number;
	sawProviderCacheTelemetry: boolean;
	lastTurnPromptTokens: number;
	lastRecordedUsage: AgentHarnessTokenUsage | undefined;
	latestLlmTurnSummary: AgentTurnSummary | null;
	iteration: number;
	previousRoutingModel: string | null;
	frozenRunTools: ReturnType<typeof getFrozenCoreTools> | undefined;
	domainHintInjected: boolean;
	suggestedCrmDomains: readonly CrmDomainId[] | undefined;
	finalResponseText: string;
	malformedNativeRetried: boolean;
	lengthRetried: boolean;
	overflowRetried: boolean;
	budgetFailoverCount: number;
	finishReasonFallback: DeterministicReportReason | null;
}

export type InitialHarnessSessionOutcome =
	| { readonly kind: "early_return"; readonly result: AgentHarnessResult }
	| { readonly kind: "ready"; readonly state: HarnessLoopState };

export async function initializeHarnessSession(
	params: AgentHarnessParams,
): Promise<InitialHarnessSessionOutcome> {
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

	const activePlan: TaskPlan | undefined = initialPlan;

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
	// Dynamic patient/visit/notation/locale/C1-C4 context is injected as <turn_context> into the last user message (never a 2nd system message).
	const frozenStaticPrefix = buildCompactStaticPrefix(runtimeMode);
	const rawDynamicContext = buildAgentDynamicContext(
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
		? privacySession.sanitizeText(rawDynamicContext)
		: rawDynamicContext;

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

	const emitHarnessEvent = createPrivacyAwareEventEmitter(onEvent, privacySession);

	const isSlashCompactOnly = isManualCompactCommand(effectiveMessages);
	const isManualCompact = params.forceCompact === true || isSlashCompactOnly;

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

		// Explicit `/compact` command returns an immediate report without wasting an extra LLM chat turn
		if (isSlashCompactOnly) {
			const sessionLocale = effectiveToolContext.responseLocale?.trim() || undefined;
			const formattedTokensSaved = new Intl.NumberFormat(sessionLocale).format(
				manualCompact.tokensSaved,
			);
			const compactReportText = manualCompact.compacted
				? `Диалог сжат: сохранены зубы FDI, суммы, план и открытые шаги (сэкономлено ${formattedTokensSaved} токенов, заполнение окна ${manualCompact.contextFillPct}%).`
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
				kind: "early_return",
				result: {
					text: compactReportText,
					toolCalls: [],
					iterations: 0,
					undoBatchId: effectiveUndoBatchId,
					compacted: hasCompacted,
					...(lastCompactionTier ? { compactionTier: lastCompactionTier } : {}),
					summary: currentSummary || undefined,
					tokenUsage: usageForManual,
					plan: activePlan,
				},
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

	return {
		kind: "ready",
		state: {
			params,
			runtimeMode,
			interactionMode,
			client,
			maxIterations,
			signal,
			effectiveUndoBatchId,
			effectiveClinicTimezone,
			effectiveToolContext,
			privacySession,
			effectiveMessages,
			leadingSystemCount,
			initialRoutingModel,
			frozenToolsTokenOverhead,
			emitHarnessEvent,
			lastUserUtterance,
			shouldRunDecisionsWorkflows,
			activePrivacyMode,
			availableDomainsForSuggestion,
			toolDispatcher,
			doomDetector,
			recordedToolCalls: [],
			recordedStepOutcomes: [],
			seenConfirmationCalls: new Set<string>(),
			budgetSkippedModels: new Set<string>(),
			activePlan,
			history,
			hasCompacted,
			lastCompactionTier,
			currentSummary,
			cumulativePromptTokens: 0,
			cumulativeCompletionTokens: 0,
			cumulativeCachedPromptTokens: 0,
			sawProviderCacheTelemetry: false,
			lastTurnPromptTokens: 0,
			lastRecordedUsage: undefined,
			latestLlmTurnSummary: null,
			iteration: 0,
			previousRoutingModel: null,
			frozenRunTools: undefined,
			domainHintInjected: false,
			suggestedCrmDomains: undefined,
			finalResponseText: "",
			malformedNativeRetried: false,
			lengthRetried: false,
			overflowRetried: false,
			budgetFailoverCount: 0,
			finishReasonFallback: null,
		},
	};
}
