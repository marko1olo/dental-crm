import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { generateKeyPairSync, verify as cryptoVerify, createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { AgentRouterClient } from "../../ai/agentRouterClient.js";
import { routeClinicalTask } from "../../ai/clinicalModelRouter.js";
import {
	getActiveModelManifestV2,
	resetSealedAiGatewayClockOffsetMs,
	resolveSealedAiGatewayRoute,
} from "../../ai/modelManifestV2.js";
import { AiPrivacyBlockedError, AiPrivacySession } from "../../ai/privacy/aiPrivacyFirewall.js";
import type { PreparedAiOutboundGuard } from "../../ai/privacy/aiQuotaService.js";
import { resolveRequestEndpoint } from "../../ai/router/modelAdapters.js";
import {
	executeSealedGatewayRequest,
	resolveOutboundAiBaseUrl,
	resolveSealedGatewayBaseUrl,
	splitGatewayUrlAndPath,
} from "../../ai/sealedGatewayTransport.js";
import { resolveNeuralCommentaryCascade } from "../../ai/treatmentPlan/neuralCommentaryCascade.js";

function makeStubGuard(privacyMode: "anonymized_cloud" | "rf_only" = "anonymized_cloud"): PreparedAiOutboundGuard {
	return {
		organizationId: null,
		userId: null,
		feature: "sealed_transport_test",
		provider: "agentrouter",
		policy: {
			privacyMode,
			maskPatientPhi: true,
			routingMode: "server_managed",
			preferredSttProvider: "gemini_live",
		},
		quota: { reservationId: "res_sealed_transport" } as PreparedAiOutboundGuard["quota"],
		isByok: false,
		session: new AiPrivacySession(privacyMode, true),
		releaseReservation: async () => {},
	};
}

function readReqBody(req: IncomingMessage): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});
}

describe("08R sealedGatewayTransport SSOT", () => {
	const origEnv = { ...process.env };

	before(() => {
		delete process.env.DENTE_AI_GATEWAY_URL;
		delete process.env.DENTE_RF_AI_GATEWAY_URL;
		delete process.env.DENTE_RF_GATEWAY_URL;
		delete process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
		delete process.env.DENTE_AI_GATEWAY_LICENSE_ID;
		delete process.env.DENTE_AI_GATEWAY_PRIVATE_KEY_PEM;
		delete process.env.LOCAL_LLM_BASE_URL;
		resetSealedAiGatewayClockOffsetMs();
	});

	after(() => {
		process.env = origEnv;
		resetSealedAiGatewayClockOffsetMs();
	});

	it("routes default non-BYOK calls to Sealed VPS Gateway URL (never direct provider)", () => {
		const manifest = getActiveModelManifestV2();
		const expectedSealed = manifest.sealedRelayBaseUrl?.replace(/\/+$/, "");
		assert.ok(expectedSealed);

		const resolved = resolveOutboundAiBaseUrl({
			provider: "openai",
			requestedBaseUrl: "https://api.openai.com/v1",
			isByok: false,
			env: {},
		});
		assert.equal(resolved.usedSealedRelay, true);
		assert.equal(resolved.baseUrl, expectedSealed);

		const manifestRoute = resolveSealedAiGatewayRoute({
			slot: "clinical_reasoning",
			privacyMode: "anonymized_cloud",
			routingMode: "server_managed",
		});
		assert.equal(manifestRoute.usedSealedRelay, true);
		assert.equal(manifestRoute.baseUrl, expectedSealed);
	});

	it("allows direct provider URL only on explicit BYOK or DENTE_AI_ALLOW_DIRECT_FALLBACK=1", () => {
		const byok = resolveOutboundAiBaseUrl({
			provider: "openai",
			requestedBaseUrl: "https://api.openai.com/v1",
			isByok: true,
			env: {},
		});
		assert.equal(byok.usedSealedRelay, false);
		assert.equal(byok.baseUrl, "https://api.openai.com/v1");

		const envFallback = resolveOutboundAiBaseUrl({
			provider: "groq",
			requestedBaseUrl: "https://api.groq.com/openai/v1",
			isByok: false,
			env: { DENTE_AI_ALLOW_DIRECT_FALLBACK: "1" },
		});
		assert.equal(envFallback.usedSealedRelay, false);
		assert.equal(envFallback.baseUrl, "https://api.groq.com/openai/v1");
	});

	it("enforces /rf-gateway/v1 in rf_only mode and blocks foreign URLs", () => {
		const rfBase = resolveSealedGatewayBaseUrl({
			privacyMode: "rf_only",
			env: {},
		});
		assert.ok(rfBase.endsWith("/rf-gateway/v1"), `Expected /rf-gateway/v1, got ${rfBase}`);

		assert.throws(
			() =>
				resolveSealedGatewayBaseUrl({
					privacyMode: "rf_only",
					overrideUrl: "https://relay.dentecrm.ru/ai-gateway/v1",
					env: {},
				}),
			(err: unknown) =>
				err instanceof AiPrivacyBlockedError && err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
		);

		const clinicalRf = routeClinicalTask({
			privacyMode: "rf_only",
			messages: [{ role: "user", content: "План лечения 36 зуба" }],
		});
		assert.ok(
			clinicalRf.baseUrl?.includes("/rf-gateway/v1"),
			`Expected rf_only clinical route via /rf-gateway/v1, got ${clinicalRf.baseUrl}`,
		);

		const cascadeRf = resolveNeuralCommentaryCascade({
			privacyMode: "rf_only",
			env: {},
		});
		assert.ok(cascadeRf.length > 0);
		for (const entry of cascadeRf) {
			assert.equal(entry.isRfCompliant, true);
			assert.ok(
				entry.baseUrl.includes("/rf-gateway/v1"),
				`Expected RF commentary entry via /rf-gateway/v1, got ${entry.baseUrl}`,
			);
		}
	});

	it("splits gateway base URL and path cleanly for Ed25519 signature canonicalization", () => {
		const splitGlobal = splitGatewayUrlAndPath(
			"https://relay.dentecrm.ru/ai-gateway/v1/chat/completions",
		);
		assert.equal(splitGlobal.gatewayBaseUrl, "https://relay.dentecrm.ru/ai-gateway/v1");
		assert.equal(splitGlobal.path, "/chat/completions");

		const splitRf = splitGatewayUrlAndPath(
			"https://relay.dentecrm.ru/rf-gateway/v1/vision/triage",
		);
		assert.equal(splitRf.gatewayBaseUrl, "https://relay.dentecrm.ru/rf-gateway/v1");
		assert.equal(splitRf.path, "/vision/triage");
	});

	it("omits x-goog-api-key header when honorExplicitBaseUrl is true", () => {
		const ep = resolveRequestEndpoint(
			"gemini-3.6-flash",
			"https://relay.dentecrm.ru/ai-gateway/v1",
			"",
			false,
			true,
		);
		assert.equal(ep.url, "https://relay.dentecrm.ru/ai-gateway/v1/chat/completions");
		assert.equal(ep.headers["x-goog-api-key"], undefined);
		assert.equal(ep.headers.Authorization, undefined);
	});

	it("signs requests with Ed25519 and calibrates clock skew without leaking provider keys", async () => {
		const { privateKey, publicKey } = generateKeyPairSync("ed25519");
		const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
		const serverNowMs = Date.parse("2026-12-21T15:00:00.000Z");
		const skewedClientNowMs = serverNowMs - 10 * 60_000;
		const seenHeaders: Array<IncomingMessage["headers"]> = [];
		let hitCount = 0;

		const srv: Server = createServer(async (req, res) => {
			hitCount += 1;
			seenHeaders.push({ ...req.headers });
			const body = await readReqBody(req);

			assert.equal(req.headers.authorization, undefined);
			assert.equal(req.headers["x-goog-api-key"], undefined);
			assert.equal(req.headers["x-dente-license-id"], "lic-test-08r");

			const ts = String(req.headers["x-dente-timestamp"] ?? "");
			const nonce = String(req.headers["x-dente-nonce"] ?? "");
			const sigB64 = String(req.headers["x-dente-signature"] ?? "");
			const bodyHash = createHash("sha256").update(body).digest("hex");
			const reqPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
			const canonical = `POST\n${reqPath}\n${ts}\n${nonce}\n${bodyHash}`;
			assert.equal(reqPath, "/ai-gateway/v1/chat/completions");
			assert.equal(
				cryptoVerify(null, Buffer.from(canonical, "utf8"), publicKey, Buffer.from(sigB64, "base64")),
				true,
			);

			if (hitCount === 1) {
				res.writeHead(401, {
					"Content-Type": "application/json",
					"X-Dente-Server-Time": new Date(serverNowMs).toISOString(),
				});
				res.end(
					JSON.stringify({
						error: {
							code: "CLOCK_SKEW_EXCEEDED",
							serverNowIso: new Date(serverNowMs).toISOString(),
						},
					}),
				);
				return;
			}

			res.writeHead(200, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ ok: true }));
		});

		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		const addr = srv.address();
		assert.ok(addr && typeof addr === "object");

		try {
			const result = await executeSealedGatewayRequest({
				gatewayBaseUrl: `http://127.0.0.1:${addr.port}/ai-gateway/v1`,
				path: "/chat/completions",
				method: "POST",
				body: JSON.stringify({ model: "gemini-3.6-flash", messages: [] }),
				credentials: { licenseId: "lic-test-08r", privateKeyPem: privPem },
				nowFn: () => skewedClientNowMs,
				initialClockOffsetMs: 0,
			});
			assert.equal(result.attempts, 2);
			assert.equal(result.calibrated, true);
			assert.equal(result.response.status, 200);
			assert.notEqual(
				seenHeaders[0]?.["x-dente-nonce"],
				seenHeaders[1]?.["x-dente-nonce"],
				"Retry after clock calibration must use a fresh nonce",
			);
		} finally {
			resetSealedAiGatewayClockOffsetMs();
			await new Promise<void>((resolve) => srv.close(() => resolve()));
		}
	});

	it("AgentRouterClient defaults to Sealed Gateway and surfaces 429 honestly without key leak or substitution", async () => {
		let calls = 0;
		const seenUrls: string[] = [];
		const seenAuthHeaders: Array<string | undefined> = [];
		const seenGoogleHeaders: Array<string | undefined> = [];

		const srv: Server = createServer((req, res) => {
			calls += 1;
			seenUrls.push(`http://${req.headers.host ?? ""}${req.url ?? ""}`);
			seenAuthHeaders.push(req.headers.authorization);
			const goog = req.headers["x-goog-api-key"];
			seenGoogleHeaders.push(typeof goog === "string" ? goog : undefined);
			res.writeHead(429, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: "Rate limit exceeded" } }));
		});

		await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
		const addr = srv.address();
		assert.ok(addr && typeof addr === "object");
		const gatewayUrl = `http://127.0.0.1:${addr.port}/ai-gateway/v1`;
		process.env.DENTE_AI_GATEWAY_URL = gatewayUrl;

		try {
			const client = new AgentRouterClient({
				apiKeys: ["sk-raw-must-not-leak-1", "sk-raw-must-not-leak-2"],
				prepareGuard: async () => makeStubGuard("anonymized_cloud"),
				recordUsage: async () => {},
				releaseReservation: async () => {},
			});
			await assert.rejects(
				() =>
					client.createChatCompletion({
						model: "gemini-3.6-flash",
						messages: [{ role: "user", content: "Пациент Иванов Иван жалуется на зуб 36" }],
					}),
				(err: unknown) =>
					err instanceof Error && err.message.includes("429 Rate Limit"),
			);
			assert.equal(calls, 1, "Must make exactly 1 request with no silent key/model rotation");
			assert.equal(seenUrls[0], `${gatewayUrl}/chat/completions`);
			assert.equal(seenAuthHeaders[0], undefined, "Raw provider key must never leak in Authorization");
			assert.equal(seenGoogleHeaders[0], undefined, "Raw Google key must never leak in x-goog-api-key");
		} finally {
			delete process.env.DENTE_AI_GATEWAY_URL;
			await new Promise<void>((resolve) => srv.close(() => resolve()));
		}
	});
});
