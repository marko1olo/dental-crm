/**
 * @file apps/api/src/ai/harness/resilience/index.ts
 * @description Clean barrel exports for DENTE Agent Harness v2 Resilience Core.
 */

export {
	type ToolErrorCode,
	type JsonRepairResult,
	type CompactValidationIssue,
	type ToolRejectionPayload,
	type ValidateToolCallParams,
	type ValidateToolCallOutcome,
	repairJsonString,
	damerauLevenshteinDistance,
	findDidYouMeanTools,
	redactPreviewPii,
	classifyToolError,
	formatZodIssues,
	validateAndFormatToolCall,
} from "./argumentRepairAndValidator.js";

export {
	type ProviderMessageCapabilities,
	type ToolCallPairingStats,
	type SanitizedMessagesResult,
	type DsmlLeakDetectionResult,
	type StreamingDsmlGuardCallbacks,
	type NormalizeStrictSchemaOptions,
	ensureToolCallPairing,
	sanitizeMessagesForProvider,
	detectDsmlOrMarkupToolLeak,
	StreamingDsmlLeakGuard,
	normalizeSchemaForStrictToolMode,
} from "./deepSeekMessageSanitizer.js";

export {
	type DoomLoopDetectorOptions,
	type DoomLoopPattern,
	type DoomLoopDecision,
	type DoomLoopOutcomeStatus,
	type DoomLoopStats,
	canonicalizeArgs,
	computeArgsDigest,
	deriveToolIdempotencyKey,
	DoomLoopDetector,
} from "./doomLoopDetector.js";

export {
	type SafetyAnchor,
	type ObservationMaskingOptions,
	type ObservationMaskingResult,
	extractSafetyAnchor,
	formatSafetyAnchorMessage,
	maskOldToolObservations,
} from "./observationMaskingAndCompactor.js";

export {
	type CompactionTier,
	type StructuredLlmSummaryRequest,
	type SummarizeWithLlmFn,
	type ObservationMaskingHysteresisOptions,
	type ObservationMaskingPassResult,
	type Tier2CompactionParams,
	type Tier2CompactionResult,
	CONVERSATION_SUMMARY_MARKER,
	isConversationSummaryMessage,
	buildConversationSummarySystemMessage,
	injectInitialSummaryIfNeeded,
	runObservationMaskingWithHysteresis,
	buildStructuredClinicalCompactionPrompt,
	defaultOffloadLlmSummarizer,
	runStructuredCompactionPass,
	isContextLengthExceededError,
	isManualCompactCommand,
} from "./structuredCompactionEngine.js";

export {
	type ExecutableToolCall,
	type ToolCallClassification,
	type ToolCallExecutionOutcome,
	type ParallelExecutorOptions,
	executeToolCallsWithConcurrency,
} from "./parallelReadExecutor.js";
