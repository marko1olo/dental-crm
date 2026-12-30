/**
 * @file apps/cloud-relay/tests/batch215ManifestFallbackPriority6G.test.ts
 * @description 6G regression & mutation-killing tests for Batch215:
 *   1. `ManifestSignerService.resolveSlotDescriptor` MUST honor `spec.fallbackRoles`
 *      priority order (e.g. `["rf_smart", "rf_lite"]`), NOT the registration order
 *      of `this.llmRoutes`. If operator registers `[rf_lite, rf_smart]` and disables
 *      `rf_vision`, `rf_clinical_vision` MUST pick `rf_smart`, never `rf_lite`.
 *   2. Same guarantee applies to `rf_chairside_fast` (`fallbackRoles: ["rf_smart", "rf_vision"]`)
 *      when registered as `[rf_vision, rf_smart]` with `rf_lite` disabled.
 *   3. When the higher-priority fallback role exists but all its models are ineligible
 *      (foreign/disabled/evicted), resolution cleanly drops to the next fallback role.
 *   4. Duplicate route entries and overlapping models across fallback roles are deduplicated
 *      while keeping higher-priority role ordering and owner provider/maxOutputTokens.
 *   5. Slots with empty `fallbackRoles` (`flagship_vision_critic`, `stt_cloud_live`) remain
 *      Zod-valid and mark defaults in `deprecatedModels` when their primary role is absent.
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateEd25519KeyPair } from "../src/ed25519Auth.js";
import {
	ManifestSignerService,
	validateRelayManifestPayload,
	verifySignedManifestPayload,
	type RelayLlmRouteDescriptor,
} from "../src/services/manifestSigner.js";

describe("Batch215 — ManifestSignerService fallbackRoles priority order (6G)", () => {
	it("1. rf_clinical_vision selects rf_smart before rf_lite even when llmRoutes registers [rf_lite, rf_smart]", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2150,
		});

		const routesReversedOrder: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_lite",
				provider: "yandexgpt",
				models: ["yandexgpt-lite"],
				rfCompliant: true,
				maxOutputTokens: 2048,
				enabled: true,
			},
			{
				role: "rf_smart",
				provider: "gigachat",
				models: ["gigachat-pro-rf-smart"],
				rfCompliant: true,
				maxOutputTokens: 8192,
				enabled: true,
			},
			{
				role: "rf_vision",
				provider: "yandexgpt",
				models: ["yandexgpt-vision-disabled"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: false,
			},
		];

		signer.updateCatalog({ llmRoutes: routesReversedOrder });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		assert.deepEqual(snap.manifest.slots.rf_clinical_vision.models, [
			"gigachat-pro-rf-smart",
			"yandexgpt-lite",
		]);
		assert.equal(snap.manifest.slots.rf_clinical_vision.provider, "gigachat");
		assert.equal(snap.manifest.slots.rf_clinical_vision.maxOutputTokens, 8192);
	});

	it("2. rf_chairside_fast selects rf_smart before rf_vision even when llmRoutes registers [rf_vision, rf_smart]", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2151,
		});

		const routes: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_vision",
				provider: "salutespeech",
				models: ["salutespeech-v1"],
				rfCompliant: true,
				maxOutputTokens: 2048,
				enabled: true,
			},
			{
				role: "rf_smart",
				provider: "yandexgpt",
				models: ["yandexgpt-pro-rf"],
				rfCompliant: true,
				maxOutputTokens: 6144,
				enabled: true,
			},
		];

		signer.updateCatalog({ llmRoutes: routes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		assert.deepEqual(snap.manifest.slots.rf_chairside_fast.models, [
			"yandexgpt-pro-rf",
			"salutespeech-v1",
		]);
		assert.equal(snap.manifest.slots.rf_chairside_fast.provider, "yandexgpt");
		assert.equal(snap.manifest.slots.rf_chairside_fast.maxOutputTokens, 6144);
	});

	it("3. Deduplicates duplicate fallback routes & overlapping models while preserving priority order", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2152,
		});

		const sharedRoute: RelayLlmRouteDescriptor = {
			role: "rf_smart",
			provider: "gigachat",
			models: ["GigaChat-2-Max", "yandexgpt-shared"],
			rfCompliant: true,
			maxOutputTokens: 8192,
			enabled: true,
		};
		const routesWithDupes: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_lite",
				provider: "yandexgpt",
				models: ["yandexgpt-shared", "yandexgpt-lite"],
				rfCompliant: true,
				maxOutputTokens: 2048,
				enabled: true,
			},
			sharedRoute,
			{
				role: "rf_smart",
				provider: "yandexgpt",
				models: ["GigaChat-2-Max", "yandexgpt-smart-2"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
			sharedRoute,
		];

		signer.updateCatalog({ llmRoutes: routesWithDupes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);

		assert.deepEqual(snap.manifest.slots.rf_clinical_vision.models, [
			"GigaChat-2-Max",
			"yandexgpt-shared",
			"yandexgpt-smart-2",
			"yandexgpt-lite",
		]);
		assert.equal(snap.manifest.slots.rf_clinical_vision.provider, "gigachat");
	});

	it("4. Falls back to rf_lite when rf_smart has only ineligible foreign/disabled models", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2153,
		});

		const routes: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_lite",
				provider: "yandexgpt",
				models: ["yandexgpt-lite"],
				rfCompliant: true,
				maxOutputTokens: 2048,
				enabled: true,
			},
			{
				role: "rf_smart",
				provider: "yandexgpt",
				models: ["gemini-3.8-flash"],
				rfCompliant: true,
				maxOutputTokens: 8192,
				enabled: true,
			},
		];

		signer.updateCatalog({ llmRoutes: routes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.deepEqual(snap.manifest.slots.rf_clinical_vision.models, ["yandexgpt-lite"]);
		assert.equal(snap.manifest.slots.rf_clinical_vision.provider, "yandexgpt");
	});

	it("5. Slots with empty fallbackRoles remain schema-valid and mark defaults deprecated when primary is absent", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2154,
		});

		signer.updateCatalog({
			llmRoutes: [
				{
					role: "smart",
					provider: "agentrouter",
					models: ["deepseek-v4.1-flash"],
					rfCompliant: false,
					maxOutputTokens: 8192,
					enabled: true,
				},
			],
		});
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		assert.deepEqual(
			snap.manifest.slots.flagship_vision_critic.deprecatedModels,
			snap.manifest.slots.flagship_vision_critic.models,
		);
		assert.deepEqual(
			snap.manifest.slots.stt_cloud_live.deprecatedModels,
			snap.manifest.slots.stt_cloud_live.models,
		);
	});
});
