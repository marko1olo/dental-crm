/**
 * turnPreparation.ts — Per-iteration turn preparation: Decisions pre-gate & domain
 * pre-attach into `<turn_context>`, Tier-1/2 compaction, model-switch notice,
 * provider message sanitization, device-switch notice, and chat request params.
 */

import { createApiLogger, safeLogError } from "../../../observability/index.js";
import { markSessionUntrustedTainted } from "../../c1c4/untrustedDataGuard.js";
import {
	type AgentRouterChatMessage,
	type AgentRouterClient,
	DEFAULT_CHAIRSIDE_TIMEOUT_MS,
	DEFAULT_TIMEOUT_MS,
	agentRouterClient,
} from "../../agentRouterClient.js";
import { estimateConversationTokens, resolveEffectiveContextBudget } from "../../tokenCounter.js";
import {
	CRM_DOMAIN_ACTIONS,
	CRM_DOMAIN_META_BY_ID,
	type CrmDomainId,
	getFrozenCoreTools,
} from "../discovery/index.js";
import {
	runObservationMaskingWithHysteresis,
	sanitizeMessagesForProvider,
} from "../resilience/index.js";
import { routeClinicalTask } from "../../clinicalModelRouter.js";
import {
	evaluateTurnDecisionsPreGateAndDomains,
	isDecisionsPreGateEnabled,
} from "../../router/decisionsWorkflows.js";
import {
	appendNoteToLastUserTurnContext,
	buildDeviceSwitchContextNote,
	runContextCompactionPass,
} from "./privacyAndContextSupport.js";
import type { HarnessLoopState } from "./sessionInit.js";

const logger = createApiLogger("sessionLifecycle");

export interface PreparedTurnContext {
	readonly routing: ReturnType<typeof routeClinicalTask>;
	readonly turnBudget: ReturnType<typeof resolveEffectiveContextBudget>;
	readonly allowedToolNames: Set<string>;
	readonly sanitizedHistory: AgentRouterChatMessage[];
	readonly isStreamingRequested: boolean;
	readonly commonChatParams: Parameters<AgentRouterClient["createChatCompletion"]>[0];
}

export async function prepareHarnessTurn(
	state: HarnessLoopState,
	onActiveModelResolved: (model: string) => void,
): Promise<PreparedTurnContext> {
	const { params, runtimeMode, interactionMode, client, effectiveToolContext, signal } = state;

	const shouldUseDecisionsPreGate =
		state.iteration === 1 &&
		params.enableDecisionsPreGate !== false &&
		(params.decisionsClient !== undefined || params.client === undefined);
	const shouldSuggestDomains =
		state.shouldRunDecisionsWorkflows &&
		state.iteration === 1 &&
		interactionMode === "agent" &&
		!state.domainHintInjected &&
		state.lastUserUtterance.length >= 12;
	const isSkippedOrBannedModel = (m: string): boolean =>
		state.budgetSkippedModels.has(m) || agentRouterClient.isModelBanned(m);
	const baseRouting = routeClinicalTask({
		messages: state.effectiveMessages,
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
		state.lastUserUtterance.length >= 12;

	let routing = baseRouting;
	let promptInjectionSuspectedOnTurn = false;
	let domainSuggestion: Awaited<ReturnType<typeof evaluateTurnDecisionsPreGateAndDomains>>["domainSuggestion"] = null;

	if (includeMergedPreGate || shouldSuggestDomains) {
		try {
			const mergedDecisions = await evaluateTurnDecisionsPreGateAndDomains(
				state.lastUserUtterance,
				{
					includePreGate: includeMergedPreGate,
					includeDomainSuggestion: shouldSuggestDomains,
					availableDomains: state.availableDomainsForSuggestion,
					client: params.decisionsClient,
					privacyMode: state.activePrivacyMode,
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
						messages: state.effectiveMessages,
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
		state.domainHintInjected = true;
		state.suggestedCrmDomains = domainSuggestion.suggestedDomains;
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
		state.history = appendNoteToLastUserTurnContext(
			state.history,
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
	onActiveModelResolved(routing.model);

	const turnBudget = resolveEffectiveContextBudget({
		model: routing.model,
		contextLimitTokens: params.contextLimitTokens,
		compactThresholdTokens: params.compactThresholdTokens,
		toolsTokens: state.frozenToolsTokenOverhead,
	});

	if (params.enableAutoCompaction !== false) {
		const effectiveBeforeTurnTokens =
			estimateConversationTokens(state.history) +
			turnBudget.toolsTokens +
			turnBudget.outputReserveTokens;
		// Tier 1: Batch Observation Masking with KV-cache hysteresis (0 churn below threshold!)
		const maskedPass = runObservationMaskingWithHysteresis(
			state.history,
			state.leadingSystemCount,
			{
				workingContextBudget: turnBudget.workingContextBudget,
				effectivePromptTokens: effectiveBeforeTurnTokens,
				keepLastTurns: 4,
				maxUnmaskedToolChars: 800,
			},
		);
		if (maskedPass.triggered) {
			state.history = maskedPass.history;
			if (!state.lastCompactionTier) {
				state.lastCompactionTier = "observation_masking";
			}
		}
		if (state.iteration > 1) {
			const midCompact = await runContextCompactionPass(
				state.history,
				state.leadingSystemCount,
				state.currentSummary,
				params,
				{
					model: routing.model,
					toolsTokens: state.frozenToolsTokenOverhead,
					organizationId: effectiveToolContext.organizationId,
					userId: effectiveToolContext.userId ?? effectiveToolContext.doctorId,
				},
				state.privacySession,
				state.emitHarnessEvent,
			);
			if (midCompact.compacted) {
				state.hasCompacted = true;
				state.lastCompactionTier = midCompact.tier;
				state.history = midCompact.history;
				state.currentSummary = midCompact.summary;
			}
		}
	}

	if (
		state.iteration > 1 &&
		state.previousRoutingModel !== null &&
		routing.model !== state.previousRoutingModel
	) {
		const switchNotice = `Модель ${state.previousRoutingModel} временно недоступна (лимит провайдера). Автопереключение на резервную модель ${routing.model}.`;
		state.emitHarnessEvent?.({ type: "reasoning", text: switchNotice });
		if (interactionMode === "chat") {
			state.emitHarnessEvent?.({ type: "token", text: switchNotice });
		}
		logger.warn(
			{ previousModel: state.previousRoutingModel, newModel: routing.model },
			"Model switched between ReAct iterations after provider rate limit — reported to the doctor",
		);
	}
	state.previousRoutingModel = routing.model;

	const turnTools =
		interactionMode === "chat"
			? undefined
			: (state.frozenRunTools ??= getFrozenCoreTools(runtimeMode));
	const effectiveTurnTools =
		turnTools && turnTools.length > 0 ? [...turnTools] : undefined;

	// Guarantee strict tool_call pairing, PC->Mobile/Web tool-call folding & DeepSeek reasoning invariants
	const allowedToolNames =
		interactionMode === "chat"
			? new Set<string>()
			: new Set((effectiveTurnTools ?? []).map((t) => t.function.name));
	const sanitizedResult = sanitizeMessagesForProvider(state.history, {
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

	return {
		routing,
		turnBudget,
		allowedToolNames,
		sanitizedHistory,
		isStreamingRequested,
		commonChatParams,
	};
}
