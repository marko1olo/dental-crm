/**
 * F27 regression tests (R19 MP-1/MP-2, RL-1/RL-2, MP-6, RL-4):
 *  1. Direct model calls bypassing the Sealed Relay are refused (before: passed).
 *  2. Manifest-routed server-managed calls go through the Sealed Relay (before: agentrouter.org / direct Google).
 *  3. HTTP 429 is reported honestly — no silent model/key substitution (before: silent retry/switch).
 *  4. Manifest signature verification is fail-closed (before: missing key → "valid").
 *  5. Deterministic fallback never executes clinical actions (before: update_tooth_status via regex).
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { after, before, describe, it } from "node:test";
import {
	AgentRouterClient,
} from "../../ai/agentRouterClient.js";
import {
	applyModelManifestV2,
	getActiveModelManifestV2,
	resetModelManifestV2Cache,
	SEED_MODEL_MANIFEST_V2,
	verifyModelManifestV2Signature,
	type ModelManifestV2,
} from "../../ai/modelManifestV2.js";
import { runDeterministicClinicalFallback } from "../../ai/harness/reactFallbackRunner.js";
import { AiPrivacySession } from "../../ai/privacy/aiPrivacyFirewall.js";
import type { AgentRouterChatParams } from "../../ai/router/routerTypes.js";
import type { AgentHarnessParams } from "../../ai/harness/harnessTypes.js";
import type { PreparedAiOutboundGuard } from "../../ai/privacy/aiQuotaService.js";

function makeStubGuard(): PreparedAiOutboundGuard {
	const session = new AiPrivacySession("anonymized_cloud", false);
	return {
		organizationId: null,
		userId: null,
		feature: "f27_test",
		provider: "agentrouter",
		policy: {} as PreparedAiOutboundGuard["policy"],
		quota: { reservationId: "res_f27_test" } as PreparedAiOutboundGuard["quota"],
		isByok: false,
		session,
		releaseReservation: async () => {},
	};
}

function baseParams(overrides: Partial<AgentRouterChatParams>): AgentRouterChatParams {
	return {
		messages: [{ role: "user", content: "тест" }],
		model: "f27-not-in-manifest-model",
		...overrides,
	};
}

function makeClient(fetchFn: typeof fetch) {
	return new AgentRouterClient({
		apiKeys: ["sk-test-f27"],
		fetchFn,
		prepareGuard: async () => makeStubGuard(),
		recordUsage: async () => {},
		releaseReservation: async () => {},
	});
}

describe("F27: manifest signature fail-closed", () => {
	it("legitimately signed manifest still applies (no false rejection)", () => {
		const { privateKey, publicKey } = generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey
			.export({ type: "spki", format: "pem" })
			.toString();
		const { ed25519SignatureBase64: _removedSig, ...unsigned } = SEED_MODEL_MANIFEST_V2;
		const manifestPayload: Omit<ModelManifestV2, "ed25519SignatureBase64"> = {
			...unsigned,
			manifestSeq: 99,
		};
		const sig = cryptoSign(
			null,
			Buffer.from(JSON.stringify(manifestPayload), "utf8"),
			privateKey,
		).toString("base64");
		const signed: ModelManifestV2 = { ...manifestPayload, ed25519SignatureBase64: sig };

		const applied = applyModelManifestV2(signed, {
			publicKeyPem,
			requireSignature: true,
		});
		assert.equal(applied.manifestSeq, 99);
		resetModelManifestV2Cache();
	});

	it("tampered manifest is rejected (fail-closed)", () => {
		const { publicKey } = generateKeyPairSync("ed25519");
		const publicKeyPem = publicKey
			.export({ type: "spki", format: "pem" })
			.toString();
		const manifest: ModelManifestV2 = {
			...SEED_MODEL_MANIFEST_V2,
			manifestSeq: 100,
			issuedAtIso: "2080-01-01T00:00:00.000Z",
			ed25519SignatureBase64: "bGll",
		};
		assert.equal(
			verifyModelManifestV2Signature(manifest, publicKeyPem),
			false,
		);
	});

	it("missing public key no longer means 'verified' (fail-closed)", () => {
		const manifest = getActiveModelManifestV2();
		assert.equal(verifyModelManifestV2Signature(manifest, undefined), false);
	});
});

describe("F27: Sealed Relay enforcement", () => {
	let server: Server;
	let baseUrl = "";
	let seenUrls: string[];

	before(async () => {
		server = createServer((req, res) => {
			seenUrls.push(`http://${req.headers.host ?? ""}${req.url || ""}`);
			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(
				JSON.stringify({
					choices: [
						{
							index: 0,
							message: { role: "assistant", content: "ok" },
							finish_reason: "stop",
						},
					],
					usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
					model: "m",
				}),
			);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		baseUrl = `http://127.0.0.1:${addr.port}/v1`;
		process.env.DENTE_AI_GATEWAY_URL = baseUrl;
		seenUrls = [];
	});

	after(async () => {
		delete process.env.DENTE_AI_GATEWAY_URL;
		await new Promise<void>((resolve) => server.close(() => resolve()));
		resetModelManifestV2Cache();
	});

	it("direct model call bypassing relay is refused (before: passed)", async () => {
		seenUrls = [];
		const client = makeClient((() => {
			throw new Error("MUST NOT BE CALLED");
		}) as typeof fetch);
		await assert.rejects(
			client.createChatCompletion(
				baseParams({ enforceSealedRelay: true }),
			),
			(err: unknown) =>
				err instanceof Error && err.message.includes("AI_RELAY_ENFORCED"),
		);
		assert.equal(seenUrls.length, 0, "no outbound request may leave the process");
	});

	it("manifest-routed model goes through the Sealed Relay (before: agentrouter.org/direct Google)", async () => {
		seenUrls = [];
		const manifestModel = getActiveModelManifestV2().slots.clinical_reasoning.models[0];
		assert.ok(manifestModel);
		const client = makeClient(globalThis.fetch);
		await client.createChatCompletion(
			baseParams({
				model: manifestModel,
				enforceSealedRelay: true,
			}),
		);
		assert.ok(seenUrls.length > 0);
		const firstSeenUrl = seenUrls[0];
		assert.ok(firstSeenUrl, "expected at least one outbound request URL");
		assert.ok(
			firstSeenUrl.startsWith(`${baseUrl}/chat/completions`),
			`request must hit the Sealed Relay, got ${firstSeenUrl}`,
		);
	});
});

describe("F27: 429 honesty", () => {
	it("429 is reported, no silent substitution of key or model", async () => {
		let calls = 0;
		const server2 = createServer((req, res) => {
			calls += 1;
			res.writeHead(429, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: "Rate limit exceeded" } }));
		});
		await new Promise<void>((resolve) => server2.listen(0, "127.0.0.1", resolve));
		const addr = server2.address();
		assert.ok(addr && typeof addr === "object");
		const url429 = `http://127.0.0.1:${addr.port}/v1`;
		try {
			const client = makeClient(globalThis.fetch);
			await assert.rejects(
				client.createChatCompletion(
					baseParams({
						model: "f27-429-test-model",
						baseUrl: url429,
						apiKey: "sk-byok-single",
					}),
				),
				(err: unknown) =>
					err instanceof Error &&
					err.message.includes("429 Rate Limit"),
			);
			assert.equal(calls, 1, "exactly one attempt — no silent key rotation");
		} finally {
			await new Promise<void>((resolve) => server2.close(() => resolve()));
		}
	});
});

describe("F27: deterministic fallback executes no clinical actions", () => {
	it("returns an honest unavailability report without tool calls", async () => {
		const events: Array<{ type: string; text?: string; tool?: string }> = [];
		const params: AgentHarnessParams = {
			messages: [
				{ role: "user", content: "Зуб 36 пульпит, сделай счёт 1000" },
			],
			context: {
				organizationId: "00000000-0000-4000-8000-000000000001",
			},
			onEvent: (event) => {
				if (event.type === "token" || event.type === "reasoning") {
					events.push({ type: event.type, text: event.text });
				} else if (event.type === "tool_start" || event.type === "tool_end") {
					events.push({ type: event.type, tool: event.tool });
				} else {
					events.push({ type: event.type });
				}
			},
			interactionMode: "chat",
		};
		const result = await runDeterministicClinicalFallback(
			params,
			"HTTP 429",
			[],
			undefined,
			false,
		);
		assert.equal(result.toolCalls.length, 0);
		assert.ok(result.text.includes("Данные визита не изменены"));
		assert.ok(result.text.includes("статус зубов и счета не тронуты"));
		assert.equal(result.text.includes("Копилот"), false);
		assert.ok(
			!events.some((e) => e.type === "tool_start" || e.type === "tool_end"),
			"fallback must not emit tool events",
		);
	});
});
