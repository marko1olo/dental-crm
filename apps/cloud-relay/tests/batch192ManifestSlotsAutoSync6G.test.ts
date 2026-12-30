/**
 * @file apps/cloud-relay/tests/batch192ManifestSlotsAutoSync6G.test.ts
 * @description 6G regression & mutation-killing tests for ManifestSignerService dynamic slot auto-sync:
 *   1. Default manifest keeps DeepSeek 4.1 #1 on chairside_fast/clinical_reasoning and stays schema/Ed25519 valid.
 *   2. Disabling or deleting a model in llmRoutes automatically removes it from affected slots
 *      and promotes the next active model (recording removed defaults in deprecatedModels).
 *   3. Replacing a primary role route (e.g. lite or rf_lite) updates the slot immediately even when
 *      removed models remain enabled on another role (no cross-role ghost model), and updates provider/maxOutputTokens.
 *   4. rf_chairside_fast & rf_clinical_vision strictly stay on RF/local-compliant routes:
 *      - fall back only to rf_smart/rf_vision/rf_lite when primary RF route is disabled;
 *      - reject misconfigured foreign providers/models even if rfCompliant=true;
 *      - NEVER fall back to foreign cloud routes (agentrouter/gemini/openai/deepseek).
 *   5. When no active replacement exists for a slot (e.g. all RF routes or all routes disabled),
 *      the manifest stays Zod-valid (models.min(1)), marks every slot model in deprecatedModels,
 *      and apps/api buildModelAvailabilitySummary reports status="unavailable" with fallbackActive=false.
 *   6. flagship_vision_critic preserves its flagship subset when active, and auto-promotes from vision
 *      only once all flagship defaults are removed/disabled.
 *   7. Re-enabling routes via updateCatalog clears deprecatedModels and restores the slot cleanly.
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { ModelManifestV2Schema } from "@dental/shared/ai";
import {
	applyModelManifestV2,
	buildModelAvailabilitySummary,
	resetModelManifestV2Cache,
	resolveSealedAiGatewaySlotChain,
} from "../../api/src/ai/modelManifestV2.js";
import {
	DEFAULT_RELAY_LLM_ROUTES,
	ManifestSignerService,
	validateRelayManifestPayload,
	verifySignedManifestPayload,
	type RelayLlmRouteDescriptor,
} from "../src/services/manifestSigner.js";
import { generateEd25519KeyPair } from "../src/ed25519Auth.js";

function cloneDefaultRoutes(): RelayLlmRouteDescriptor[] {
	return DEFAULT_RELAY_LLM_ROUTES.map((route) => ({
		...route,
		models: [...route.models],
	}));
}

describe("Batch 192: ManifestSignerService dynamic slots.* auto-sync (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
	});

	it("1. Preserves DeepSeek 4.1 primary ordering and omits deprecatedModels on default routes", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1920,
		});
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(ModelManifestV2Schema.safeParse(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		assert.equal(snap.manifest.slots.chairside_fast.provider, "agentrouter");
		assert.equal(snap.manifest.slots.chairside_fast.models[0], "deepseek-v4.1-flash");
		assert.equal(snap.manifest.slots.chairside_fast.maxOutputTokens, 4096);
		assert.equal(snap.manifest.slots.chairside_fast.deprecatedModels, undefined);

		assert.equal(snap.manifest.slots.clinical_reasoning.provider, "agentrouter");
		assert.equal(snap.manifest.slots.clinical_reasoning.models[0], "deepseek-v4.1-flash");
		assert.equal(snap.manifest.slots.clinical_reasoning.maxOutputTokens, 8192);
		assert.equal(snap.manifest.slots.clinical_reasoning.deprecatedModels, undefined);

		assert.equal(snap.manifest.slots.rf_chairside_fast.provider, "yandexgpt");
		assert.deepEqual(snap.manifest.slots.rf_chairside_fast.models, [
			"yandexgpt-lite",
			"GigaChat-2",
		]);
		assert.equal(snap.manifest.slots.rf_chairside_fast.deprecatedModels, undefined);

		assert.deepEqual(snap.manifest.slots.flagship_vision_critic.models, [
			"gemini-3.6-flash",
			"gemini-2.5-pro",
			"gemini-2.5-flash",
		]);
	});

	it("2. Removing/disabling a model in llmRoutes auto-updates chairside_fast, clinical_reasoning, and vision slots", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1921,
		});

		// Disable deepseek-v4.1-flash everywhere and delete gemini-3.6-flash from all enabled routes
		const nextRoutes: RelayLlmRouteDescriptor[] = cloneDefaultRoutes().map((route) => ({
			...route,
			models: route.models.filter(
				(m) => m !== "deepseek-v4.1-flash" && m !== "gemini-3.6-flash",
			),
		}));
		nextRoutes.push({
			role: "smart",
			provider: "agentrouter",
			models: ["deepseek-v4.1-flash"],
			rfCompliant: false,
			maxOutputTokens: 8192,
			enabled: false,
		});

		const seq = signer.updateCatalog({ llmRoutes: nextRoutes });
		assert.equal(seq, 1922);
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		// Removed/disabled models must disappear from slot.models and appear in deprecatedModels
		assert.equal(snap.manifest.slots.chairside_fast.models.includes("deepseek-v4.1-flash"), false);
		assert.equal(
			snap.manifest.slots.chairside_fast.models[0],
			"deepseek/deepseek-v4.1-flash-1214",
		);
		assert.ok(snap.manifest.slots.chairside_fast.deprecatedModels?.includes("deepseek-v4.1-flash"));

		assert.equal(
			snap.manifest.slots.clinical_reasoning.models.includes("deepseek-v4.1-flash"),
			false,
		);
		assert.equal(
			snap.manifest.slots.clinical_reasoning.models.includes("gemini-3.6-flash"),
			false,
		);
		assert.equal(
			snap.manifest.slots.clinical_reasoning.models[0],
			"deepseek/deepseek-v4.1-flash-1214",
		);
		assert.ok(
			snap.manifest.slots.clinical_reasoning.deprecatedModels?.includes("deepseek-v4.1-flash"),
		);
		assert.ok(
			snap.manifest.slots.clinical_reasoning.deprecatedModels?.includes("gemini-3.6-flash"),
		);

		assert.equal(snap.manifest.slots.clinical_vision.models.includes("gemini-3.6-flash"), false);
		assert.equal(snap.manifest.slots.clinical_vision.models[0], "gemini-3.8-flash");
		assert.ok(snap.manifest.slots.clinical_vision.deprecatedModels?.includes("gemini-3.6-flash"));

		// Restore defaults -> slots return cleanly with no stale deprecatedModels
		signer.updateCatalog({ llmRoutes: cloneDefaultRoutes() });
		const restored = signer.getSignedManifestSnapshot();
		assert.equal(restored.manifest.slots.chairside_fast.models[0], "deepseek-v4.1-flash");
		assert.equal(restored.manifest.slots.chairside_fast.deprecatedModels, undefined);
		assert.equal(restored.manifest.slots.clinical_vision.models[0], "gemini-3.6-flash");
		assert.equal(restored.manifest.slots.clinical_vision.deprecatedModels, undefined);
	});

	it("3. Replacing lite route updates chairside_fast even when smart still keeps old models, and syncs provider/maxOutputTokens", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1923,
		});

		const updatedRoutes = cloneDefaultRoutes().map((route) => {
			if (route.role === "lite") {
				return {
					role: "lite" as const,
					provider: "gemini",
					models: ["aurora-fast-v2"],
					rfCompliant: false,
					maxOutputTokens: 2048,
					enabled: true,
				};
			}
			if (route.role === "rf_lite") {
				return {
					role: "rf_lite" as const,
					provider: "gigachat",
					models: ["GigaChat-2"],
					rfCompliant: true,
					maxOutputTokens: 3072,
					enabled: true,
				};
			}
			return route;
		});

		signer.updateCatalog({ llmRoutes: updatedRoutes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);

		assert.deepEqual(snap.manifest.slots.chairside_fast.models, ["aurora-fast-v2"]);
		assert.equal(snap.manifest.slots.chairside_fast.provider, "gemini");
		assert.equal(snap.manifest.slots.chairside_fast.maxOutputTokens, 2048);
		// vertex_ai/gemini-3.5-flash-lite was evicted completely, while deepseek-v4.1-flash remains active in smart
		assert.deepEqual(snap.manifest.slots.chairside_fast.deprecatedModels, [
			"vertex_ai/gemini-3.5-flash-lite",
		]);
		assert.equal(snap.manifest.slots.clinical_reasoning.models[0], "deepseek-v4.1-flash");

		assert.deepEqual(snap.manifest.slots.rf_chairside_fast.models, ["GigaChat-2"]);
		assert.equal(snap.manifest.slots.rf_chairside_fast.provider, "gigachat");
		assert.equal(snap.manifest.slots.rf_chairside_fast.maxOutputTokens, 3072);
		assert.ok(snap.manifest.slots.rf_chairside_fast.deprecatedModels?.includes("yandexgpt-lite"));
	});

	it("4. rf_chairside_fast falls back only to RF/local routes and rejects misconfigured foreign routes even if rfCompliant=true", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1924,
		});

		// Case A: rf_lite disabled -> falls back to rf_smart (yandexgpt / GigaChat-2-Max), never agentrouter/gemini
		const rfLiteDisabled = cloneDefaultRoutes().map((route) =>
			route.role === "rf_lite" ? { ...route, enabled: false } : route,
		);
		signer.updateCatalog({ llmRoutes: rfLiteDisabled });
		const snapA = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snapA.manifest).success, true);
		assert.deepEqual(snapA.manifest.slots.rf_chairside_fast.models, [
			"yandexgpt",
			"GigaChat-2-Max",
		]);
		assert.equal(snapA.manifest.slots.rf_chairside_fast.provider, "yandexgpt");
		assert.equal(snapA.manifest.slots.rf_chairside_fast.maxOutputTokens, 8192);
		assert.deepEqual(snapA.manifest.slots.rf_chairside_fast.deprecatedModels, [
			"yandexgpt-lite",
			"GigaChat-2",
		]);

		// Case B: ALL genuine RF routes removed; only foreign routes remain — including spoofed rfCompliant=true
		const foreignOnly: RelayLlmRouteDescriptor[] = [
			{
				role: "smart",
				provider: "agentrouter",
				models: ["deepseek-v4.1-flash"],
				rfCompliant: false,
				maxOutputTokens: 8192,
				enabled: true,
			},
			{
				role: "rf_lite",
				provider: "gemini",
				models: ["vendor-opaque-fast"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
			{
				role: "rf_smart",
				provider: "yandexgpt",
				models: ["gemini-3.8-flash"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
			{
				role: "rf_vision",
				provider: "openai",
				models: ["gpt-6.2-sol"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
		];
		signer.updateCatalog({ llmRoutes: foreignOnly });
		const snapB = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snapB.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snapB.manifest, keys.publicKeyPem), true);

		for (const rfSlot of [
			snapB.manifest.slots.rf_chairside_fast,
			snapB.manifest.slots.rf_clinical_vision,
		]) {
			for (const model of rfSlot.models) {
				assert.equal(
					/(?:^|[/._:-])(?:gemini|gpt|deepseek|claude|openai)(?:\d|[/._:-]|$)|^gpt/i.test(model),
					false,
					`Foreign model ${model} must NEVER leak into RF slot`,
				);
			}
			assert.deepEqual(rfSlot.deprecatedModels, rfSlot.models);
		}

		// Case C: Mixed route with one valid RF model and one foreign model filters out only the foreign model
		signer.updateCatalog({
			llmRoutes: [
				{
					role: "rf_lite",
					provider: "yandexgpt",
					models: ["gemini-3.8-flash", "yandexgpt-5-lite", "gpt-5-mini", "salute_gemini"],
					rfCompliant: true,
					maxOutputTokens: 4096,
					enabled: true,
				},
			],
		});
		const snapC = signer.getSignedManifestSnapshot();
		assert.deepEqual(snapC.manifest.slots.rf_chairside_fast.models, ["yandexgpt-5-lite"]);
		assert.equal(snapC.manifest.slots.rf_chairside_fast.provider, "yandexgpt");

		// Restore Case B snapshot for cross-app unavailable check
		signer.updateCatalog({ llmRoutes: foreignOnly });
		const snapB2 = signer.getSignedManifestSnapshot();

		// Cross-app check: apps/api reports rf_chairside_fast as unavailable with no fallback and empty slot chain
		applyModelManifestV2(snapB2.manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		const summary = buildModelAvailabilitySummary({ privacyMode: "rf_only" });
		const rfFastSummary = summary.activeSlots.find((s) => s.slot === "rf_chairside_fast");
		assert.equal(rfFastSummary?.status, "unavailable");
		assert.equal(rfFastSummary?.reason, "deprecated_404_410");
		assert.equal(rfFastSummary?.fallbackActive, false);

		const chain = resolveSealedAiGatewaySlotChain({
			slot: "chairside_fast",
			privacyMode: "rf_only",
			routingMode: "server_managed",
		});
		assert.deepEqual(chain.models, []);
	});

	it("5. Empty llmRoutes stays schema-valid and marks every route-backed slot unavailable via deprecatedModels", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1925,
			llmRoutes: [],
		});
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		const routeBackedSlots = [
			snap.manifest.slots.chairside_fast,
			snap.manifest.slots.clinical_reasoning,
			snap.manifest.slots.clinical_vision,
			snap.manifest.slots.flagship_vision_critic,
			snap.manifest.slots.photo_triage_vision,
			snap.manifest.slots.rf_chairside_fast,
			snap.manifest.slots.rf_clinical_vision,
			snap.manifest.slots.stt_cloud_live,
		];
		for (const slot of routeBackedSlots) {
			assert.ok(slot.models.length >= 1);
			assert.deepEqual(slot.deprecatedModels, slot.models);
		}
	});

	it("6. flagship_vision_critic keeps flagship subset on partial vision edit and promotes once all flagship defaults are evicted", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1926,
		});

		// Adding a new non-flagship vision model must NOT pollute flagship_vision_critic
		const withExtraVision = cloneDefaultRoutes().map((route) =>
			route.role === "vision"
				? { ...route, models: [...route.models, "vision-lite-exp"] }
				: route,
		);
		signer.updateCatalog({ llmRoutes: withExtraVision });
		const snapExtra = signer.getSignedManifestSnapshot();
		assert.deepEqual(snapExtra.manifest.slots.flagship_vision_critic.models, [
			"gemini-3.6-flash",
			"gemini-2.5-pro",
			"gemini-2.5-flash",
		]);
		assert.equal(snapExtra.manifest.slots.clinical_vision.models.includes("vision-lite-exp"), true);

		// Evicting ALL 3 flagship models from vision auto-promotes remaining active vision model;
		// only gemini-2.5-pro is globally evicted (gemini-3.6-flash / gemini-2.5-flash remain active in smart/stt_live)
		const withoutFlagships = cloneDefaultRoutes().map((route) =>
			route.role === "vision"
				? { ...route, models: ["vision-next-gen-v9"] }
				: route,
		);
		signer.updateCatalog({ llmRoutes: withoutFlagships });
		const snapPromoted = signer.getSignedManifestSnapshot();
		assert.deepEqual(snapPromoted.manifest.slots.flagship_vision_critic.models, [
			"vision-next-gen-v9",
		]);
		assert.deepEqual(snapPromoted.manifest.slots.flagship_vision_critic.deprecatedModels, [
			"gemini-2.5-pro",
		]);

		// Removing all 3 flagship models globally across every route marks all 3 deprecated
		const withoutFlagshipsAnywhere = withoutFlagships.map((route) => ({
			...route,
			models: route.models.filter(
				(m) => m !== "gemini-3.6-flash" && m !== "gemini-2.5-pro" && m !== "gemini-2.5-flash",
			),
		}));
		signer.updateCatalog({ llmRoutes: withoutFlagshipsAnywhere });
		const snapAllEvicted = signer.getSignedManifestSnapshot();
		assert.deepEqual(snapAllEvicted.manifest.slots.flagship_vision_critic.models, [
			"vision-next-gen-v9",
		]);
		assert.deepEqual(snapAllEvicted.manifest.slots.flagship_vision_critic.deprecatedModels, [
			"gemini-3.6-flash",
			"gemini-2.5-pro",
			"gemini-2.5-flash",
		]);
	});
});
