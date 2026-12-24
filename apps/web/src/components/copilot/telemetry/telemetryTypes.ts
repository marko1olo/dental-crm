/**
 * @file telemetryTypes.ts
 * @description Canonical SSOT data contracts for DENTE AI Copilot Context Telemetry.
 * Mandate 8b: <= 60 lines. Mandate 8wy: Production vs Showcase isolation.
 */

export type ContextCompactionTier = "none" | "micro" | "structured_llm" | "emergency";

export interface ContextTelemetryData {
	patientName: string;
	patientId: string;
	activeTooth: number | null;
	modelBadge: string;
	latencyMs: number;
	activeTokens: number;
	maxTokens: number;
	cachedTokens?: number | undefined;
	promptTokens?: number | undefined;
	contextFillPct?: number | undefined;
	workingContextBudgetTokens?: number | undefined;
	compactionTier?: ContextCompactionTier | undefined;
	lastCompactedAt?: string | undefined;
	gatewayStatus: "cloud_active" | "local_deterministic";
}

function isTelemetryRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readFiniteNonNegInt(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0
		? Math.round(value)
		: undefined;
}

function parseCompactionTier(value: unknown): ContextCompactionTier | undefined {
	if (
		value === "none" ||
		value === "micro" ||
		value === "structured_llm" ||
		value === "emergency"
	) {
		return value;
	}
	return undefined;
}

/**
 * Единый SSOT-парсер телеметрии контекста из SSE-событий (`done`, `compact_triggered`, `tokenUsage`).
 */
export function extractTelemetryPatchFromSseEvent(
	evType: string,
	data: Record<string, unknown>,
): Partial<ContextTelemetryData> | null {
	const patch: Partial<ContextTelemetryData> = {};
	const usage = isTelemetryRecord(data.usage)
		? data.usage
		: isTelemetryRecord(data.tokenUsage)
			? data.tokenUsage
			: data;

	if (evType === "compact_triggered") {
		const afterTokens = readFiniteNonNegInt(data.afterTokens);
		const budgetTokens = readFiniteNonNegInt(data.workingContextBudgetTokens);
		const fillPct = readFiniteNonNegInt(data.contextFillPct);
		const tier = parseCompactionTier(data.compactionTier);
		if (afterTokens !== undefined) {
			patch.activeTokens = afterTokens;
		}
		if (budgetTokens !== undefined && budgetTokens > 0) {
			patch.workingContextBudgetTokens = budgetTokens;
			patch.maxTokens = budgetTokens;
		}
		if (fillPct !== undefined) {
			patch.contextFillPct = Math.min(100, fillPct);
		} else if (afterTokens !== undefined && budgetTokens && budgetTokens > 0) {
			patch.contextFillPct = Math.min(100, Math.round((afterTokens / budgetTokens) * 100));
		}
		if (tier !== undefined) {
			patch.compactionTier = tier;
		}
		patch.lastCompactedAt = new Date().toISOString();
	}

	const cachedRaw =
		usage.cachedPromptTokens ??
		usage.cachedTokens ??
		usage.cached_tokens ??
		usage.prompt_cache_hit_tokens ??
		usage.cachedContentTokenCount ??
		data.cachedPromptTokens ??
		data.cachedTokens;
	const cachedTokens = readFiniteNonNegInt(cachedRaw);
	if (cachedTokens !== undefined) {
		patch.cachedTokens = cachedTokens;
	}

	const promptRaw =
		usage.promptTokens ?? usage.prompt_tokens ?? usage.promptTokenCount ?? data.promptTokens;
	const promptTokens = readFiniteNonNegInt(promptRaw);
	if (promptTokens !== undefined && promptTokens > 0) {
		patch.promptTokens = promptTokens;
	}

	const lastTurnPrompt = readFiniteNonNegInt(
		usage.lastTurnPromptTokens ??
			data.lastTurnPromptTokens ??
			usage.estimatedPromptTokens ??
			data.estimatedPromptTokens,
	);
	if (lastTurnPrompt !== undefined && lastTurnPrompt > 0) {
		patch.activeTokens = lastTurnPrompt;
	} else if (
		patch.activeTokens === undefined &&
		promptTokens !== undefined &&
		promptTokens > 0
	) {
		patch.activeTokens = promptTokens;
	}

	const budgetTokens = readFiniteNonNegInt(
		usage.workingContextBudgetTokens ?? data.workingContextBudgetTokens,
	);
	if (budgetTokens !== undefined && budgetTokens > 0) {
		patch.workingContextBudgetTokens = budgetTokens;
		patch.maxTokens = budgetTokens;
	}

	const fillPctRaw = readFiniteNonNegInt(usage.contextFillPct ?? data.contextFillPct);
	if (fillPctRaw !== undefined) {
		patch.contextFillPct = Math.min(100, fillPctRaw);
	}

	const tier = parseCompactionTier(usage.compactionTier ?? data.compactionTier);
	if (tier !== undefined) {
		patch.compactionTier = tier;
	}

	return Object.keys(patch).length > 0 ? patch : null;
}

/** Боевая телеметрия: чистый нулевой контекст без вымышленных пациентов */
export const PRODUCTION_TELEMETRY: ContextTelemetryData = {
	patientName: "",
	patientId: "",
	activeTooth: null,
	modelBadge: "Gemini 2.5 Flash",
	latencyMs: 0,
	activeTokens: 0,
	maxTokens: 128000,
	gatewayStatus: "cloud_active",
};

/** Демо-витринная телеметрия для презентаций */
export const SHOWCASE_TELEMETRY: ContextTelemetryData = {
	patientName: "Иванов Иван Иванович",
	patientId: "pat-active",
	activeTooth: 36,
	modelBadge: "Gemini 2.5 Flash",
	latencyMs: 450,
	activeTokens: 14250,
	maxTokens: 128000,
	gatewayStatus: "cloud_active",
};

export const DEFAULT_TELEMETRY = PRODUCTION_TELEMETRY;
