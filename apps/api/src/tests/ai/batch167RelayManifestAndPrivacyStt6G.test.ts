/**
 * batch167RelayManifestAndPrivacyStt6G.test.ts
 *
 * 6G regression & mutation-killing suite for Batch167 (Parts A & B):
 * 1. Cross-app parity of `modelCapabilities.forbidsTemperature` across:
 *    - `packages/shared/src/ai/modelManifestTypes.ts` (`ModelCapabilitiesEntrySchema`, `ModelCapabilitiesMapSchema`, `ModelManifestV2Schema`)
 *    - `apps/cloud-relay/src/services/manifestSigner.ts` (`ManifestSignerService`, `validateRelayManifestPayload`, `verifySignedManifestPayload`)
 *    - `apps/api/src/ai/modelManifestV2.ts` (`applyModelManifestV2`, `resolveModelForbidsTemperatureFromManifest`)
 *    Covers signed Ed25519 round-trip, JSON wire round-trip, tamper rejection,
 *    `.strict()` schema validation, `updateCatalog` hot-reload & clearing with `null`,
 *    and legacy manifest backward compatibility when `modelCapabilities` is omitted.
 * 2. `apps/api/src/ai/privacy/aiPrivacyFirewall.ts` (`normalizeSttProviderId`, `resolvePreferredSttProvider`):
 *    - Preserves future/custom STT provider IDs in `anonymized_cloud` (`deepgram_streaming`, `salutespeech-v2`, `future_stt_v9`).
 *    - Fails closed in `rf_only` and `disabled` by downgrading ALL foreign & unknown STT providers
 *      (including `gemini_live`, `deepgram_streaming`, `salute_gemini`, `future_stt_v9`) to `whisper_local`.
 *    - Preserves RF/local STT providers (`yandex_speechkit`, `salutespeech-v2`, `whisper_local`, `browser_fallback`, `vosk_local`, `on_device_stt`).
 *    - Rejects malformed/traversal/injection values back to safe defaults (`gemini_live` / `whisper_local`).
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	ModelCapabilitiesEntrySchema,
	ModelCapabilitiesMapSchema,
	ModelManifestV2Schema,
} from "@dental/shared/ai";
import {
	generateEd25519KeyPair,
	ManifestSignerService,
	validateRelayManifestPayload,
	verifySignedManifestPayload,
	type RelayModelManifestV2,
} from "../../../../cloud-relay/src/index.js";
import {
	applyModelManifestV2,
	resetModelManifestV2Cache,
	resolveModelForbidsTemperatureFromManifest,
} from "../../ai/modelManifestV2.js";
import {
	normalizeSttProviderId,
	resolveClinicAiPrivacyPolicy,
	resolvePreferredSttProvider,
	runWithAiPrivacyContext,
} from "../../ai/privacy/aiPrivacyFirewall.js";

describe("Batch167 — Relay Manifest modelCapabilities Parity & Privacy STT Resolution (6G)", () => {
	beforeEach(() => {
		resetModelManifestV2Cache();
	});

	afterEach(() => {
		resetModelManifestV2Cache();
	});

	it("1. shared/cloud-relay/api round-trip signed modelCapabilities.forbidsTemperature and reject tampering/unknown keys", () => {
		const keys = generateEd25519KeyPair();
		const capabilities = {
			"future-think-9000": { forbidsTemperature: true },
			"gpt-5-chat": { forbidsTemperature: false },
			"empty-caps": {},
		};

		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1670,
			modelCapabilities: capabilities,
		});

		const snap = signer.getSignedManifestSnapshot();
		assert.deepEqual(snap.manifest.modelCapabilities, capabilities);
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(ModelManifestV2Schema.safeParse(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);

		// Simulate exact JSON HTTP wire round-trip from cloud-relay to API
		const wireParsed: unknown = JSON.parse(snap.jsonBody);
		assert.equal(validateRelayManifestPayload(wireParsed).success, true);
		const applied = applyModelManifestV2(wireParsed, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		assert.equal(applied.manifestSeq, 1670);
		assert.equal(resolveModelForbidsTemperatureFromManifest("future-think-9000"), true);
		assert.equal(resolveModelForbidsTemperatureFromManifest("gpt-5-chat"), false);
		assert.equal(resolveModelForbidsTemperatureFromManifest("empty-caps"), null);
		assert.equal(resolveModelForbidsTemperatureFromManifest("undeclared-model"), null);

		// Tampering modelCapabilities MUST break Ed25519 verification on BOTH ends
		const tamperedVariants: RelayModelManifestV2[] = [
			{
				...snap.manifest,
				modelCapabilities: {
					...capabilities,
					"future-think-9000": { forbidsTemperature: false },
				},
			},
			{
				...snap.manifest,
				modelCapabilities: {
					...capabilities,
					"injected-model": { forbidsTemperature: true },
				},
			},
			{
				...snap.manifest,
				modelCapabilities: {
					"gpt-5-chat": { forbidsTemperature: false },
				},
			},
		];
		for (const tampered of tamperedVariants) {
			assert.equal(verifySignedManifestPayload(tampered, keys.publicKeyPem), false);
			assert.throws(
				() =>
					applyModelManifestV2(tampered, {
						publicKeyPem: keys.publicKeyPem,
						requireSignature: true,
					}),
				/MANIFEST_SIGNATURE_INVALID/,
			);
		}

		// Strict schema validation on entry/map/manifest/updateCatalog
		assert.equal(
			ModelCapabilitiesEntrySchema.safeParse({ forbidsTemperature: true, extra: 1 }).success,
			false,
		);
		assert.equal(
			ModelCapabilitiesEntrySchema.safeParse({ forbidsTemperature: "yes" }).success,
			false,
		);
		assert.equal(
			ModelCapabilitiesMapSchema.safeParse({ "": { forbidsTemperature: true } }).success,
			false,
		);
		assert.equal(
			ModelCapabilitiesMapSchema.safeParse({
				["m".repeat(161)]: { forbidsTemperature: true },
			}).success,
			false,
		);

		const callUpdateRaw = (payload: Record<string, unknown>): void => {
			Reflect.apply(signer.updateCatalog, signer, [payload]);
		};
		assert.throws(() => {
			callUpdateRaw({
				modelCapabilities: { "bad-entry": { forbidsTemperature: true, extra: true } },
			});
		});
		assert.throws(() => {
			callUpdateRaw({
				modelCapabilities: { "bad-type": { forbidsTemperature: 1 } },
			});
		});

		// Hot-reload updateCatalog updates modelCapabilities and bumps seq
		const nextSeq = signer.updateCatalog({
			modelCapabilities: { "nova-reasoner-x": { forbidsTemperature: true } },
		});
		assert.equal(nextSeq, 1671);
		const updatedSnap = signer.getSignedManifestSnapshot();
		assert.deepEqual(updatedSnap.manifest.modelCapabilities, {
			"nova-reasoner-x": { forbidsTemperature: true },
		});
		assert.equal(verifySignedManifestPayload(updatedSnap.manifest, keys.publicKeyPem), true);
		const appliedUpdated = applyModelManifestV2(updatedSnap.manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		assert.equal(appliedUpdated.manifestSeq, 1671);
		assert.equal(resolveModelForbidsTemperatureFromManifest("nova-reasoner-x"), true);
		assert.equal(resolveModelForbidsTemperatureFromManifest("future-think-9000"), null);

		// Clearing with null omits modelCapabilities cleanly (legacy compat)
		const clearedSeq = signer.updateCatalog({ modelCapabilities: null });
		assert.equal(clearedSeq, 1672);
		const clearedSnap = signer.getSignedManifestSnapshot();
		assert.equal("modelCapabilities" in clearedSnap.manifest, false);
		assert.equal(validateRelayManifestPayload(clearedSnap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(clearedSnap.manifest, keys.publicKeyPem), true);
		const appliedCleared = applyModelManifestV2(clearedSnap.manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		assert.equal(appliedCleared.manifestSeq, 1672);
		assert.equal(resolveModelForbidsTemperatureFromManifest("nova-reasoner-x"), null);
	});

	it("2. default/legacy manifest without modelCapabilities remains valid across shared, cloud-relay, and api", () => {
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1680,
		});
		const snap = signer.getSignedManifestSnapshot();
		assert.equal("modelCapabilities" in snap.manifest, false);
		assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
		assert.equal(verifySignedManifestPayload(snap.manifest, keys.publicKeyPem), true);
		const applied = applyModelManifestV2(snap.manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		assert.equal(applied.manifestSeq, 1680);
		assert.equal("modelCapabilities" in applied, false);
	});

	it("3. normalizeSttProviderId and resolvePreferredSttProvider preserve future IDs while failing closed in rf_only/disabled", async () => {
		assert.equal(normalizeSttProviderId("  SaluteSpeech-V2  "), "salutespeech-v2");
		assert.equal(normalizeSttProviderId("  DEEPGRAM_STREAMING "), "deepgram_streaming");
		assert.equal(normalizeSttProviderId("future.stt-v9"), "future.stt-v9");

		for (const badValue of [
			"",
			"   ",
			null,
			undefined,
			123,
			"../evil",
			"foo..bar",
			".leadingdot",
			"has space",
			"openai' OR 1=1",
			"a".repeat(65),
		]) {
			assert.equal(
				normalizeSttProviderId(badValue),
				null,
				`Expected null for invalid STT provider: ${String(badValue)}`,
			);
			assert.equal(resolvePreferredSttProvider(badValue, "anonymized_cloud"), "gemini_live");
			assert.equal(resolvePreferredSttProvider(badValue, "rf_only"), "whisper_local");
			assert.equal(resolvePreferredSttProvider(badValue, "disabled"), "whisper_local");
		}

		// anonymized_cloud preserves both known and future/custom STT provider IDs
		for (const providerId of [
			"gemini_live",
			"yandex_speechkit",
			"whisper_local",
			"browser_fallback",
			"deepgram_streaming",
			"groq_whisper",
			"openai_transcribe",
			"cloudflare_whisper",
			"salutespeech-v2",
			"future_stt_v9",
		]) {
			assert.equal(
				resolvePreferredSttProvider(providerId, "anonymized_cloud"),
				providerId,
				`anonymized_cloud must preserve ${providerId}`,
			);
		}

		// rf_only and disabled MUST downgrade ALL foreign and unknown providers to whisper_local
		for (const mode of ["rf_only", "disabled"] as const) {
			for (const blocked of [
				"gemini_live",
				"deepgram_streaming",
				"groq_whisper",
				"openai_transcribe",
				"cloudflare_whisper",
				"future_unknown_stt_v9",
				"salute_gemini",
			]) {
				assert.equal(
					resolvePreferredSttProvider(blocked, mode),
					"whisper_local",
					`${mode} must fail-closed downgrade ${blocked} -> whisper_local`,
				);
			}

			// RF / on-device / local providers remain allowed
			for (const allowed of [
				"yandex_speechkit",
				"salutespeech-v2",
				"whisper_local",
				"browser_fallback",
				"vosk_local",
				"on_device_stt",
			]) {
				assert.equal(
					resolvePreferredSttProvider(allowed, mode),
					allowed,
					`${mode} must keep sovereign/local provider ${allowed}`,
				);
			}
		}

		// Fallback policy path without DB org UUID stays aligned
		const defaultPolicy = await runWithAiPrivacyContext(
			{ privacyMode: "anonymized_cloud" },
			() => resolveClinicAiPrivacyPolicy(null),
		);
		assert.equal(defaultPolicy.preferredSttProvider, "gemini_live");

		const rfFallbackPolicy = await runWithAiPrivacyContext(
			{ privacyMode: "rf_only" },
			() => resolveClinicAiPrivacyPolicy(null),
		);
		assert.equal(rfFallbackPolicy.preferredSttProvider, "whisper_local");
	});
});
