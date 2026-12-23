import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	MODEL_CAPABILITIES_LIST,
	estimateModelCostMicroUsd,
} from "@dental/shared/ai/harnessSync";
import {
	AiGatewayCostGuard,
	estimateCostMicroUsd,
	type AiGatewayUpstreamProvider,
} from "../src/services/rfPolicyRouter.js";

describe("rfPolicyRouter SSOT pricing parity with modelCapabilitiesRegistry + reasoningTokens", () => {
	it("matches modelCapabilitiesRegistry micro-USD pricing 1:1 across all registered models", () => {
		const peakTimestampMs = Date.UTC(2026, 11, 23, 14, 0, 0); // Wednesday 14:00 UTC (peak)
		for (const spec of MODEL_CAPABILITIES_LIST) {
			const provider: AiGatewayUpstreamProvider =
				spec.provider === "openai_compat" || spec.provider === "local_self_hosted"
					? "openai"
					: spec.provider;

			const ssotCost = estimateModelCostMicroUsd({
				modelId: spec.model,
				promptTokens: 100_000,
				cachedPromptTokens: 80_000,
				completionTokens: 2_000,
				reasoningTokens: 4_000,
				timestampMs: peakTimestampMs,
			});
			assert.notEqual(ssotCost, null, `Expected SSOT cost for ${spec.model}`);

			const relayCost = estimateCostMicroUsd({
				provider,
				modelId: spec.model,
				promptTokens: 100_000,
				cachedPromptTokens: 80_000,
				completionTokens: 2_000,
				reasoningTokens: 4_000,
				nowMs: peakTimestampMs,
			});

			assert.equal(
				relayCost,
				Math.max(1, ssotCost ?? 1),
				`Pricing drift detected for ${spec.model}: relay=${relayCost} vs ssot=${ssotCost}`,
			);
		}
	});

	it("bills Gemini 4 reasoningTokens on top of completionTokens without 25% under-billing", () => {
		const withoutReasoning = estimateCostMicroUsd({
			provider: "gemini",
			modelId: "gemini-4-neon",
			promptTokens: 10_000,
			cachedPromptTokens: 0,
			completionTokens: 1_000,
			reasoningTokens: 0,
		});
		const withReasoning = estimateCostMicroUsd({
			provider: "gemini",
			modelId: "gemini-4-neon",
			promptTokens: 10_000,
			cachedPromptTokens: 0,
			completionTokens: 1_000,
			reasoningTokens: 5_000,
		});
		// Gemini 4 Neon output = $15/1M -> 5_000 reasoning tokens = 75_000 micro-USD
		assert.equal(withReasoning - withoutReasoning, 75_000);
	});

	it("recordUsage forwards reasoningTokens into Zero-PHI ledger billing", () => {
		const guard = new AiGatewayCostGuard({ nowFn: () => Date.UTC(2026, 11, 23, 14, 0, 0) });
		const recNoThink = guard.recordUsage({
			licenseId: "lic-1",
			modelId: "gemini-4-hydrogen",
			provider: "gemini",
			promptTokens: 10_000,
			completionTokens: 1_000,
			reasoningTokens: 0,
		});
		const recWithThink = guard.recordUsage({
			licenseId: "lic-2",
			modelId: "gemini-4-hydrogen",
			provider: "gemini",
			promptTokens: 10_000,
			completionTokens: 1_000,
			reasoningTokens: 10_000,
		});
		// Gemini 4 Hydrogen output = $7.50/1M -> 10_000 reasoning tokens = 75_000 micro-USD
		assert.equal(recWithThink.costMicroUsd - recNoThink.costMicroUsd, 75_000);
	});
});
