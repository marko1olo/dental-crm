/**
 * @file apps/cloud-relay/tests/batch223ManifestKeptDefaultLead6G.test.ts
 * @description 6G regression & mutation-killing tests for Batch223:
 *   `ManifestSignerService.resolveSlotDescriptor` must only apply `keptDefaultLead`
 *   when `candidateRoutes === primaryRoutes`. When a fallback role is selected
 *   (e.g. `rf_smart` for `rf_clinical_vision`, `smart` for `chairside_fast`, or
 *   `vision` for `photo_triage_vision`) and its lead model happens to match
 *   `spec.defaultModels[0]` and `spec.defaultProvider`, the fallback route's explicit
 *   `maxOutputTokens` MUST NOT be overwritten back down to `spec.defaultMaxOutputTokens`.
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateEd25519KeyPair } from "../src/ed25519Auth.js";
import {
	DEFAULT_RELAY_LLM_ROUTES,
	ManifestSignerService,
	validateRelayManifestPayload,
	verifySignedManifestPayload,
	type RelayLlmRouteDescriptor,
} from "../src/services/manifestSigner.js";

function cloneDefaultRoutes(): RelayLlmRouteDescriptor[] {
	return DEFAULT_RELAY_LLM_ROUTES.map((route) => ({
		...route,
		models: [...route.models],
	}));
}

describe("Batch223 — ManifestSignerService keptDefaultLead fallback maxOutputTokens guard (6G)", () => {
	it("1. rf_clinical_vision keeps rf_smart maxOutputTokens=8192 even when model & provider match defaultModels[0]", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2230,
		});

		const routes: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_vision",
				provider: "gigachat",
				models: ["GigaChat-2-Max"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: false,
			},
			{
				role: "rf_smart",
				provider: "gigachat",
				models: ["GigaChat-2-Max"],
				rfCompliant: true,
				maxOutputTokens: 8192,
				enabled: true,
			},
		];

		signer.updateCatalog({ llmRoutes: routes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		assert.deepEqual(snap.manifest.slots.rf_clinical_vision.models, ["GigaChat-2-Max"]);
		assert.equal(snap.manifest.slots.rf_clinical_vision.provider, "gigachat");
		assert.equal(snap.manifest.slots.rf_clinical_vision.maxOutputTokens, 8192);
	});

	it("2. rf_smart alias provider 'sber' canonicalized to 'gigachat' also preserves maxOutputTokens=8192", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2231,
		});

		signer.updateCatalog({
			llmRoutes: [
				{
					role: "rf_smart",
					provider: "sber",
					models: ["GigaChat-2-Max"],
					rfCompliant: true,
					maxOutputTokens: 8192,
					enabled: true,
				},
			],
		});

		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);
		assert.equal(snap.manifest.slots.rf_clinical_vision.provider, "gigachat");
		assert.equal(snap.manifest.slots.rf_clinical_vision.maxOutputTokens, 8192);
	});

	it("3. chairside_fast fallback to smart and photo_triage_vision fallback to vision keep fallback maxOutputTokens", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2232,
		});

		const routes = cloneDefaultRoutes().map((route) => {
			if (route.role === "lite" || route.role === "photo_triage") {
				return { ...route, enabled: false };
			}
			return route;
		});

		signer.updateCatalog({ llmRoutes: routes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		assert.equal(snap.manifest.slots.chairside_fast.models[0], "deepseek-v4.1-flash");
		assert.equal(snap.manifest.slots.chairside_fast.provider, "agentrouter");
		assert.equal(snap.manifest.slots.chairside_fast.maxOutputTokens, 8192);

		assert.equal(snap.manifest.slots.photo_triage_vision.models[0], "gemini-3.6-flash");
		assert.equal(snap.manifest.slots.photo_triage_vision.provider, "gemini");
		assert.equal(snap.manifest.slots.photo_triage_vision.maxOutputTokens, 4096);
	});

	it("4. Primary route with matching default lead keeps spec defaultMaxOutputTokens", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2233,
		});

		const routes = cloneDefaultRoutes().map((route) =>
			route.role === "photo_triage"
				? { ...route, maxOutputTokens: 2048 }
				: route,
		);

		signer.updateCatalog({ llmRoutes: routes });
		const snap = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(snap.manifest.slots.photo_triage_vision.models[0], "gemini-3.6-flash");
		assert.equal(snap.manifest.slots.photo_triage_vision.provider, "gemini");
		assert.equal(snap.manifest.slots.photo_triage_vision.maxOutputTokens, 1024);
	});
});
