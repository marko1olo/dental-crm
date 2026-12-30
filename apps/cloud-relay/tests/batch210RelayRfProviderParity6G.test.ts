/**
 * @file apps/cloud-relay/tests/batch210RelayRfProviderParity6G.test.ts
 * @description 6G regression & mutation-killing tests for Batch210:
 *   1. Single SSOT `RELAY_RF_CLOUD_PROVIDERS` (`yandexgpt`, `gigachat`, `salutespeech`).
 *   2. Honest alias canonicalization (`yandex`/`yandex_speechkit` -> `yandexgpt`,
 *      `sber` -> `gigachat`, `salute_speech` -> `salutespeech`).
 *   3. Local on-prem provider hints (`ollama`, `local*`, `vllm`, `lmstudio`, `llamacpp`, `rf_custom`)
 *      and local model prefixes (`ollama/`, `local/`, `vllm/`, `lmstudio/`, `llamacpp/`)
 *      return `null` in `inferProviderFromModelAndHint` and NEVER fall through to `"gemini"`.
 *   4. `resolveRfPolicyUpstreamRoute` blocks local on-prem hints even if model is allowlisted
 *      (403 `RF_ONLY_POLICY_VIOLATION` under `rf_only`, 403 `MODEL_NOT_ALLOWED` under `standard`)
 *      and routes canonicalized RF cloud aliases to sovereign RF endpoints with right keys.
 *   5. `ManifestSignerService` rejects local on-prem providers from RF cloud slots even when
 *      `rfCompliant: true`, and canonicalizes valid RF cloud alias providers in signed slots.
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
import {
	canonicalizeRelayRfCloudProvider,
	inferProviderFromModelAndHint,
	isLocalOnPremProviderHint,
	RELAY_RF_CLOUD_PROVIDERS,
	resolveRfPolicyUpstreamRoute,
} from "../src/services/rfPolicyRouter.js";

const LOCAL_PROVIDER_HINTS = [
	"ollama",
	"local",
	"local_ollama",
	"local_vllm",
	"local_sglang",
	"local_self_hosted",
	"local_custom_2030",
	"vllm",
	"lmstudio",
	"llamacpp",
	"rf_custom",
	"sglang",
	"whisper_local",
	"local_whisper",
	"vosk_local",
	"on_device_stt",
] as const;

describe("Batch210 — Cloud-Relay RF Cloud Provider Parity & Local Fail-Closed (6G)", () => {
	it("1. RELAY_RF_CLOUD_PROVIDERS holds only the 3 sovereign RF cloud providers", () => {
		assert.deepEqual(
			Array.from(RELAY_RF_CLOUD_PROVIDERS).sort(),
			["gigachat", "salutespeech", "yandexgpt"],
		);
		for (const localHint of LOCAL_PROVIDER_HINTS) {
			assert.equal(canonicalizeRelayRfCloudProvider(localHint), null);
			assert.equal(isLocalOnPremProviderHint(localHint), true);
		}
	});

	it("2. Canonicalizes RF cloud aliases honestly across yandexgpt, gigachat, and salutespeech", () => {
		assert.equal(canonicalizeRelayRfCloudProvider("yandex"), "yandexgpt");
		assert.equal(canonicalizeRelayRfCloudProvider("YANDEXGPT"), "yandexgpt");
		assert.equal(canonicalizeRelayRfCloudProvider("  yandex_speechkit  "), "yandexgpt");
		assert.equal(canonicalizeRelayRfCloudProvider("gigachat"), "gigachat");
		assert.equal(canonicalizeRelayRfCloudProvider("sber"), "gigachat");
		assert.equal(canonicalizeRelayRfCloudProvider("salutespeech"), "salutespeech");
		assert.equal(canonicalizeRelayRfCloudProvider("salute_speech"), "salutespeech");
		assert.equal(canonicalizeRelayRfCloudProvider("gemini"), null);
		assert.equal(canonicalizeRelayRfCloudProvider(""), null);

		// inferProviderFromModelAndHint honors aliases even on opaque model IDs
		assert.equal(inferProviderFromModelAndHint("custom-rf-model", "yandex"), "yandexgpt");
		assert.equal(inferProviderFromModelAndHint("custom-rf-model", "yandex_speechkit"), "yandexgpt");
		assert.equal(inferProviderFromModelAndHint("custom-rf-model", "sber"), "gigachat");
		assert.equal(inferProviderFromModelAndHint("custom-rf-model", "salute_speech"), "salutespeech");
		assert.equal(inferProviderFromModelAndHint("claude-sonnet-4-20250514"), "anthropic");
	});

	it("3. Local on-prem hints and prefixes NEVER fall through to gemini", () => {
		for (const hint of LOCAL_PROVIDER_HINTS) {
			assert.equal(
				inferProviderFromModelAndHint("qwen2.5-vl:7b", hint),
				null,
				`providerHint="${hint}" must return null, never "gemini"`,
			);
			assert.equal(
				inferProviderFromModelAndHint("gemini-3.6-flash", hint),
				null,
				`Explicit local hint="${hint}" must take precedence over model fallback`,
			);
		}
		for (const localModel of [
			"ollama/qwen2.5-vl:7b",
			"local/llama3.1:8b",
			"vllm/qwen3-vl",
			"lmstudio/model-x",
			"llamacpp/model-y",
		]) {
			assert.equal(
				inferProviderFromModelAndHint(localModel),
				null,
				`Model prefix "${localModel}" must return null, never "gemini"`,
			);
		}
	});

	it("4. resolveRfPolicyUpstreamRoute blocks local providers and routes canonicalized RF aliases cleanly", () => {
		const allowlistWithLocal = new Set<string>([
			"qwen2.5-vl:7b",
			"ollama/qwen2.5-vl:7b",
			"yandexgpt-lite",
			"yandex-speechkit",
			"GigaChat-2",
			"salutespeech",
		]);

		for (const hint of ["ollama", "rf_custom", "local_vllm", "lmstudio", "llamacpp"] as const) {
			const rfBlocked = resolveRfPolicyUpstreamRoute({
				kind: "vision",
				model: "qwen2.5-vl:7b",
				providerHint: hint,
				licenseDataResidency: "rf_only",
				allowedModels: allowlistWithLocal,
			});
			assert.equal(rfBlocked.allowed, false);
			if (!rfBlocked.allowed) {
				assert.equal(rfBlocked.statusCode, 403);
				assert.equal(rfBlocked.code, "RF_ONLY_POLICY_VIOLATION");
			}

			const stdBlocked = resolveRfPolicyUpstreamRoute({
				kind: "chat",
				model: "qwen2.5-vl:7b",
				providerHint: hint,
				licenseDataResidency: "standard",
				allowedModels: allowlistWithLocal,
			});
			assert.equal(stdBlocked.allowed, false);
			if (!stdBlocked.allowed) {
				assert.equal(stdBlocked.statusCode, 403);
				assert.equal(stdBlocked.code, "MODEL_NOT_ALLOWED");
			}
		}

		const localPrefixBlocked = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			model: "ollama/qwen2.5-vl:7b",
			licenseDataResidency: "rf_only",
			allowedModels: allowlistWithLocal,
		});
		assert.equal(localPrefixBlocked.allowed, false);
		if (!localPrefixBlocked.allowed) {
			assert.equal(localPrefixBlocked.code, "RF_ONLY_POLICY_VIOLATION");
		}

		// Alias `yandex_speechkit` -> canonical `yandexgpt` + STT endpoint
		const yaAudio = resolveRfPolicyUpstreamRoute({
			kind: "audio",
			model: "yandex-speechkit",
			providerHint: "yandex_speechkit",
			licenseDataResidency: "rf_only",
			allowedModels: allowlistWithLocal,
			providerKeys: { yandexApiKey: "synth_secret_token_ya_1" },
		});
		assert.equal(yaAudio.allowed, true);
		if (yaAudio.allowed) {
			assert.equal(yaAudio.target.provider, "yandexgpt");
			assert.equal(yaAudio.target.rfCompliant, true);
			assert.equal(yaAudio.target.useEgressProxy, false);
			assert.equal(
				yaAudio.target.endpointUrl,
				"https://stt.api.cloud.yandex.net/speech/v1/stt:recognize",
			);
			assert.equal(yaAudio.target.authHeaderValue, "Api-Key synth_secret_token_ya_1");
		}

		// Alias `sber` -> canonical `gigachat` + gigachatApiKey (NOT salutespeech!)
		const sberChat = resolveRfPolicyUpstreamRoute({
			kind: "chat",
			model: "GigaChat-2",
			providerHint: "sber",
			licenseDataResidency: "rf_only",
			allowedModels: allowlistWithLocal,
			providerKeys: {
				gigachatApiKey: "synth_secret_token_gc_1",
				saluteSpeechApiKey: "synth_secret_token_ss_wrong",
			},
		});
		assert.equal(sberChat.allowed, true);
		if (sberChat.allowed) {
			assert.equal(sberChat.target.provider, "gigachat");
			assert.equal(sberChat.target.rfCompliant, true);
			assert.equal(sberChat.target.useEgressProxy, false);
			assert.equal(sberChat.target.authHeaderValue, "Bearer synth_secret_token_gc_1");
		}

		// Alias `salute_speech` -> canonical `salutespeech` + SmartSpeech endpoint
		const ssAudio = resolveRfPolicyUpstreamRoute({
			kind: "audio",
			model: "salutespeech",
			providerHint: "salute_speech",
			licenseDataResidency: "rf_only",
			allowedModels: allowlistWithLocal,
			providerKeys: { saluteSpeechApiKey: "synth_secret_token_ss_1" },
		});
		assert.equal(ssAudio.allowed, true);
		if (ssAudio.allowed) {
			assert.equal(ssAudio.target.provider, "salutespeech");
			assert.equal(ssAudio.target.rfCompliant, true);
			assert.equal(ssAudio.target.useEgressProxy, false);
			assert.equal(
				ssAudio.target.endpointUrl,
				"https://smartspeech.sber.ru/rest/v1/speech:recognize",
			);
			assert.equal(ssAudio.target.authHeaderValue, "Bearer synth_secret_token_ss_1");
		}
	});

	it("5. ManifestSignerService excludes local providers from RF cloud slots and canonicalizes RF cloud aliases", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 2100,
		});

		const localOnlyRfRoutes: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_vision",
				provider: "ollama",
				models: ["qwen2.5-vl:7b"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
			{
				role: "rf_lite",
				provider: "rf_custom",
				models: ["local-custom-lite"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
			{
				role: "rf_smart",
				provider: "local_vllm",
				models: ["vllm-med-7b"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
		];

		signer.updateCatalog({ llmRoutes: localOnlyRfRoutes });
		const snapLocal = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snapLocal.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snapLocal.manifest, keys.publicKeyPem), true);
		assert.equal(snapLocal.manifest.slots.rf_clinical_vision.models.includes("qwen2.5-vl:7b"), false);
		assert.deepEqual(
			snapLocal.manifest.slots.rf_clinical_vision.deprecatedModels,
			snapLocal.manifest.slots.rf_clinical_vision.models,
		);
		assert.equal(snapLocal.manifest.slots.rf_chairside_fast.models.includes("local-custom-lite"), false);
		assert.equal(snapLocal.manifest.slots.rf_chairside_fast.models.includes("vllm-med-7b"), false);
		assert.deepEqual(
			snapLocal.manifest.slots.rf_chairside_fast.deprecatedModels,
			snapLocal.manifest.slots.rf_chairside_fast.models,
		);

		// Alias RF cloud providers remain accepted and are canonicalized in signed slot descriptors
		const aliasRfRoutes: RelayLlmRouteDescriptor[] = [
			{
				role: "rf_lite",
				provider: "yandex_speechkit",
				models: ["yandex-speechkit"],
				rfCompliant: true,
				maxOutputTokens: 2048,
				enabled: true,
			},
			{
				role: "rf_smart",
				provider: "sber",
				models: ["GigaChat-2-Max"],
				rfCompliant: true,
				maxOutputTokens: 4096,
				enabled: true,
			},
			{
				role: "rf_vision",
				provider: "salute_speech",
				models: ["salutespeech"],
				rfCompliant: true,
				maxOutputTokens: 2048,
				enabled: true,
			},
		];
		signer.updateCatalog({ llmRoutes: aliasRfRoutes });
		const snapAlias = signer.getSignedManifestSnapshot();
		assert.equal(validateRelayManifestPayload(snapAlias.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snapAlias.manifest, keys.publicKeyPem), true);
		assert.equal(snapAlias.manifest.slots.rf_chairside_fast.provider, "yandexgpt");
		assert.deepEqual(snapAlias.manifest.slots.rf_chairside_fast.models, ["yandex-speechkit"]);
		assert.equal(snapAlias.manifest.slots.rf_clinical_vision.provider, "salutespeech");
		assert.deepEqual(snapAlias.manifest.slots.rf_clinical_vision.models, ["salutespeech"]);

		// When rf_vision and rf_lite are disabled, rf_clinical_vision falls back to rf_smart ("sber" -> "gigachat")
		signer.updateCatalog({
			llmRoutes: aliasRfRoutes.map((r) =>
				r.role === "rf_vision" || r.role === "rf_lite" ? { ...r, enabled: false } : r,
			),
		});
		const snapSberFallback = signer.getSignedManifestSnapshot();
		assert.equal(snapSberFallback.manifest.slots.rf_clinical_vision.provider, "gigachat");
		assert.deepEqual(snapSberFallback.manifest.slots.rf_clinical_vision.models, ["GigaChat-2-Max"]);
	});
});
