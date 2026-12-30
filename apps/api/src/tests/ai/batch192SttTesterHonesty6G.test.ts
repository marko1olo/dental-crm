/**
 * @file apps/api/src/tests/ai/batch192SttTesterHonesty6G.test.ts
 * @description 6G regression & mutation-killing tests for runAiVoiceTester honesty on future/unknown STT providers:
 *   1. In `anonymized_cloud`, `deepgram_streaming`, `cloudflare_whisper`, `salutespeech-v2`, and `future_stt_v9`
 *      (both via `settings` and `overrides.provider`) return honest `not_configured` / `AI_VOICE_PROBE_UNSUPPORTED`
 *      with 0 outbound fetches — even when Sealed Gateway URL/token or an explicit BYOK key is configured
 *      (never falsely reporting "Подключено" and never sending a foreign BYOK key to Google).
 *   2. In `rf_only`, foreign/unknown STT providers (`deepgram_streaming`, `future_stt_v9`) remain fail-closed
 *      blocked with `AI_PRIVACY_RF_ONLY_BLOCKED` and 0 outbound fetches (whether in `overrides.provider` OR `settings`).
 *   3. In `rf_only`, RF-named providers without a native probe (`salutespeech-v2`) return honest
 *      `AI_VOICE_PROBE_UNSUPPORTED` with 0 outbound fetches (never fake `AI_GATEWAY_RF_OK` or `SPEECHKIT_KEY_MISSING`,
 *      and never sending a SaluteSpeech BYOK key to Yandex SpeechKit).
 *   4. A non-native STT provider explicitly confirmed by an active signed `stt_live` manifest route
 *      (server-managed, no BYOK key) may probe the Sealed Gateway; in `rf_only` it still requires both
 *      `rfCompliant: true` AND `isRfOrLocalAiTarget(...)`.
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	generateEd25519KeyPair,
	ManifestSignerService,
} from "../../../../cloud-relay/src/index.js";
import {
	applyModelManifestV2,
	resetModelManifestV2Cache,
} from "../../ai/modelManifestV2.js";
import { runAiVoiceTester } from "../../routes/settingsV2/testers/networkIntegrationTesters.js";
import type { TesterExecutionContext } from "../../routes/settingsV2/testers/testerUtils.js";

const ENV_KEYS = [
	"DENTE_AI_GATEWAY_URL",
	"DENTE_RF_AI_GATEWAY_URL",
	"DENTE_RF_GATEWAY_URL",
	"DENTE_AI_GATEWAY_TOKEN",
	"DENTE_SEALED_GATEWAY_TOKEN",
	"DENTE_AI_GATEWAY_LICENSE_ID",
	"DENTE_AI_GATEWAY_PRIVATE_KEY_PEM",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"GEMINI_API_KEY",
	"GROQ_API_KEY",
] as const;

let orgCounter = 0;

function makeCtx(params: {
	readonly settings?: ReadonlyMap<string, unknown>;
	readonly secrets?: ReadonlyMap<string, string>;
	readonly overrides?: TesterExecutionContext["overrides"];
	readonly fetchFn: typeof fetch;
}): TesterExecutionContext {
	orgCounter += 1;
	return {
		organizationId: `b192-stt-tester-org-${orgCounter}`,
		canonicalTarget: "ai_voice",
		rawTarget: "ai_voice",
		settings: params.settings ?? new Map(),
		secrets: params.secrets ?? new Map(),
		overrides: params.overrides ?? {},
		fetchFn: params.fetchFn,
	};
}

describe("Batch 192: runAiVoiceTester honesty for unknown/future STT providers (6G)", () => {
	const savedEnv: Record<string, string | undefined> = {};

	beforeEach(() => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		resetModelManifestV2Cache();
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		resetModelManifestV2Cache();
	});

	it("1. anonymized_cloud returns honest AI_VOICE_PROBE_UNSUPPORTED (0 fetches) even with Sealed Gateway or BYOK key", async () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://relay.dentecrm.test/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "DGT1.synth.b192.token";

		const fetchCalls: string[] = [];
		const fetchFn: typeof fetch = async (input) => {
			fetchCalls.push(String(input));
			return new Response("{}", { status: 200 });
		};

		const unknownProviders = [
			"deepgram_streaming",
			"cloudflare_whisper",
			"salutespeech-v2",
			"future_stt_v9",
		] as const;

		for (const provider of unknownProviders) {
			const fromSettings = await runAiVoiceTester(
				makeCtx({
					settings: new Map<string, unknown>([
						["ai.privacy.compliance_mode", "anonymized_cloud"],
						["ai.voice.stt_provider", provider],
					]),
					fetchFn,
				}),
			);
			assert.equal(fromSettings.ok, false, `Expected ok=false for ${provider} from settings`);
			assert.equal(fromSettings.status, "not_configured");
			assert.equal(fromSettings.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");
			assert.equal(fromSettings.metadata?.probeSupported, false);
			assert.equal(fromSettings.summaryRu.includes("Подключено"), false);
			assert.equal(fromSettings.summaryRu.includes(provider), false);

			const synthByok = `synth_secret_${provider}_key_0001`;
			const fromOverride = await runAiVoiceTester(
				makeCtx({
					overrides: { provider, apiKey: synthByok },
					fetchFn,
				}),
			);
			assert.equal(fromOverride.ok, false);
			assert.equal(fromOverride.status, "not_configured");
			assert.equal(fromOverride.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");
			assert.equal(fromOverride.summaryRu.includes(synthByok), false);
		}

		assert.equal(
			fetchCalls.length,
			0,
			`Expected 0 outbound fetches (no fake relay /ready or Google key leak), got ${fetchCalls.join(", ")}`,
		);
	});

	it("2. rf_only keeps foreign/unknown providers fail-closed blocked and rejects unprobed RF providers honestly", async () => {
		process.env.DENTE_RF_AI_GATEWAY_URL = "https://relay.dentecrm.test/rf-gateway/v1";
		const fetchCalls: string[] = [];
		const fetchFn: typeof fetch = async (input) => {
			fetchCalls.push(String(input));
			return new Response("{}", { status: 200 });
		};

		for (const blocked of ["deepgram_streaming", "future_stt_v9", "cloudflare_whisper"] as const) {
			const viaOverride = await runAiVoiceTester(
				makeCtx({
					settings: new Map<string, unknown>([["ai.privacy.compliance_mode", "rf_only"]]),
					overrides: { provider: blocked },
					fetchFn,
				}),
			);
			assert.equal(viaOverride.ok, false);
			assert.equal(viaOverride.status, "error");
			assert.equal(viaOverride.technicalDetail?.code, "AI_PRIVACY_RF_ONLY_BLOCKED");

			const viaSettings = await runAiVoiceTester(
				makeCtx({
					settings: new Map<string, unknown>([
						["ai.privacy.compliance_mode", "rf_only"],
						["ai.voice.stt_provider", blocked],
					]),
					fetchFn,
				}),
			);
			assert.equal(viaSettings.ok, false);
			assert.equal(viaSettings.status, "error");
			assert.equal(viaSettings.technicalDetail?.code, "AI_PRIVACY_RF_ONLY_BLOCKED");
		}

		// RF-named provider without native probe or manifest stt_live confirmation -> honest unsupported, never fake RF OK or SpeechKit leak
		const saluteNoKey = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([
					["ai.privacy.compliance_mode", "rf_only"],
					["ai.voice.stt_provider", "salutespeech-v2"],
				]),
				fetchFn,
			}),
		);
		assert.equal(saluteNoKey.ok, false);
		assert.equal(saluteNoKey.status, "not_configured");
		assert.equal(saluteNoKey.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");

		const saluteWithByok = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([["ai.privacy.compliance_mode", "rf_only"]]),
				overrides: { provider: "salutespeech-v2", apiKey: "synth_salute_byok_0001" },
				fetchFn,
			}),
		);
		assert.equal(saluteWithByok.ok, false);
		assert.equal(saluteWithByok.status, "not_configured");
		assert.equal(saluteWithByok.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");

		// Foreign endpoint override remains fail-closed blocked
		const badEndpoint = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([["ai.privacy.compliance_mode", "rf_only"]]),
				overrides: { endpointUrl: "https://relay.dentecrm.test/ai-gateway/v1" },
				fetchFn,
			}),
		);
		assert.equal(badEndpoint.ok, false);
		assert.equal(badEndpoint.status, "error");
		assert.equal(badEndpoint.technicalDetail?.code, "AI_PRIVACY_RF_ONLY_BLOCKED");

		assert.equal(fetchCalls.length, 0);
	});

	it("3. Allows Sealed Gateway probe ONLY when enabled manifest stt_live route confirms provider (and respects rf_only + BYOK guards)", async () => {
		process.env.DENTE_AI_GATEWAY_URL = "https://relay.dentecrm.test/ai-gateway/v1";
		process.env.DENTE_RF_AI_GATEWAY_URL = "https://relay.dentecrm.test/rf-gateway/v1";
		const keys = generateEd25519KeyPair();
		const signer = new ManifestSignerService({
			privateKeyPem: keys.privateKeyPem,
			publicKeyPem: keys.publicKeyPem,
			initialManifestSeq: 1927,
			llmRoutes: [
				{
					role: "stt_live",
					provider: "future_stt_v9",
					models: ["future-stt-1"],
					rfCompliant: true, // Spoofed flag: must STILL be blocked by isRfOrLocalAiTarget in rf_only!
					maxOutputTokens: 2048,
					enabled: true,
				},
				{
					role: "stt_live",
					provider: "salutespeech-v2",
					models: ["salutespeech-stream-2"],
					rfCompliant: true,
					maxOutputTokens: 2048,
					enabled: true,
				},
			],
		});
		applyModelManifestV2(signer.getSignedManifestSnapshot().manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});

		const calls: string[] = [];
		const fetchFn: typeof fetch = async (input) => {
			calls.push(String(input));
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};

		// Server-managed anonymized_cloud + manifest-confirmed stt_live route -> probes Sealed Gateway
		const cloudOk = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([
					["ai.privacy.compliance_mode", "anonymized_cloud"],
					["ai.voice.stt_provider", "future_stt_v9"],
				]),
				fetchFn,
			}),
		);
		assert.equal(cloudOk.ok, true);
		assert.equal(cloudOk.technicalDetail?.code, "AI_GATEWAY_OK");
		assert.equal(calls.length, 1);

		// Explicit BYOK key on future_stt_v9 MUST NOT fall through to googleapis.com even when manifest confirms relay route
		const byokUnsupported = await runAiVoiceTester(
			makeCtx({
				overrides: { provider: "future_stt_v9", apiKey: "synth_future_byok_0002" },
				fetchFn,
			}),
		);
		assert.equal(byokUnsupported.ok, false);
		assert.equal(byokUnsupported.status, "not_configured");
		assert.equal(byokUnsupported.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");
		assert.equal(calls.length, 1);

		// Spoofed rfCompliant=true on foreign future_stt_v9 MUST remain blocked in rf_only
		const rfBlocked = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([
					["ai.privacy.compliance_mode", "rf_only"],
					["ai.voice.stt_provider", "future_stt_v9"],
				]),
				fetchFn,
			}),
		);
		assert.equal(rfBlocked.ok, false);
		assert.equal(rfBlocked.status, "error");
		assert.equal(rfBlocked.technicalDetail?.code, "AI_PRIVACY_RF_ONLY_BLOCKED");
		assert.equal(calls.length, 1);

		// Genuine RF manifest-confirmed stt_live route probes /rf-gateway ready
		const rfSaluteOk = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([
					["ai.privacy.compliance_mode", "rf_only"],
					["ai.voice.stt_provider", "salutespeech-v2"],
				]),
				fetchFn,
			}),
		);
		assert.equal(rfSaluteOk.ok, true);
		assert.equal(rfSaluteOk.technicalDetail?.code, "AI_GATEWAY_RF_OK");
		assert.equal(calls.length, 2);

		// RF-named stt_live route marked rfCompliant=false MUST NOT trigger /rf-gateway probe
		signer.updateCatalog({
			llmRoutes: [
				{
					role: "stt_live",
					provider: "salutespeech-v2",
					models: ["salutespeech-stream-2"],
					rfCompliant: false,
					maxOutputTokens: 2048,
					enabled: true,
				},
			],
		});
		applyModelManifestV2(signer.getSignedManifestSnapshot().manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		const afterNonRfFlag = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([
					["ai.privacy.compliance_mode", "rf_only"],
					["ai.voice.stt_provider", "salutespeech-v2"],
				]),
				fetchFn,
			}),
		);
		assert.equal(afterNonRfFlag.ok, false);
		assert.equal(afterNonRfFlag.status, "not_configured");
		assert.equal(afterNonRfFlag.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");
		assert.equal(calls.length, 2);

		// Disabling the stt_live route immediately reverts to honest AI_VOICE_PROBE_UNSUPPORTED
		signer.updateCatalog({ llmRoutes: [] });
		applyModelManifestV2(signer.getSignedManifestSnapshot().manifest, {
			publicKeyPem: keys.publicKeyPem,
			requireSignature: true,
		});
		const afterDisable = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([
					["ai.privacy.compliance_mode", "rf_only"],
					["ai.voice.stt_provider", "salutespeech-v2"],
				]),
				fetchFn,
			}),
		);
		assert.equal(afterDisable.ok, false);
		assert.equal(afterDisable.status, "not_configured");
		assert.equal(afterDisable.technicalDetail?.code, "AI_VOICE_PROBE_UNSUPPORTED");
		assert.equal(calls.length, 2);
	});

	it("4. Routes settings-level groq provider with explicit BYOK key to Groq instead of Google", async () => {
		let capturedUrl = "";
		let capturedAuth: string | null = null;
		const synthGroqKey = "gsk_synth_b192_settings_groq_key_0001";
		const res = await runAiVoiceTester(
			makeCtx({
				settings: new Map<string, unknown>([["ai.voice.stt_provider", "groq"]]),
				overrides: { apiKey: synthGroqKey },
				fetchFn: async (input, init) => {
					capturedUrl = String(input);
					capturedAuth = new Headers(init?.headers).get("authorization");
					return new Response(JSON.stringify({ data: [] }), { status: 200 });
				},
			}),
		);
		assert.equal(res.ok, true);
		assert.equal(res.technicalDetail?.code, "AI_VOICE_OK");
		assert.equal(capturedUrl, "https://api.groq.com/openai/v1/models");
		assert.equal(capturedAuth, `Bearer ${synthGroqKey}`);
	});
});
