/**
 * @file apps/cloud-relay/tests/batch176RelayAllowedModels6G.test.ts
 * @description 6G regression & negative-guard tests for AiGatewayRouter dynamic allowedModels:
 *   1. Hot-adds ttsCloudSlot & sttLiveTranslateSlot models even when caller passes lower/equal
 *      manifestSeq (bumpManifestSeq always advances seq), then evicts them when slots are cleared.
 *   2. Disables and re-enables a DEFAULT_ALLOWED_MODELS entry via live updateCatalog().
 *   3. Keeps explicit config.allowedModels pinned (fail-closed operator override vs updateCatalog()).
 *   4. Empty explicit config.allowedModels: [] fails closed (blocks defaults & hot-added models).
 *   5. Blocks arbitrary unlisted models with 403 MODEL_NOT_ALLOWED and zero upstream fetches.
 *
 * SECURITY (Mandate 8af): 100% synthetic test keys ONLY — ZERO real credentials.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	createCloudRelayServer,
	generateEd25519KeyPair,
	signAiGatewayHttpRequest,
} from "../src/index.js";
import { DEFAULT_RELAY_LLM_ROUTES } from "../src/services/manifestSigner.js";

const SYNTH_GEMINI_KEY = "AQ.SynthBatch176RelayKey0000111122223333444455556666";

async function readErrorCode(res: Response): Promise<string | undefined> {
	const raw: unknown = await res.json();
	if (typeof raw !== "object" || raw === null) return undefined;
	const errObj = Reflect.get(raw, "error");
	if (typeof errObj !== "object" || errObj === null) return undefined;
	const code = Reflect.get(errObj, "code");
	return typeof code === "string" ? code : undefined;
}

async function withRelayHarness(
	allowedModels: readonly string[] | undefined,
	run: (ctx: {
		readonly server: ReturnType<typeof createCloudRelayServer>;
		readonly sendChat: (model: string) => Promise<Response>;
		readonly getUpstreamCount: () => number;
	}) => Promise<void>,
): Promise<void> {
	const clinicKeys = generateEd25519KeyPair();
	let upstreamCount = 0;

	const server = createCloudRelayServer({
		controlPlaneEnabled: false,
		silentLogs: true,
		aiGateway: {
			...(allowedModels !== undefined ? { allowedModels } : {}),
			auth: {
				licenses: [
					{
						licenseId: "lic-b176",
						orgId: "org-b176",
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
						choices: [{ message: { content: "ok-b176" } }],
						usage: { prompt_tokens: 4, completion_tokens: 2 },
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			},
		},
	});

	const addr = await server.start();
	try {
		const sendChat = async (model: string): Promise<Response> => {
			const payload = Buffer.from(
				JSON.stringify({ model, messages: [{ role: "user", content: "ping" }] }),
				"utf8",
			);
			const sig = signAiGatewayHttpRequest({
				licenseId: "lic-b176",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/v1/chat/completions",
				bodyBuffer: payload,
			});
			return fetch(`http://${addr.host}:${addr.port}/ai-gateway/v1/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...sig },
				body: payload,
			});
		};
		await run({ server, sendChat, getUpstreamCount: () => upstreamCount });
	} finally {
		await server.stop();
	}
}

describe("Batch 176: AiGatewayRouter dynamic allowedModels & explicit pin guards (6G)", () => {
	it("1. Hot-adds ttsCloudSlot & sttLiveTranslateSlot even with stale manifestSeq, then evicts on null", async () => {
		await withRelayHarness(undefined, async ({ server, sendChat, getUpstreamCount }) => {
			const initialSeq = server.aiGateway.manifestSigner.getCurrentSeq();

			const preTts = await sendChat("tts-99-hot");
			assert.equal(preTts.status, 403);
			assert.equal(await readErrorCode(preTts), "MODEL_NOT_ALLOWED");
			const preTranslate = await sendChat("translate-99-hot");
			assert.equal(preTranslate.status, 403);
			assert.equal(await readErrorCode(preTranslate), "MODEL_NOT_ALLOWED");
			assert.equal(getUpstreamCount(), 0);

			// Passing a stale manifestSeq (1 <= initialSeq) must still strictly advance seq & refresh cache
			const nextSeq = server.aiGateway.manifestSigner.updateCatalog({
				manifestSeq: 1,
				ttsCloudSlot: { models: ["tts-99-hot"], provider: "gemini", maxOutputTokens: 2048 },
				sttLiveTranslateSlot: {
					models: ["translate-99-hot"],
					provider: "gemini",
					maxOutputTokens: 2048,
				},
			});
			assert.ok(nextSeq > initialSeq);
			assert.equal(server.aiGateway.getAllowedModels().has("tts-99-hot"), true);
			assert.equal(server.aiGateway.getAllowedModels().has("translate-99-hot"), true);

			assert.equal((await sendChat("tts-99-hot")).status, 200);
			assert.equal((await sendChat("translate-99-hot")).status, 200);
			assert.equal(getUpstreamCount(), 2);

			// Clearing the slots must immediately evict both dynamic models
			server.aiGateway.manifestSigner.updateCatalog({
				ttsCloudSlot: null,
				sttLiveTranslateSlot: null,
			});
			assert.equal(server.aiGateway.getAllowedModels().has("tts-99-hot"), false);
			assert.equal(server.aiGateway.getAllowedModels().has("translate-99-hot"), false);

			const postTts = await sendChat("tts-99-hot");
			assert.equal(postTts.status, 403);
			assert.equal(await readErrorCode(postTts), "MODEL_NOT_ALLOWED");
			const postTranslate = await sendChat("translate-99-hot");
			assert.equal(postTranslate.status, 403);
			assert.equal(await readErrorCode(postTranslate), "MODEL_NOT_ALLOWED");
			assert.equal(getUpstreamCount(), 2);
		});
	});

	it("2. Disables and re-enables a DEFAULT_ALLOWED_MODELS entry via live updateCatalog()", async () => {
		await withRelayHarness(undefined, async ({ server, sendChat, getUpstreamCount }) => {
			assert.equal((await sendChat("gemini-2.0-flash")).status, 200);
			assert.equal(getUpstreamCount(), 1);

			server.aiGateway.manifestSigner.updateCatalog({
				llmRoutes: [
					...DEFAULT_RELAY_LLM_ROUTES.map((r) => ({ ...r, models: [...r.models] })),
					{
						role: "lite",
						provider: "gemini",
						models: ["gemini-2.0-flash"],
						rfCompliant: false,
						maxOutputTokens: 2048,
						enabled: false,
					},
				],
			});
			const blocked = await sendChat("gemini-2.0-flash");
			assert.equal(blocked.status, 403);
			assert.equal(await readErrorCode(blocked), "MODEL_NOT_ALLOWED");
			assert.equal(getUpstreamCount(), 1);

			server.aiGateway.manifestSigner.updateCatalog({
				llmRoutes: DEFAULT_RELAY_LLM_ROUTES.map((r) => ({ ...r, models: [...r.models] })),
			});
			assert.equal((await sendChat("gemini-2.0-flash")).status, 200);
			assert.equal(getUpstreamCount(), 2);
		});
	});

	it("3. Explicit config.allowedModels stays pinned and cannot be expanded by updateCatalog()", async () => {
		await withRelayHarness(["pinned-alpha"], async ({ server, sendChat, getUpstreamCount }) => {
			assert.equal((await sendChat("pinned-alpha")).status, 200);
			assert.equal(getUpstreamCount(), 1);

			const defaultBlocked = await sendChat("gemini-2.0-flash");
			assert.equal(defaultBlocked.status, 403);
			assert.equal(await readErrorCode(defaultBlocked), "MODEL_NOT_ALLOWED");

			server.aiGateway.manifestSigner.updateCatalog({
				llmRoutes: [
					...DEFAULT_RELAY_LLM_ROUTES.map((r) => ({ ...r, models: [...r.models] })),
					{
						role: "smart",
						provider: "gemini",
						models: ["unpinned-hot"],
						rfCompliant: false,
						maxOutputTokens: 4096,
						enabled: true,
					},
				],
			});

			const hotBlocked = await sendChat("unpinned-hot");
			assert.equal(hotBlocked.status, 403);
			assert.equal(await readErrorCode(hotBlocked), "MODEL_NOT_ALLOWED");
			assert.equal(server.aiGateway.getAllowedModels().has("unpinned-hot"), false);
			assert.equal(server.aiGateway.getAllowedModels().size, 1);
			assert.equal(getUpstreamCount(), 1);
		});
	});

	it("4. Empty explicit config.allowedModels: [] fails closed and blocks defaults and hot models", async () => {
		await withRelayHarness([], async ({ server, sendChat, getUpstreamCount }) => {
			server.aiGateway.manifestSigner.updateCatalog({
				llmRoutes: [
					{
						role: "smart",
						provider: "gemini",
						models: ["hot-empty-bypass"],
						rfCompliant: false,
						maxOutputTokens: 4096,
						enabled: true,
					},
				],
			});

			const defRes = await sendChat("gemini-2.0-flash");
			assert.equal(defRes.status, 403);
			assert.equal(await readErrorCode(defRes), "MODEL_NOT_ALLOWED");
			const hotRes = await sendChat("hot-empty-bypass");
			assert.equal(hotRes.status, 403);
			assert.equal(await readErrorCode(hotRes), "MODEL_NOT_ALLOWED");
			assert.equal(server.aiGateway.getAllowedModels().size, 0);
			assert.equal(getUpstreamCount(), 0);
		});
	});

	it("5. Arbitrary unlisted model is rejected fail-closed with zero upstream fetches", async () => {
		await withRelayHarness(undefined, async ({ sendChat, getUpstreamCount }) => {
			const res = await sendChat("evil-unlisted-model-v9");
			assert.equal(res.status, 403);
			assert.equal(await readErrorCode(res), "MODEL_NOT_ALLOWED");
			assert.equal(getUpstreamCount(), 0);
		});
	});
});
