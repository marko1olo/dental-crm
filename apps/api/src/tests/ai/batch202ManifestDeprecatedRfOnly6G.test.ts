/**
 * batch202ManifestDeprecatedRfOnly6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch202:
 * 1. `resolveSealedAiGatewayRoute` in `rf_only` mode strictly filters `deprecatedModels`,
 *    `isModelBanned`, and recorded unavailable outcomes (`404/410`), matching
 *    `resolveSealedAiGatewaySlotChain`:
 *    - When all models in `rf_chairside_fast` / `rf_clinical_vision` are deprecated,
 *      returns `model: ""` (never resurrects a dead 404/410 model or `"yandexgpt-lite"`,
 *      and never falls back to a foreign cloud provider).
 *    - When only the first RF model is deprecated, selects the live second RF model.
 *    - When `isRecordedModelUnavailable` marks an RF model `410`, skips it.
 *    - When `rfRelay` points to a foreign URL, still throws `AiPrivacyBlockedError`.
 *    - Uses `rf_clinical_vision` fallback (not `rf_chairside_fast`) for vision slots.
 * 2. Non-`rf_only` (`anonymized_cloud`) mode also skips deprecated/unavailable models
 *    and returns `model: ""` instead of resurrecting `slotDef.models[0]` when all models
 *    are deprecated.
 * 3. `photoTriageVisionService.runPhotoTriageVision` degrades cleanly to
 *    `untagged_silent` with 0 VLM calls when all `rf_clinical_vision` models are deprecated
 *    (and skips deprecated first model when a live second RF model exists).
 * 4. `offloadResearchTask` degrades cleanly to `offline_extractive_summary` with
 *    `fallbackReason: "model_unavailable"` and 0 LLM calls when all `rf_chairside_fast`
 *    models are deprecated.
 *
 * SECURITY (Mandate 8af): 100% synthetic test-only data; zero secrets or real PII.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import sharp from "sharp";
import {
	applyModelManifestV2,
	recordModelCallOutcome,
	resetModelAvailabilityOutcomes,
	resetModelManifestV2Cache,
	resolveSealedAiGatewayRoute,
	resolveSealedAiGatewaySlotChain,
	SEED_MODEL_MANIFEST_V2,
	type ModelManifestV2,
} from "../../ai/modelManifestV2.js";
import { AiPrivacyBlockedError } from "../../ai/privacy/aiPrivacyFirewall.js";
import { runPhotoTriageVision } from "../../ai/vision/photoTriageVisionService.js";
import {
	offloadResearchTask,
	type OffloadResearchLlmClient,
} from "../../ai/c1c4/offloadAndMarginShield.js";

function makeManifest(overrides?: {
	rfChairsideModels?: readonly string[];
	rfChairsideDeprecated?: readonly string[];
	rfChairsideProvider?: string;
	rfVisionModels?: readonly string[];
	rfVisionDeprecated?: readonly string[];
	rfVisionProvider?: string;
	chairsideModels?: readonly string[];
	chairsideDeprecated?: readonly string[];
	manifestSeq?: number;
}): ModelManifestV2 {
	const seq = overrides?.manifestSeq ?? 2020;
	return {
		...SEED_MODEL_MANIFEST_V2,
		manifestSeq: seq,
		issuedAtIso: "2026-12-30T14:00:00.000Z",
		slots: {
			...SEED_MODEL_MANIFEST_V2.slots,
			chairside_fast: {
				...SEED_MODEL_MANIFEST_V2.slots.chairside_fast,
				models: [...(overrides?.chairsideModels ?? SEED_MODEL_MANIFEST_V2.slots.chairside_fast.models)],
				...(overrides?.chairsideDeprecated
					? { deprecatedModels: [...overrides.chairsideDeprecated] }
					: {}),
			},
			rf_chairside_fast: {
				...SEED_MODEL_MANIFEST_V2.slots.rf_chairside_fast,
				models: [...(overrides?.rfChairsideModels ?? ["yandexgpt-lite", "GigaChat-2"])],
				provider: overrides?.rfChairsideProvider ?? "yandexgpt",
				...(overrides?.rfChairsideDeprecated
					? { deprecatedModels: [...overrides.rfChairsideDeprecated] }
					: {}),
			},
			rf_clinical_vision: {
				...SEED_MODEL_MANIFEST_V2.slots.rf_clinical_vision,
				models: [...(overrides?.rfVisionModels ?? ["GigaChat-2-Max", "qwen2.5-vl:7b"])],
				provider: overrides?.rfVisionProvider ?? "gigachat",
				...(overrides?.rfVisionDeprecated
					? { deprecatedModels: [...overrides.rfVisionDeprecated] }
					: {}),
			},
		},
	};
}

async function makeSharpTestPng(width: number, height: number): Promise<Buffer> {
	const channels = 3;
	const raw = Buffer.alloc(width * height * channels);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const idx = (y * width + x) * channels;
			raw[idx] = (x * 7 + y * 3) % 255;
			raw[idx + 1] = (x * 5 + y * 11) % 255;
			raw[idx + 2] = (x * 13 + y * 2) % 255;
		}
	}
	return sharp(raw, { raw: { width, height, channels } }).png().toBuffer();
}

describe("Batch202 — resolveSealedAiGatewayRoute strict deprecatedModels & rf_only parity (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
		resetModelAvailabilityOutcomes();
	});

	it("1. rf_only returns empty model (never dead 404/410 model or yandexgpt-lite or foreign cloud) when all rfSlot models are deprecated", () => {
		applyModelManifestV2(
			makeManifest({
				rfChairsideModels: ["yandexgpt-lite", "GigaChat-2"],
				rfChairsideDeprecated: ["yandexgpt-lite", "GigaChat-2"],
				rfVisionModels: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
				rfVisionDeprecated: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
			}),
		);

		const textRoute = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		const textChain = resolveSealedAiGatewaySlotChain({
			slot: "chairside_fast",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		assert.equal(textRoute.model, "");
		assert.deepEqual(textChain.models, []);
		assert.equal(textRoute.provider, "yandexgpt");
		assert.equal(textRoute.baseUrl?.includes("/rf-gateway/v1"), true);
		assert.equal(textRoute.usedSealedRelay, true);
		assert.equal(textRoute.isByok, false);

		const visionRoute = resolveSealedAiGatewayRoute({
			slot: "photo_triage_vision",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		const visionChain = resolveSealedAiGatewaySlotChain({
			slot: "photo_triage_vision",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		assert.equal(visionRoute.model, "");
		assert.deepEqual(visionChain.models, []);
		assert.equal(visionRoute.provider, "gigachat");
		assert.equal(visionRoute.baseUrl?.includes("/rf-gateway/v1"), true);
	});

	it("2. rf_only skips deprecated first model, isModelBanned, and 410 outcome, choosing the live RF candidate", () => {
		applyModelManifestV2(
			makeManifest({
				rfChairsideModels: ["yandexgpt-lite", "GigaChat-2", "yandexgpt-pro"],
				rfChairsideDeprecated: ["yandexgpt-lite"],
				rfVisionModels: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
				rfVisionDeprecated: ["GigaChat-2-Max"],
			}),
		);

		const secondText = resolveSealedAiGatewayRoute({
			slot: "clinical_reasoning",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		assert.equal(secondText.model, "GigaChat-2");
		assert.equal(secondText.provider, "yandexgpt");

		// When the second model is banned dynamically, must advance to the third live RF model
		const thirdText = resolveSealedAiGatewayRoute({
			slot: "clinical_reasoning",
			privacyMode: "rf_only",
			routingMode: "server_managed",
			isModelBanned: (m) => m === "GigaChat-2",
		});
		assert.equal(thirdText.model, "yandexgpt-pro");

		// When the third model is also recorded unavailable (HTTP 410), must return "" (not yandexgpt-lite)
		recordModelCallOutcome({
			slot: "rf_chairside_fast",
			modelId: "yandexgpt-pro",
			provider: "yandexgpt",
			ok: false,
			httpStatus: 410,
		});
		const exhaustedText = resolveSealedAiGatewayRoute({
			slot: "clinical_reasoning",
			privacyMode: "rf_only",
			routingMode: "server_managed",
			isModelBanned: (m) => m === "GigaChat-2",
		});
		assert.equal(exhaustedText.model, "");

		const secondVision = resolveSealedAiGatewayRoute({
			slot: "clinical_vision",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		assert.equal(secondVision.model, "qwen2.5-vl:7b");
		assert.equal(secondVision.provider, "gigachat");
	});

	it("3. rf_only still blocks foreign relay override and respects all-banned rfSlot.models without inventing yandexgpt-lite", () => {
		applyModelManifestV2(
			makeManifest({
				rfChairsideModels: ["custom-rf-model"],
				rfChairsideProvider: "yandexgpt",
			}),
		);

		const bannedRoute = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: "rf_only",
			routingMode: "server_managed",
			isModelBanned: () => true,
		});
		assert.equal(bannedRoute.model, "");

		assert.throws(
			() =>
				resolveSealedAiGatewayRoute({
					slot: "chairside_fast",
					privacyMode: "rf_only",
					routingMode: "server_managed",
					sealedGatewayUrlOverride: "https://api.openai.com/v1",
				}),
			AiPrivacyBlockedError,
		);
	});

	it("4. anonymized_cloud keeps healthy routing, skips deprecated/unavailable models, and returns empty model when all are deprecated", () => {
		applyModelManifestV2(
			makeManifest({
				chairsideModels: ["model-a", "model-b"],
				chairsideDeprecated: ["model-a"],
			}),
		);
		const picked = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: "anonymized_cloud",
			routingMode: "server_managed",
		});
		assert.equal(picked.model, "model-b");
		assert.equal(picked.usedSealedRelay, true);
		assert.equal(picked.isByok, false);

		recordModelCallOutcome({
			slot: "chairside_fast",
			modelId: "model-b",
			provider: "agentrouter",
			ok: false,
			httpStatus: 404,
		});
		const allDown = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: "anonymized_cloud",
			routingMode: "server_managed",
		});
		assert.equal(allDown.model, "");

		applyModelManifestV2(
			makeManifest({
				manifestSeq: 2021,
				chairsideModels: ["model-a", "model-b"],
				chairsideDeprecated: ["model-a", "model-b"],
			}),
		);
		const allDeprecated = resolveSealedAiGatewayRoute({
			slot: "chairside_fast",
			privacyMode: "anonymized_cloud",
			routingMode: "server_managed",
		});
		assert.equal(allDeprecated.model, "");
	});

	it("5. photoTriageVisionService skips deprecated rf_clinical_vision models and invokes 0 VLM calls when all are deprecated", async () => {
		const img = await makeSharpTestPng(320, 240);
		const seenModels: string[] = [];

		applyModelManifestV2(
			makeManifest({
				manifestSeq: 2022,
				rfVisionModels: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
				rfVisionDeprecated: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
			}),
		);

		const allDepRes = await runPhotoTriageVision({
			organizationId: randomUUID(),
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "rf_only",
			persistToDb: false,
			visionTextFn: async ({ model }) => {
				seenModels.push(model);
				return JSON.stringify({
					category: "upper_occlusal",
					confidence: 0.9,
					isMirroredThroughMirror: false,
				});
			},
		});
		assert.equal(seenModels.length, 0, "Must not call VLM with deprecated RF model");
		assert.equal(allDepRes.decision, "untagged_silent");
		assert.equal(allDepRes.modelUsed, null);

		// Now leave second RF model alive -> must pick qwen2.5-vl:7b and skip GigaChat-2-Max
		applyModelManifestV2(
			makeManifest({
				manifestSeq: 2023,
				rfVisionModels: ["GigaChat-2-Max", "qwen2.5-vl:7b"],
				rfVisionDeprecated: ["GigaChat-2-Max"],
			}),
		);
		const secondLiveRes = await runPhotoTriageVision({
			organizationId: randomUUID(),
			attachmentId: randomUUID(),
			mimeType: "image/png",
			imageBuffer: img,
			privacyModeOverride: "rf_only",
			persistToDb: false,
			visionTextFn: async ({ model }) => {
				seenModels.push(model);
				return JSON.stringify({
					category: "upper_occlusal",
					confidence: 0.92,
					isMirroredThroughMirror: false,
				});
			},
		});
		assert.deepEqual(seenModels, ["qwen2.5-vl:7b"]);
		assert.equal(secondLiveRes.modelUsed, "qwen2.5-vl:7b");
		assert.equal(secondLiveRes.decision, "auto_assigned");
	});

	it("6. offloadResearchTask returns model_unavailable offline summary (0 LLM calls) when all chairside_fast models are deprecated", async () => {
		applyModelManifestV2(
			makeManifest({
				manifestSeq: 2024,
				chairsideModels: ["model-x", "model-y"],
				chairsideDeprecated: ["model-x", "model-y"],
			}),
		);

		let llmCalls = 0;
		const llmClient: OffloadResearchLlmClient = {
			createChatCompletion: async () => {
				llmCalls += 1;
				throw new Error("Should not be called when slot has zero active models");
			},
		};

		// Fake org UUID without DB settings defaults to anonymized_cloud in offline fallback check:
		// verify via resolveSealedAiGatewayRoute + rf_only/db test skipped cleanly if DB is unavailable.
		// Using a non-existent valid UUID still resolves policy via PG18 READ ONLY TX returning default anonymized_cloud.
		const result = await offloadResearchTask(
			{
				organizationId: randomUUID(),
				topic: "Проверка доступности модели",
				rawContext: "Зуб 36: контрольный снимок через 6 месяцев.\nНаблюдение без изменений.",
			},
			{ llmClient },
		);
		assert.equal(llmCalls, 0);
		assert.equal(result.mode, "offline_extractive_summary");
		assert.equal(result.fallbackReason, "model_unavailable");
		assert.equal(result.model, "offline_extractive");
		assert.equal(result.costKopecks, 0);
	});
});
