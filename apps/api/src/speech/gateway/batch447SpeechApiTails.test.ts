import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resolveSpeechGeminiBatchEndpoint } from "../speechGatewayResolver.js";
import { transcribeAssemblyAi, waitBetweenPolls } from "./assemblyAiClient.js";
import { transcribeGeminiMultimodal } from "./transcriptionEngine.js";

const ENV_KEYS = [
	"DENTE_AI_GATEWAY_URL",
	"DENTE_AI_GATEWAY_TOKEN",
	"DENTE_AI_ALLOW_DIRECT_FALLBACK",
	"ASSEMBLYAI_POLL_INTERVAL_MS",
	"ASSEMBLYAI_POLL_TIMEOUT_MS",
	"ASSEMBLYAI_DELETE_ATTEMPTS",
] as const;

describe("Batch447 — B436 Speech API tails (x-goog-api-key header + AssemblyAI AbortSignal)", () => {
	const savedEnv: Record<string, string | undefined> = {};
	let originalFetch: typeof globalThis.fetch;

	beforeEach(() => {
		for (const key of ENV_KEYS) {
			savedEnv[key] = process.env[key];
			delete process.env[key];
		}
		originalFetch = globalThis.fetch;
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			const prev = savedEnv[key];
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		globalThis.fetch = originalFetch;
	});

	it("1. resolveSpeechGeminiBatchEndpoint sets allowsQueryApiKey=false for direct REST", () => {
		const directBatch = resolveSpeechGeminiBatchEndpoint({
			model: "gemini-2.5-flash",
			isByok: true,
		});
		assert.equal(directBatch.usesSealedGateway, false);
		assert.equal(directBatch.allowsQueryApiKey, false);
	});

	it("2. transcribeGeminiMultimodal sends x-goog-api-key header with NO ?key= query param on direct BYOK, and strips it on sealed gateway", async () => {
		const calls: Array<{ url: string; apiKeyHeader: string | null; authHeader: string | null }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const headers = new Headers(init?.headers);
			calls.push({
				url,
				apiKeyHeader: headers.get("x-goog-api-key"),
				authHeader: headers.get("authorization"),
			});
			return new Response(
				JSON.stringify({
					candidates: [{ content: { parts: [{ text: "Зуб 36 кариес" }] } }],
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const directResult = await transcribeGeminiMultimodal({
			apiKey: "AIza_direct_secret_test",
			audio: Buffer.from([1, 2, 3, 4]),
			mimeType: "audio/wav",
			language: "ru",
			isByok: true,
		});
		assert.equal(directResult.text, "Зуб 36 кариес");
		assert.equal(calls[0]?.url.includes("key="), false, "API key must NEVER appear in query string");
		assert.equal(calls[0]?.apiKeyHeader, "AIza_direct_secret_test");

		process.env.DENTE_AI_GATEWAY_URL = "https://gw.test.local/ai-gateway/v1";
		process.env.DENTE_AI_GATEWAY_TOKEN = "DGT1.sealed.token";
		await transcribeGeminiMultimodal({
			apiKey: "AIza_must_not_leak_to_gateway",
			audio: Buffer.from([1, 2, 3, 4]),
			mimeType: "audio/wav",
			language: "ru",
			isByok: false,
		});
		assert.equal(calls[1]?.url.includes("key="), false);
		assert.equal(calls[1]?.apiKeyHeader, null, "Raw provider key must NEVER go to sealed gateway");
		assert.equal(calls[1]?.authHeader, "Bearer DGT1.sealed.token");
	});

	it("3. waitBetweenPolls resolves promptly when AbortSignal fires", async () => {
		const controller = new AbortController();
		const startedAt = Date.now();
		setTimeout(() => controller.abort(), 20);
		await waitBetweenPolls(5_000, controller.signal);
		const elapsed = Date.now() - startedAt;
		assert.ok(elapsed < 1_000, `Expected early abort resolve, took ${elapsed}ms`);
	});

	it("4. transcribeAssemblyAi stops polling on AbortSignal and still executes DELETE cleanup without aborted signal", async () => {
		process.env.ASSEMBLYAI_POLL_INTERVAL_MS = "5000";
		process.env.ASSEMBLYAI_POLL_TIMEOUT_MS = "15000";
		process.env.ASSEMBLYAI_DELETE_ATTEMPTS = "1";

		const controller = new AbortController();
		let deleteCalled = false;
		let deleteWasAborted = false;
		let pollCalls = 0;

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			if (url.endsWith("/v2/upload") && method === "POST") {
				return new Response(JSON.stringify({ upload_url: "https://api.assemblyai.com/v2/upload/u1" }), {
					status: 200,
				});
			}
			if (url.endsWith("/v2/transcript") && method === "POST") {
				setTimeout(() => controller.abort(), 25);
				return new Response(JSON.stringify({ id: "tx-abort-1" }), { status: 200 });
			}
			if (url.endsWith("/v2/transcript/tx-abort-1") && method === "DELETE") {
				deleteCalled = true;
				deleteWasAborted = Boolean(init?.signal?.aborted);
				return new Response(JSON.stringify({ deleted: true }), { status: 200 });
			}
			if (url.endsWith("/v2/transcript/tx-abort-1") && method === "GET") {
				pollCalls += 1;
				return new Response(JSON.stringify({ status: "processing" }), { status: 200 });
			}
			return new Response("not found", { status: 404 });
		}) as typeof fetch;

		const warnings: string[] = [];
		const startedAt = Date.now();
		await assert.rejects(
			() =>
				transcribeAssemblyAi({
					apiKey: "stub-assembly-key",
					audio: Buffer.from([9, 8, 7]),
					mimeType: "audio/wav",
					language: "ru",
					signal: controller.signal,
					warnings,
				}),
			(err: unknown) => err instanceof Error && err.name === "AbortError",
		);
		const elapsed = Date.now() - startedAt;
		assert.ok(elapsed < 1_500, `Expected immediate abort during poll wait, took ${elapsed}ms`);
		assert.equal(pollCalls, 0, "Aborted job must not issue additional poll requests");
		assert.equal(deleteCalled, true, "DELETE /v2/transcript/:id must still run after abort");
		assert.equal(deleteWasAborted, false, "DELETE cleanup must NOT reuse caller's aborted signal");
	});
});
