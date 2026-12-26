/**
 * harnessTypes.ts — Event and parameter definitions for Autonomous Clinical Dental Agent Harness
 */

import type { AgentStepOutcome, AgentTurnSummary, TaskPlan } from "@dental/shared";
export type { AgentStepOutcome, AgentTurnSummary };
import type {
	AgentRouterChatMessage,
	AgentRouterClient,
	GoogleDecisionsClient,
} from "../agentRouterClient.js";
import type {
	AgentRuntimeMode,
	DentalToolContext,
} from "../dentalTools.js";
import type {
	CompactionTier,
	SummarizeWithLlmFn,
} from "./resilience/structuredCompactionEngine.js";
import type { CrmDomainId } from "./discovery/domainCatalog.js";

export const MAX_REACT_ITERATIONS = 14;

export interface AgentHarnessEventToken {
	type: "token";
	text: string;
}

export interface AgentHarnessEventReasoning {
	type: "reasoning";
	text: string;
}

export interface AgentHarnessEventStepNote {
	type: "step_note";
	text: string;
	iteration: number;
	replacesStreamedInterim?: boolean | undefined;
}

export interface AgentHarnessEventTurnSummary {
	type: "turn_summary";
	summary: AgentTurnSummary;
}

export interface AgentHarnessEventToolStart {
	type: "tool_start";
	tool: string;
	toolName?: string | undefined;
	domain?: string | undefined;
	action?: string | undefined;
	narrationRu?: string | undefined;
	args: Record<string, unknown>;
	callId: string;
}

export interface AgentHarnessEventToolEnd {
	type: "tool_end";
	tool: string;
	toolName?: string | undefined;
	domain?: string | undefined;
	action?: string | undefined;
	args?: Record<string, unknown> | undefined;
	ok?: boolean | undefined;
	durationMs?: number | undefined;
	summaryRu?: string | undefined;
	stepOutcome?: AgentStepOutcome | undefined;
	uiSyncHint?: string | undefined;
	result: unknown;
	callId: string;
}

export interface AgentHarnessEventConfirmationRequired {
	type: "confirmation_required";
	tool: string;
	args: Record<string, unknown>;
	callId: string;
	descriptionRu?: string;
}

export interface AgentHarnessEventCompactTriggered {
	type: "compact_triggered";
	beforeTokens: number;
	afterTokens: number;
	tokensSaved: number;
	prunedToolOutputsCount: number;
	compressedMessagesCount: number;
	summary: string;
	compactionTier?: CompactionTier | undefined;
	workingContextBudgetTokens?: number | undefined;
	contextFillPct?: number | undefined;
}

export interface AgentHarnessEventPlanUpdated {
	type: "plan_updated";
	plan: TaskPlan;
}

export interface AgentHarnessTokenUsage {
	promptTokens: number;
	completionTokens: number;
	totalTokens: number;
	cachedPromptTokens?: number | undefined;
	cacheHitPct?: number | undefined;
	estimatedPromptTokens?: number | undefined;
	lastTurnPromptTokens?: number | undefined;
	workingContextBudgetTokens?: number | undefined;
	contextFillPct?: number | undefined;
	compactionTier?: CompactionTier | undefined;
}

export interface AgentHarnessEventDone {
	type: "done";
	text: string;
	toolCallsCount: number;
	iterations: number;
	tokenUsage?: AgentHarnessTokenUsage | undefined;
	compacted?: boolean | undefined;
	compactionTier?: CompactionTier | undefined;
	plan?: TaskPlan | undefined;
	turnSummary?: AgentTurnSummary | undefined;
	undoBatchId?: string | undefined;
}

export interface AgentHarnessEventError {
	type: "error";
	error: string;
	code?: string;
}

export type AgentHarnessEvent =
	| AgentHarnessEventToken
	| AgentHarnessEventReasoning
	| AgentHarnessEventStepNote
	| AgentHarnessEventTurnSummary
	| AgentHarnessEventToolStart
	| AgentHarnessEventToolEnd
	| AgentHarnessEventConfirmationRequired
	| AgentHarnessEventCompactTriggered
	| AgentHarnessEventPlanUpdated
	| AgentHarnessEventDone
	| AgentHarnessEventError;

export interface GranularAgentPermissions {
	autoApproveFileReads?: boolean | undefined;
	autoApproveFileWrites?: boolean | undefined;
	autoApproveClinicalMutations?: boolean | undefined;
	autoApproveFinancialDrafts?: boolean | undefined;
	autoApproveExternalSoftware?: boolean | undefined;
}

export interface AgentHarnessParams {
	messages: AgentRouterChatMessage[];
	context: DentalToolContext;
	runtimeMode?: AgentRuntimeMode | undefined;
	interactionMode?: "agent" | "chat" | undefined;
	client?: AgentRouterClient | undefined;
	maxIterations?: number | undefined;
	stream?: boolean | undefined;
	requireConfirmationForDestructive?: boolean | undefined;
	onEvent?: ((event: AgentHarnessEvent) => void | Promise<void>) | undefined;
	signal?: AbortSignal | undefined;
	/** Флаг 152-ФЗ РФ и ст. 13 323-ФЗ: маскирование ПДн (телефоны, паспорта, СНИЛС) перед отправкой в LLM */
	maskPhiData?: boolean | undefined;
	// Auto-compaction & Sliding window options
	enableAutoCompaction?: boolean | undefined;
	/** Explicit manual compaction trigger (`/compact` command or API flag). */
	forceCompact?: boolean | undefined;
	/** Optional DI summarizer for Tier-2 structured clinical LLM compaction (defaults to Lite offload). */
	summarizeWithLlm?: SummarizeWithLlmFn | undefined;
	compactThresholdTokens?: number | undefined;
	slidingWindowRetainedTurns?: number | undefined;
	initialSummary?: string | undefined;
	initialPlan?: TaskPlan | undefined;
	// Multi-agent swarm role
	swarmRole?: "orchestrator" | "triage" | "odontogram_inquisitor" | "billing_sentinel" | "vision_specialist" | undefined;
	// Autonomy & trust level (Mandate 8e)
	trustLevel?: "cautious" | "supervised" | "autonomous" | "confirm_all" | "balanced" | undefined;
	granularPermissions?: GranularAgentPermissions | undefined;
	customInstructions?: string | undefined;
	memoryFacts?: string[] | undefined;
	doctorSpecialization?: string | undefined;
	speedMode?: "turbo" | "deep_reasoning" | undefined;
	timeoutMs?: number | undefined;
	activeTooth?: number | null | undefined;
	knownPiiNames?: readonly (string | null | undefined)[] | undefined;
	fallbackToDeterministicAgent?: boolean | undefined;
	modelRoutingMode?: "server_managed" | "custom_byok" | undefined;
	byokProvider?: string | undefined;
	byokApiKey?: string | undefined;
	byokModel?: string | undefined;
	byokBaseUrl?: string | undefined;
	sessionId?: string | undefined;
	temperature?: number | undefined;
	contextLimitTokens?: number | undefined;
	showTypingAnimation?: boolean | undefined;
	doctorStylePrompt?: string | undefined;
	undoBatchId?: string | undefined;
	autoApplyDraftClinicalSteps?: boolean | undefined;
	/** Optional runtimeMode of the previous turn in this session (triggers `[Смена устройства]` notice if changed). */
	previousRuntimeMode?: AgentRuntimeMode | undefined;
	/** Optional DI Google Decisions API client for 0-output-token complexity/injection pre-triage (`Wave LLM-2`). */
	decisionsClient?: GoogleDecisionsClient | undefined;
	/** Explicit opt-out/opt-in for Google Decisions API pre-gate (defaults to enabled on live default client). */
	enableDecisionsPreGate?: boolean | undefined;
}

export interface AgentHarnessResult {
	text: string;
	toolCalls: Array<{
		tool: string;
		args: Record<string, unknown>;
		result: unknown;
		narrationRu?: string | undefined;
		stepOutcome?: AgentStepOutcome | undefined;
	}>;
	iterations: number;
	undoBatchId?: string | undefined;
	aborted?: boolean | undefined;
	compacted?: boolean | undefined;
	compactionTier?: CompactionTier | undefined;
	summary?: string | undefined;
	turnSummary?: AgentTurnSummary | undefined;
	plan?: TaskPlan | undefined;
	tokenUsage?: AgentHarnessTokenUsage | undefined;
	suggestedCrmDomains?: readonly CrmDomainId[] | undefined;
}
