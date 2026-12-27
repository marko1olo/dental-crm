/**
 * reactFallbackRunner.ts — Honest Offline Report (no clinical execution)
 *
 * F27/RL-4: the deterministic fallback no longer executes ANY clinical or
 * business action (update_tooth_status, create_invoice_draft, ...). Regex-parsed
 * "clinical decisions" from an LLM-less path violated patient safety: a doctor
 * could mistake them for model-reviewed actions. When the cloud LLM is
 * unreachable (429/402/503/keys exhausted), the fallback reports the
 * unavailability honestly and stops — the doctor acts explicitly.
 */

import { estimateTextTokens } from "../tokenCounter.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import type { AgentHarnessParams, AgentHarnessResult } from "./harnessTypes.js";

const PROVIDER_BUDGET_EXHAUSTED_RE =
	/(?:workspace\s+daily\s+budget\s+exceeded|daily\s+budget\s+exceeded|budget\s+exceeded|insufficient_quota|spending\s+limit\s+exceeded|credit\s+balance\s+is\s+too\s+low)/i;

/**
 * Recognizes non-retryable upstream budget exhaustion errors (e.g. OpenRouter 403
 * "Workspace daily budget exceeded", HTTP 402 insufficient_quota).
 */
export function isProviderBudgetExhaustedError(err: unknown): boolean {
	if (!err) return false;
	const msg = err instanceof Error ? err.message : String(err);
	if (PROVIDER_BUDGET_EXHAUSTED_RE.test(msg)) return true;
	const rec = isPlainRecord(err) ? err : undefined;
	const code = typeof rec?.code === "string" ? rec.code : "";
	return code === "provider_budget_exhausted" || code === "insufficient_quota";
}

function sanitizeDoctorFacingProviderReason(safeErrMsg: string): string {
	if (PROVIDER_BUDGET_EXHAUSTED_RE.test(safeErrMsg)) {
		return "исчерпан дневной лимит внешнего провайдера модели";
	}
	if (/litellm\.|APIConnectionError|^\s*\{/i.test(safeErrMsg)) {
		return "внешний шлюз модели временно недоступен";
	}
	return safeErrMsg.length > 140 ? "внешний шлюз модели временно недоступен" : safeErrMsg;
}

export async function runDeterministicClinicalFallback(
	params: AgentHarnessParams,
	safeErrMsg: string,
	recordedToolCalls: Array<{ tool: string; args: Record<string, unknown>; result: unknown }>,
	activePlan: AgentHarnessResult["plan"],
	hasCompacted: boolean,
	currentSummary?: string,
): Promise<AgentHarnessResult> {
	const { onEvent } = params;
	const isBudgetExhausted = isProviderBudgetExhaustedError(safeErrMsg);
	const reasonRu = sanitizeDoctorFacingProviderReason(safeErrMsg);

	const fallbackVerdict = isBudgetExhausted
		? `Ассистент временно недоступен: ${reasonRu}. Данные визита не изменены (статус зубов и счета сохранены). Переключите провайдера модели в настройках или повторите запрос позже.`
		: `Ассистент временно недоступен (${reasonRu}). Данные визита не изменены: статус зубов и счета не тронуты. Продолжайте работу с формулой и прейскурантом напрямую или повторите запрос позже.`;

	onEvent?.({
		type: "reasoning",
		text: fallbackVerdict,
	});

	onEvent?.({ type: "token", text: fallbackVerdict });
	onEvent?.({
		type: "done",
		text: fallbackVerdict,
		toolCallsCount: recordedToolCalls.length,
		iterations: 1,
		compacted: hasCompacted,
		plan: activePlan,
	});

	return {
		text: fallbackVerdict,
		toolCalls: recordedToolCalls,
		iterations: 1,
		compacted: hasCompacted,
		summary: currentSummary || undefined,
		tokenUsage: {
			promptTokens: 0,
			completionTokens: estimateTextTokens(fallbackVerdict),
			totalTokens: estimateTextTokens(fallbackVerdict),
		},
		plan: activePlan,
	};
}
