/**
 * @file apps/cloud-relay/tests/batch183RelayFailClosedAndManifestFailover6G.test.ts
 * @description 6G regression & negative-guard tests for Batch 183:
 *   1. Fail-closed parsing of AI_GATEWAY_ALLOWED_MODELS_JSON, AI_GATEWAY_MODELS,
 *      AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON, and sibling JSON key-map env vars
 *      (rejects [123], {}, [""], ["   "], null, malformed JSON without leaking raw input).
 *   2. Eviction of models removed from llmRoutes or cleared from default slots
 *      without `enabled: false`, including disabled->deleted non-resurrection,
 *      while keeping non-route DEFAULT_ALLOWED_MODELS entries & explicit pinned allowlists intact.
 *   3. Manifest-driven provider failover alias resolution (legacy default compatibility,
 *      future dynamic catalog hot-reload, anti-cross-tier guard, vertex_ai exclusion,
 *      explicit alias override, and allowlist/disabled-route fail-closed checks).
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createCloudRelayServer,
	generateEd25519KeyPair,
	loadCloudRelayServerConfigFromEnv,
	signAiGatewayHttpRequest,
} from "../src/index.js";
import {
	DEFAULT_RELAY_LLM_ROUTES,
	DEFAULT_RELAY_TTS_CLOUD_SLOT,
	ManifestSignerService,
} from "../src/services/manifestSigner.js";

const SYNTH_GEMINI_KEY = "AQ.SynthBatch183GeminiKey000011112222333344445555";
const SYNTH_AR_KEY = "sk-SynthBatch183ArKey0000111122223333";
const SYNTH_DL_KEY = "dl_sk_synth_b183_0000111122223333";
const SYNTH_SECRET_MARKER = "SYNTH_RAW_ENV_LEAK_GUARD_9911";

const MANAGED_ENV_KEYS = [
	"AI_GATEWAY_ALLOWED_MODELS_JSON",
	"AI_GATEWAY_MODELS",
	"AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON",
	"CLOUD_RELAY_CLINIC_PUBLIC_KEYS_JSON",
	"CONTROL_PLANE_RELEASE_ROOT_PUBLIC_KEYS_JSON",
	"GATEWAY_SESSION_TOKEN_PUBLIC_KEYS_JSON",
] as const;

function withEnv(overrides: Partial<Record<(typeof MANAGED_ENV_KEYS)[number], string | undefined>>, fn: () => void): void {
	const saved = new Map<string, string | undefined>();
	for (const key of MANAGED_ENV_KEYS) {
		saved.set(key, process.env[key]);
		Reflect.deleteProperty(process.env, key);
	}
	for (const [key, val] of Object.entries(overrides)) {
		if (val === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = val;
		}
	}
	try {
		fn();
	} finally {
		for (const key of MANAGED_ENV_KEYS) {
			const prev = saved.get(key);
			if (prev === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = prev;
			}
		}
	}
}

function cloneDefaultRoutes() {
	return DEFAULT_RELAY_LLM_ROUTES.map((r) => ({ ...r, models: [...r.models] }));
}

async function readErrorCode(res: Response): Promise<string | undefined> {
	const raw: unknown = await res.json();
	if (typeof raw !== "object" || raw === null) return undefined;
	const errObj = Reflect.get(raw, "error");
	if (typeof errObj !== "object" || errObj === null) return undefined;
	const code = Reflect.get(errObj, "code");
	return typeof code === "string" ? code : undefined;
}

describe("Batch 183: fail-closed env JSON, route eviction, and manifest-driven failover (6G)", () => {
	it("1. Fails closed on malformed or wrong-shape AI_GATEWAY_ALLOWED_MODELS_JSON and AI_GATEWAY_MODELS without leaking raw values", () => {
		for (const badSchema of ["[123]", "{}", '[""]', '["   "]', '["ok", ""]', "null", "123", '"alpha"']) {
			withEnv({ AI_GATEWAY_ALLOWED_MODELS_JSON: badSchema }, () => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					/Invalid AI_GATEWAY_ALLOWED_MODELS_JSON: schema validation failed/,
					`Expected fail-closed throw for ${badSchema}`,
				);
			});
		}

		withEnv(
			{ AI_GATEWAY_ALLOWED_MODELS_JSON: `${SYNTH_SECRET_MARKER}_NOT_JSON` },
			() => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					(err: unknown) => {
						assert.ok(err instanceof Error);
						assert.equal(err.message, "Invalid AI_GATEWAY_ALLOWED_MODELS_JSON: malformed JSON");
						assert.equal(err.message.includes(SYNTH_SECRET_MARKER), false);
						return true;
					},
				);
			},
		);

		// Note: Node 24 quotes raw unquoted tokens in SyntaxError.message (e.g. `{"k": SECRET}`)
		withEnv(
			{ AI_GATEWAY_ALLOWED_MODELS_JSON: `{"k": ${SYNTH_SECRET_MARKER}}` },
			() => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					(err: unknown) => {
						assert.ok(err instanceof Error);
						assert.equal(err.message, "Invalid AI_GATEWAY_ALLOWED_MODELS_JSON: malformed JSON");
						assert.equal(err.message.includes(SYNTH_SECRET_MARKER), false);
						return true;
					},
				);
			},
		);

		withEnv({ AI_GATEWAY_ALLOWED_MODELS_JSON: "[]" }, () => {
			const cfg = loadCloudRelayServerConfigFromEnv();
			assert.deepEqual(cfg.aiGateway?.allowedModels, []);
		});

		withEnv({ AI_GATEWAY_ALLOWED_MODELS_JSON: '[" alpha-1 ", "beta-2"]' }, () => {
			const cfg = loadCloudRelayServerConfigFromEnv();
			assert.deepEqual(cfg.aiGateway?.allowedModels, ["alpha-1", "beta-2"]);
		});

		// Legacy AI_GATEWAY_MODELS: JSON-looking bad values fail closed; CSV trims cleanly
		for (const badLegacy of ["[123]", "{}", `"${SYNTH_SECRET_MARKER}`, `{oops-${SYNTH_SECRET_MARKER}`]) {
			withEnv({ AI_GATEWAY_MODELS: badLegacy }, () => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					(err: unknown) => {
						assert.ok(err instanceof Error);
						assert.match(err.message, /Invalid AI_GATEWAY_MODELS:/);
						assert.equal(err.message.includes(SYNTH_SECRET_MARKER), false);
						return true;
					},
				);
			});
		}

		withEnv({ AI_GATEWAY_MODELS: "alpha-1, beta-2 , ," }, () => {
			const cfg = loadCloudRelayServerConfigFromEnv();
			assert.deepEqual(cfg.aiGateway?.allowedModels, ["alpha-1", "beta-2"]);
		});

		withEnv({ AI_GATEWAY_MODELS: " , , " }, () => {
			const cfg = loadCloudRelayServerConfigFromEnv();
			assert.deepEqual(cfg.aiGateway?.allowedModels, []);
		});
	});

	it("2. Fails closed on invalid AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON and sibling key-map env vars", () => {
		for (const badAlias of ["[]", '{"a": 123}', '{"a": ""}', '{"a": "vendor/../evil"}', '{"a": "vendor\\\\evil"}']) {
			withEnv({ AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON: badAlias }, () => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					/Invalid AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON: schema validation failed/,
					`Expected fail-closed throw for alias ${badAlias}`,
				);
			});
		}

		withEnv({ AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON: `{"broken": "${SYNTH_SECRET_MARKER}` }, () => {
			assert.throws(
				() => loadCloudRelayServerConfigFromEnv(),
				(err: unknown) => {
					assert.ok(err instanceof Error);
					assert.match(err.message, /Invalid AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON: malformed JSON/);
					assert.equal(err.message.includes(SYNTH_SECRET_MARKER), false);
					return true;
				},
			);
		});

		withEnv({ AI_GATEWAY_FAILOVER_MODEL_ALIASES_JSON: '{"aurora-v9": "acme/aurora-v9-0315"}' }, () => {
			const cfg = loadCloudRelayServerConfigFromEnv();
			assert.deepEqual(cfg.aiGateway?.manifest?.failoverModelAliases, {
				"aurora-v9": "acme/aurora-v9-0315",
			});
		});

		for (const envName of [
			"CLOUD_RELAY_CLINIC_PUBLIC_KEYS_JSON",
			"CONTROL_PLANE_RELEASE_ROOT_PUBLIC_KEYS_JSON",
			"GATEWAY_SESSION_TOKEN_PUBLIC_KEYS_JSON",
		] as const) {
			withEnv({ [envName]: "[123]" }, () => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					new RegExp(`Invalid ${envName}: schema validation failed`),
				);
			});
			withEnv({ [envName]: `{bad-${SYNTH_SECRET_MARKER}` }, () => {
				assert.throws(
					() => loadCloudRelayServerConfigFromEnv(),
					(err: unknown) => {
						assert.ok(err instanceof Error);
						assert.match(err.message, new RegExp(`Invalid ${envName}: malformed JSON`));
						assert.equal(err.message.includes(SYNTH_SECRET_MARKER), false);
						return true;
					},
				);
			});
		}
	});

	it("3. Evicts models deleted from llmRoutes or cleared from default slots, keeps disabled->deleted blocked, and preserves non-route defaults", async () => {
		const clinicKeys = generateEd25519KeyPair();
		let upstreamCount = 0;
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-b183-evict",
							orgId: "org-b183-evict",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: { geminiApiKeys: [SYNTH_GEMINI_KEY] },
				upstreamFetch: async () => {
					upstreamCount += 1;
					return new Response(
						JSON.stringify({
							choices: [{ message: { content: "ok" } }],
							usage: { prompt_tokens: 3, completion_tokens: 2 },
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});
		const addr = await server.start();
		try {
			const sendChat = async (model: string): Promise<Response> => {
				const body = Buffer.from(
					JSON.stringify({ model, messages: [{ role: "user", content: "ping" }] }),
					"utf8",
				);
				const sig = signAiGatewayHttpRequest({
					licenseId: "lic-b183-evict",
					privateKeyPem: clinicKeys.privateKeyPem,
					method: "POST",
					path: "/ai-gateway/v1/chat/completions",
					bodyBuffer: body,
				});
				return fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
					method: "POST",
					headers: { "content-type": "application/json", ...sig },
					body,
				});
			};

			assert.equal((await sendChat("gemini-3.6-flash")).status, 200);
			assert.equal((await sendChat("gemini-2.0-flash")).status, 200);
			assert.equal((await sendChat("gemini-3.8-flash-tts")).status, 200);
			assert.equal(upstreamCount, 3);

			// Remove gemini-3.6-flash from ALL enabled routes without adding enabled: false
			const withoutG36 = cloneDefaultRoutes().map((r) => ({
				...r,
				models: r.models.filter((m) => m !== "gemini-3.6-flash"),
			}));
			server.aiGateway.manifestSigner.updateCatalog({ llmRoutes: withoutG36 });
			const evictedRes = await sendChat("gemini-3.6-flash");
			assert.equal(evictedRes.status, 403);
			assert.equal(await readErrorCode(evictedRes), "MODEL_NOT_ALLOWED");
			// Non-route DEFAULT_ALLOWED_MODELS entry remains allowed for backward compatibility
			assert.equal((await sendChat("gemini-2.0-flash")).status, 200);
			// Updating an unrelated field keeps eviction intact
			server.aiGateway.manifestSigner.updateCatalog({
				thirdPartyStt: { groq_whisper: "whisper-large-v3-turbo" },
			});
			assert.equal((await sendChat("gemini-3.6-flash")).status, 403);

			// Re-adding gemini-3.6-flash restores access immediately
			server.aiGateway.manifestSigner.updateCatalog({ llmRoutes: cloneDefaultRoutes() });
			assert.equal((await sendChat("gemini-3.6-flash")).status, 200);

			// Disable gemini-3.6-flash, then delete the disabled route completely -> MUST stay 403
			server.aiGateway.manifestSigner.updateCatalog({
				llmRoutes: [
					...withoutG36,
					{
						role: "smart",
						provider: "gemini",
						models: ["gemini-3.6-flash"],
						rfCompliant: false,
						maxOutputTokens: 4096,
						enabled: false,
					},
				],
			});
			assert.equal((await sendChat("gemini-3.6-flash")).status, 403);
			server.aiGateway.manifestSigner.updateCatalog({ llmRoutes: withoutG36 });
			assert.equal((await sendChat("gemini-3.6-flash")).status, 403);

			// Remove gemini-3.8-flash from stt_live only while it stays in smart/vision -> NOT evicted
			const withoutG38InStt = withoutG36.map((r) =>
				r.role === "stt_live"
					? { ...r, models: r.models.filter((m) => m !== "gemini-3.8-flash") }
					: r,
			);
			server.aiGateway.manifestSigner.updateCatalog({ llmRoutes: withoutG38InStt });
			assert.equal((await sendChat("gemini-3.8-flash")).status, 200);

			// Clearing default ttsCloudSlot evicts default slot model even though it is in DEFAULT_ALLOWED_MODELS
			server.aiGateway.manifestSigner.updateCatalog({ ttsCloudSlot: null });
			assert.equal((await sendChat("gemini-3.8-flash-tts")).status, 403);
			server.aiGateway.manifestSigner.updateCatalog({
				ttsCloudSlot: {
					provider: DEFAULT_RELAY_TTS_CLOUD_SLOT.provider,
					models: [...DEFAULT_RELAY_TTS_CLOUD_SLOT.models],
					...(DEFAULT_RELAY_TTS_CLOUD_SLOT.maxOutputTokens !== undefined
						? { maxOutputTokens: DEFAULT_RELAY_TTS_CLOUD_SLOT.maxOutputTokens }
						: {}),
					...(DEFAULT_RELAY_TTS_CLOUD_SLOT.deprecatedModels !== undefined
						? { deprecatedModels: [...DEFAULT_RELAY_TTS_CLOUD_SLOT.deprecatedModels] }
						: {}),
				},
			});
			assert.equal((await sendChat("gemini-3.8-flash-tts")).status, 200);

			// Constructor custom llmRoutes evicts omitted default route models
			const customSigner = new ManifestSignerService({
				llmRoutes: [
					{
						role: "smart",
						provider: "gemini",
						models: ["custom-only-v1"],
						rfCompliant: false,
						maxOutputTokens: 4096,
						enabled: true,
					},
				],
			});
			assert.equal(customSigner.getEvictedModelIds().has("gemini-3.6-flash"), true);
			assert.equal(customSigner.getAllowedModelIds().has("custom-only-v1"), true);
		} finally {
			await server.stop();
		}
	});

	it("4. Resolves provider failover aliases from manifest/config with anti-cross-tier and vertex_ai guards", async () => {
		const defaultSigner = new ManifestSignerService();
		assert.equal(
			defaultSigner.resolveFailoverModelId("deepseek-v4.1-flash", "agentrouter"),
			"deepseek/deepseek-v4.1-flash-1214",
		);
		assert.equal(
			defaultSigner.resolveFailoverModelId("deepseek-v4.1-flash-1214", "agentrouter"),
			"deepseek/deepseek-v4.1-flash-1214",
		);
		// Different date snapshot must not silently remap to another snapshot
		assert.equal(
			defaultSigner.resolveFailoverModelId("deepseek-v4.1-flash-1017", "agentrouter"),
			"deepseek-v4.1-flash-1017",
		);
		// Non-date suffix tier and vertex_ai prefix must NEVER match
		const guardSigner = new ManifestSignerService({
			llmRoutes: [
				{
					role: "smart",
					provider: "agentrouter",
					models: [
						"comet-v5-flash",
						"vertex_ai/comet-v5-flash-0101",
						"acme/comet-v5-flash-lite",
					],
					rfCompliant: false,
					maxOutputTokens: 4096,
					enabled: true,
				},
			],
		});
		assert.equal(
			guardSigner.resolveFailoverModelId("comet-v5-flash", "agentrouter"),
			"comet-v5-flash",
		);

		// End-to-end HTTP failover uses a brand-new manifest model family without hardcoded code
		const clinicKeys = generateEd25519KeyPair();
		const captured: Array<{ url: string; model: unknown }> = [];
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-b183-fb",
							orgId: "org-b183-fb",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					agentRouterApiKeys: [SYNTH_AR_KEY],
					dlNewApiKeys: [SYNTH_DL_KEY],
				},
				upstreamFetch: async (url, init) => {
					const parsed = JSON.parse(
						typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
					) as { model?: unknown };
					captured.push({ url, model: parsed.model });
					if (url.includes("agentrouter.org")) {
						return new Response(JSON.stringify({ error: { message: "ip blocked" } }), {
							status: 403,
							headers: { "content-type": "application/json" },
						});
					}
					return new Response(
						JSON.stringify({
							choices: [{ message: { content: "fb-ok" } }],
							usage: { prompt_tokens: 4, completion_tokens: 2 },
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});
		server.aiGateway.manifestSigner.updateCatalog({
			llmRoutes: [
				{
					role: "smart",
					provider: "agentrouter",
					models: ["aurora-v9-fast", "aurora/aurora-v9-fast-0512"],
					rfCompliant: false,
					maxOutputTokens: 4096,
					enabled: true,
				},
			],
		});

		const addr = await server.start();
		try {
			const body = Buffer.from(
				JSON.stringify({
					model: "aurora-v9-fast",
					provider: "agentrouter",
					messages: [{ role: "user", content: "ping" }],
				}),
				"utf8",
			);
			const sig = signAiGatewayHttpRequest({
				licenseId: "lic-b183-fb",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: body,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...sig },
				body,
			});
			assert.equal(res.status, 200);
			assert.equal(captured[0]?.model, "aurora-v9-fast");
			assert.ok(captured[1]?.url.includes("api.dl.new"));
			assert.equal(captured[1]?.model, "aurora/aurora-v9-fast-0512");
		} finally {
			await server.stop();
		}
	});

	it("5. Explicit failoverModelAliases overrides manifest, while pinned allowlist or disabled alias blocks rewriting", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const capturedModels: unknown[] = [];
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				allowedModels: ["aurora-v9-fast"],
				manifest: {
					failoverModelAliases: {
						"AURORA-V9-FAST": "custom/aurora-v9-fast-9999",
					},
					llmRoutes: [
						{
							role: "smart",
							provider: "agentrouter",
							models: ["aurora-v9-fast", "aurora/aurora-v9-fast-0512"],
							rfCompliant: false,
							maxOutputTokens: 4096,
							enabled: true,
						},
					],
				},
				auth: {
					licenses: [
						{
							licenseId: "lic-b183-pin",
							orgId: "org-b183-pin",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					agentRouterApiKeys: [SYNTH_AR_KEY],
					dlNewApiKeys: [SYNTH_DL_KEY],
				},
				upstreamFetch: async (url, init) => {
					const parsed = JSON.parse(
						typeof init.body === "string" ? init.body : Buffer.from(init.body).toString("utf8"),
					) as { model?: unknown };
					capturedModels.push(parsed.model);
					if (url.includes("agentrouter.org")) {
						return new Response(JSON.stringify({ error: { message: "ip blocked" } }), {
							status: 403,
							headers: { "content-type": "application/json" },
						});
					}
					return new Response(
						JSON.stringify({
							choices: [{ message: { content: "pin-ok" } }],
							usage: { prompt_tokens: 4, completion_tokens: 2 },
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});
		assert.equal(
			server.aiGateway.manifestSigner.resolveFailoverModelId("aurora-v9-fast", "agentrouter"),
			"custom/aurora-v9-fast-9999",
		);
		const addr = await server.start();
		try {
			const body = Buffer.from(
				JSON.stringify({
					model: "aurora-v9-fast",
					provider: "agentrouter",
					messages: [{ role: "user", content: "ping" }],
				}),
				"utf8",
			);
			const sig = signAiGatewayHttpRequest({
				licenseId: "lic-b183-pin",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: body,
			});
			const res = await fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...sig },
				body,
			});
			assert.equal(res.status, 200);
			// Because allowedModels only permits aurora-v9-fast, failover MUST NOT rewrite to unpinned alias
			assert.deepEqual(capturedModels, ["aurora-v9-fast", "aurora-v9-fast"]);
		} finally {
			await server.stop();
		}

		// Disabled manifest candidate is skipped by resolveFailoverModelId
		const disabledAliasSigner = new ManifestSignerService({
			llmRoutes: [
				{
					role: "smart",
					provider: "agentrouter",
					models: ["aurora-v9-fast", "aurora/aurora-v9-fast-0512"],
					rfCompliant: false,
					maxOutputTokens: 4096,
					enabled: true,
				},
				{
					role: "smart",
					provider: "agentrouter",
					models: ["aurora/aurora-v9-fast-0512"],
					rfCompliant: false,
					maxOutputTokens: 4096,
					enabled: false,
				},
			],
		});
		// Note: enabled route contains the model so getDisabledModelIds() won't include it;
		// once removed from the enabled route, it becomes disabled and MUST be skipped.
		disabledAliasSigner.updateCatalog({
			llmRoutes: [
				{
					role: "smart",
					provider: "agentrouter",
					models: ["aurora-v9-fast"],
					rfCompliant: false,
					maxOutputTokens: 4096,
					enabled: true,
				},
				{
					role: "smart",
					provider: "agentrouter",
					models: ["aurora/aurora-v9-fast-0512"],
					rfCompliant: false,
					maxOutputTokens: 4096,
					enabled: false,
				},
			],
		});
		assert.equal(
			disabledAliasSigner.resolveFailoverModelId("aurora-v9-fast", "agentrouter"),
			"aurora-v9-fast",
		);
	});
});
