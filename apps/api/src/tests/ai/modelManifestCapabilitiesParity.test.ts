/**
 * @file apps/api/src/tests/ai/modelManifestCapabilitiesParity.test.ts
 * @description Regression test enforcing 1:1 parity between SEED_MODEL_MANIFEST_V2 slots
 * and @dental/shared MODEL_CAPABILITIES_LIST, plus fail-closed rf_only residency guarantees.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	MODEL_CAPABILITIES_LIST,
	checkModelResidencyPolicy,
	getModelCapabilities,
	isModelRfCompliant,
	resolveModelCapabilities,
} from "@dental/shared";
import { SEED_MODEL_MANIFEST_V2 } from "../../ai/modelManifestV2.js";
import { SUPPORTED_GEMINI_MODELS } from "../../ai/router/routerTypes.js";

describe("SEED_MODEL_MANIFEST_V2 <-> modelCapabilitiesRegistry 1:1 parity", () => {
	it("registers every model across all SEED_MODEL_MANIFEST_V2 slots without duplicates", () => {
		const lowerIds = MODEL_CAPABILITIES_LIST.map((entry) => entry.model.toLowerCase());
		assert.equal(
			new Set(lowerIds).size,
			lowerIds.length,
			"MODEL_CAPABILITIES_LIST must not contain duplicate model IDs (case-insensitive)",
		);

		const missing: string[] = [];
		for (const [slotName, slotDef] of Object.entries(SEED_MODEL_MANIFEST_V2.slots)) {
			if (!slotDef) continue;
			for (const modelId of slotDef.models) {
				if (getModelCapabilities(modelId) === null) {
					missing.push(`${slotName}:${modelId}`);
				}
			}
		}

		assert.deepEqual(
			missing,
			[],
			`Missing modelCapabilitiesRegistry entries for SEED_MODEL_MANIFEST_V2: ${missing.join(", ")}`,
		);
	});

	it("enforces fail-closed rf_only compliance flags across cloud, RF, self-hosted, and on-device slots", () => {
		const cloudSlots = [
			"chairside_fast",
			"clinical_reasoning",
			"clinical_vision",
			"flagship_vision_critic",
			"photo_triage_vision",
			"stt_cloud_live",
			"tts_cloud",
			"stt_live_translate",
		] as const;

		for (const slotKey of cloudSlots) {
			const slot = SEED_MODEL_MANIFEST_V2.slots[slotKey];
			if (!slot) continue;
			for (const modelId of slot.models) {
				assert.equal(
					isModelRfCompliant(modelId),
					false,
					`Cloud slot ${slotKey} model ${modelId} must remain rfCompliant=false`,
				);
				assert.equal(
					checkModelResidencyPolicy(modelId, "rf_only").allowed,
					false,
					`Cloud slot ${slotKey} model ${modelId} must be blocked under rf_only`,
				);
			}
		}

		for (const rfModel of ["yandexgpt-lite", "GigaChat-2", "GigaChat-2-Max"]) {
			assert.equal(isModelRfCompliant(rfModel), true, `Expected ${rfModel} to be rfCompliant=true`);
			assert.equal(checkModelResidencyPolicy(rfModel, "rf_only").allowed, true);
			assert.equal(isModelRfCompliant(`openrouter/${rfModel}`), false);
			assert.equal(isModelRfCompliant(`proxy/${rfModel}`), false);
		}

		// Self-hosted Ollama model fails closed until clinic-LAN RF confirmation is explicitly provided
		assert.equal(isModelRfCompliant("qwen2.5-vl:7b"), false);
		assert.equal(checkModelResidencyPolicy("qwen2.5-vl:7b", "rf_only").allowed, false);
		assert.equal(
			resolveModelCapabilities("custom-lan-qwen3:14b", "ollama", {
				localSelfHostedConfirmedRf: true,
			}).rfCompliant,
			true,
		);

		// Strictly on-device ONNX STT weights have zero cloud egress and zero cloud token cost
		const sttLocal = SEED_MODEL_MANIFEST_V2.slots.stt_local_on_device;
		assert.ok(sttLocal && sttLocal.models.length > 0);
		for (const modelId of sttLocal.models) {
			const spec = getModelCapabilities(modelId);
			assert.ok(spec, `Missing on-device STT spec for ${modelId}`);
			assert.equal(spec.provider, "local_self_hosted");
			assert.equal(spec.rfCompliant, true);
			assert.equal(spec.costMissMicroUsdPerM, 0);
			assert.equal(isModelRfCompliant(`openai/${modelId}`), false);
		}
	});

	it("keeps SUPPORTED_GEMINI_MODELS aligned with active Gemini 3.x and Gemini 4.x manifest entries", () => {
		const supported = new Set<string>(SUPPORTED_GEMINI_MODELS);
		for (const geminiModel of [
			"gemini-4-hydrogen",
			"gemini-4-neon",
			"gemini-4-carbon",
			"gemini-4-argon",
			"gemini-3.6-flash",
			"gemini-3.7-flash",
			"gemini-3.8-flash",
		]) {
			assert.equal(
				supported.has(geminiModel),
				true,
				`SUPPORTED_GEMINI_MODELS is missing ${geminiModel}`,
			);
		}
	});
});
