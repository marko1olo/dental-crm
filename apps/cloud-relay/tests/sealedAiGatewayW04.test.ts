/**
 * @file apps/cloud-relay/tests/sealedAiGatewayW04.test.ts
 * @description 6G integration test suite for W04 Sealed AI Gateway Relay & ModelManifestV2 CDN:
 * - Signed Ed25519 ModelManifestV2, ETag / 304, anti-rollback manifestSeq 5 -> 4
 * - MINE-24 CMOS clock skew (-7200s) -> 401 CLOCK_SKEW_EXCEEDED -> client auto-calibration -> 200 OK
 * - Nonce anti-replay (401 NONCE_REPLAYED)
 * - Physical 152-FZ rf_only lock (403 on Gemini, 200 on YandexGPT / GigaChat / SaluteSpeech)
 * - 4-tier cost guard (demo $0.50/day cap -> 429, global emergency fuse -> 503 + alert)
 * - Non-buffered SSE streaming + immediate upstream AbortSignal on client disconnect
 * - Zero-PHI & Zero-API-Key logger redaction proof (0 bytes of prompt/PHI/secrets in captured logs)
 */

import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import {
	createCloudRelayServer,
	DEFAULT_RELAY_PROVIDER_DEFAULTS,
	DEFAULT_RELAY_STT_LIVE_TRANSLATE_SLOT,
	DEFAULT_RELAY_THIRD_PARTY_STT,
	DEFAULT_RELAY_TTS_CLOUD_SLOT,
	generateEd25519KeyPair,
	ManifestSignerService,
	signAiGatewayHttpRequest,
	validateRelayManifestPayload,
	verifySignedManifestPayload,
	type RelayModelManifestV2,
} from "../src/index.js";
import {
	applyModelManifestV2,
	executeSealedAiGatewayRequestWithClockCalibration,
	resetModelManifestV2Cache,
	resetSealedAiGatewayClockOffsetMs,
} from "../../api/src/ai/modelManifestV2.js";

describe("W04 — Sealed AI Gateway Relay & ModelManifestV2 CDN (MINE-08 / MINE-24 / MINE-34)", () => {
	it("1. Serves Ed25519-signed ModelManifestV2 with ETag/304, serverNowIso, 2026 STT packages, and blocks tampered/rollback seq 5 -> 4", async () => {
		resetModelManifestV2Cache();
		const manifestKeys = generateEd25519KeyPair();
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				manifest: {
					privateKeyPem: manifestKeys.privateKeyPem,
					publicKeyPem: manifestKeys.publicKeyPem,
					initialManifestSeq: 5,
				},
			},
		});

		const addr = await server.start();
		try {
			const url = `http://${addr.host}:${addr.port}/manifests/model-manifest-v2.json`;
			const res = await fetch(url);
			assert.equal(res.status, 200);
			const etag = res.headers.get("etag");
			const cacheControl = res.headers.get("cache-control");
			const serverTime = res.headers.get("x-dente-server-time");
			assert.ok(etag && etag.startsWith('"mv2-5-'), `Expected ETag with seq 5, got ${etag}`);
			assert.ok(cacheControl && cacheControl.includes("max-age="));
			assert.ok(serverTime && Number.isFinite(Date.parse(serverTime)));

			const manifest = (await res.json()) as RelayModelManifestV2;
			assert.equal(manifest.manifestVersion, 2);
			assert.equal(manifest.manifestSeq, 5);
			assert.ok(manifest.serverNowIso);
			assert.ok(manifest.validUntilIso);
			assert.ok(verifySignedManifestPayload(manifest, manifestKeys.publicKeyPem));

			// Verify 2026 RU + HuggingFace STT packages with permissive licenses only
			const sttIds = manifest.sttPackages.map((p) => p.id);
			assert.ok(sttIds.includes("silero-vad-v5"));
			assert.ok(sttIds.includes("gigaam-v3-e2e-ctc-int8"));
			assert.ok(sttIds.includes("moonshine-v2-intl-int8"));
			assert.ok(sttIds.includes("nvidia-parakeet-tdt-v3-int8"));
			for (const pkg of manifest.sttPackages) {
				assert.ok(
					pkg.license === "MIT" || pkg.license === "Apache-2.0" || pkg.license === "BSD-3-Clause",
					`Disallowed license on ${pkg.id}: ${pkg.license}`,
				);
			}

			// Conditional GET with matching ETag -> 304 Not Modified with X-Dente-Server-Time
			const res304 = await fetch(url, { headers: { "If-None-Match": etag } });
			assert.equal(res304.status, 304);
			assert.equal(res304.headers.get("etag"), etag);
			assert.ok(res304.headers.get("x-dente-server-time"));

			// Apply valid seq=5 via apps/api/src/ai/modelManifestV2.ts verifier
			const applied = applyModelManifestV2(manifest, {
				publicKeyPem: manifestKeys.publicKeyPem,
				requireSignature: true,
			});
			assert.equal(applied.manifestSeq, 5);

			// Tampered manifest must fail Ed25519 verification
			const tampered: RelayModelManifestV2 = {
				...manifest,
				manifestSeq: 6,
			};
			assert.equal(verifySignedManifestPayload(tampered, manifestKeys.publicKeyPem), false);
			assert.throws(
				() =>
					applyModelManifestV2(tampered, {
						publicKeyPem: manifestKeys.publicKeyPem,
						requireSignature: true,
					}),
				/MANIFEST_SIGNATURE_INVALID/,
			);

			// Anti-rollback: freshly signed seq=4 MUST be rejected after seq=5 is active
			const serverOlder = createCloudRelayServer({
				controlPlaneEnabled: false,
				silentLogs: true,
				aiGateway: {
					manifest: {
						privateKeyPem: manifestKeys.privateKeyPem,
						publicKeyPem: manifestKeys.publicKeyPem,
						initialManifestSeq: 4,
					},
				},
			});
			const olderManifest = serverOlder.aiGateway.manifestSigner.getSignedManifestSnapshot().manifest;
			assert.equal(olderManifest.manifestSeq, 4);
			assert.ok(verifySignedManifestPayload(olderManifest, manifestKeys.publicKeyPem));
			assert.throws(
				() =>
					applyModelManifestV2(olderManifest, {
						publicKeyPem: manifestKeys.publicKeyPem,
						requireSignature: true,
					}),
				/MANIFEST_ROLLBACK_BLOCKED/,
			);
		} finally {
			await server.stop();
			resetModelManifestV2Cache();
		}
	});

	it("2. Auto-calibrates MINE-24 CMOS clock skew (-7200s) transparently from 401 CLOCK_SKEW_EXCEEDED to 200 OK and blocks NONCE_REPLAYED", async () => {
		resetSealedAiGatewayClockOffsetMs();
		const clinicKeys = generateEd25519KeyPair();
		const realNowMs = Date.now();
		const skewedClientNowMs = realNowMs - 7_200_000; // CMOS battery dead: -2 hours

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				nowFn: () => realNowMs,
				auth: {
					licenses: [
						{
							licenseId: "lic-cmos-clinic",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				upstreamFetch: async () =>
					new Response(
						JSON.stringify({
							id: "chatcmpl-cmos-ok",
							choices: [{ message: { role: "assistant", content: "Калибровка успешна" } }],
							usage: { prompt_tokens: 18, completion_tokens: 9 },
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					),
			},
		});

		const addr = await server.start();
		try {
			const baseUrl = `http://${addr.host}:${addr.port}`;
			const payload = JSON.stringify({
				model: "gemini-3.6-flash",
				messages: [{ role: "user", content: "Проверка часов CMOS" }],
			});

			// Execute via client helper with -7200s clock -> attempt 1 gets 401 CLOCK_SKEW_EXCEEDED, attempt 2 succeeds 200 OK
			const calibratedRes = await executeSealedAiGatewayRequestWithClockCalibration({
				gatewayBaseUrl: baseUrl,
				path: "/ai-gateway/chat/completions",
				licenseId: "lic-cmos-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				body: payload,
				initialClockOffsetMs: 0,
				nowFn: () => skewedClientNowMs,
			});

			assert.equal(calibratedRes.attempts, 2);
			assert.equal(calibratedRes.calibrated, true);
			assert.equal(calibratedRes.response.status, 200);
			assert.ok(
				Math.abs(calibratedRes.clockOffsetMs - 7_200_000) < 2_000,
				`Expected ~+7200000ms offset, got ${calibratedRes.clockOffsetMs}`,
			);

			// Now verify NONCE_REPLAYED when re-sending the exact same nonce
			const fixedNonce = "nonce-replay-proof-0001";
			const signedHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-cmos-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: Buffer.from(payload, "utf8"),
				timestampSec: Math.floor(realNowMs / 1000),
				nonce: fixedNonce,
			});

			const firstUse = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...signedHeaders },
				body: payload,
			});
			assert.equal(firstUse.status, 200);

			const replayUse = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...signedHeaders },
				body: payload,
			});
			assert.equal(replayUse.status, 401);
			const replayJson = (await replayUse.json()) as { error?: { code?: string } };
			assert.equal(replayJson.error?.code, "NONCE_REPLAYED");
		} finally {
			await server.stop();
			resetSealedAiGatewayClockOffsetMs();
		}
	});

	it("3. Enforces physical 152-FZ rf_only lock (403 on Gemini, 200 on YandexGPT/GigaChat/SaluteSpeech) and 4-tier cost caps", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const demoKeys = generateEd25519KeyPair();
		const seenUpstreamUrls: string[] = [];
		const globalAlerts: Array<{ dayKey: string; totalMicroUsd: number; capMicroUsd: number }> = [];

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-rf-clinic",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "rf_only",
						},
						{
							licenseId: "lic-demo-clinic",
							publicKeyPem: demoKeys.publicKeyPem,
							planTier: "demo",
							dataResidency: "standard",
							dailyCapMicroUsd: 500_000, // $0.50/day
						},
					],
				},
				costGuard: {
					globalDailySpendCapMicroUsd: 2_000_000,
					onGlobalCapAlert: (summary) => globalAlerts.push(summary),
				},
				providerKeys: {
					geminiApiKey: "AIzaSySecretPlatformKey99999999999999",
					yandexApiKey: "AQVN_Yandex_Secret_Key_999999999999",
					saluteSpeechApiKey: "sk-salute-secret-key-999999999999",
				},
				upstreamFetch: async (url) => {
					seenUpstreamUrls.push(url);
					return new Response(
						JSON.stringify({
							ok: true,
							choices: [{ message: { content: "OK" } }],
							usage: { prompt_tokens: 200_000, completion_tokens: 200_000 },
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		try {
			const baseUrl = `http://${addr.host}:${addr.port}`;

			// 3a. rf_only license requesting Gemini -> physically blocked 403 RF_ONLY_POLICY_VIOLATION
			const geminiBody = Buffer.from(JSON.stringify({ model: "gemini-3.6-flash", messages: [] }), "utf8");
			const geminiHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-rf-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: geminiBody,
			});
			const blockedRes = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...geminiHeaders },
				body: geminiBody,
			});
			assert.equal(blockedRes.status, 403);
			const blockedJson = (await blockedRes.json()) as { error?: { code?: string } };
			assert.equal(blockedJson.error?.code, "RF_ONLY_POLICY_VIOLATION");
			assert.equal(seenUpstreamUrls.length, 0, "Foreign upstream must NEVER be called in rf_only");

			// 3b. rf_only license requesting YandexGPT -> 200 OK
			const yandexBody = Buffer.from(JSON.stringify({ model: "yandexgpt-lite", messages: [] }), "utf8");
			const yandexHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-rf-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: yandexBody,
			});
			const yandexRes = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...yandexHeaders },
				body: yandexBody,
			});
			assert.equal(yandexRes.status, 200);
			assert.ok(seenUpstreamUrls[0]?.includes("cloud.yandex.net"));

			// 3c. rf_only license requesting SaluteSpeech audio transcription -> 200 OK
			const audioBody = Buffer.from(JSON.stringify({ model: "salutespeech", audioSeconds: 4 }), "utf8");
			const audioHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-rf-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/audio/transcriptions",
				bodyBuffer: audioBody,
			});
			const audioRes = await fetch(`${baseUrl}/ai-gateway/audio/transcriptions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...audioHeaders },
				body: audioBody,
			});
			assert.equal(audioRes.status, 200);
			assert.ok(seenUpstreamUrls[1]?.includes("smartspeech.sber.ru"));

			// 3d. Demo tier daily cap ($0.50/day) -> exhaust via vision triage, next request 429 LICENSE_QUOTA_EXCEEDED
			server.aiGateway.costGuard.recordUsage({
				licenseId: "lic-demo-clinic",
				modelId: "gemini-3.6-flash",
				provider: "gemini",
				promptTokens: 1000,
				completionTokens: 1000,
				explicitCostMicroUsd: 500_000,
			});
			const visionBody = Buffer.from(JSON.stringify({ model: "gemini-3.6-flash", imageBase64: "AAAA" }), "utf8");
			const visionHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-demo-clinic",
				privateKeyPem: demoKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/vision/triage",
				bodyBuffer: visionBody,
			});
			const quotaRes = await fetch(`${baseUrl}/ai-gateway/vision/triage`, {
				method: "POST",
				headers: { "content-type": "application/json", ...visionHeaders },
				body: visionBody,
			});
			assert.equal(quotaRes.status, 429);
			const quotaJson = (await quotaRes.json()) as { error?: { code?: string } };
			assert.equal(quotaJson.error?.code, "LICENSE_QUOTA_EXCEEDED");

			// 3e. Global platform spend fuse -> 503 GLOBAL_SPEND_CAP_EXCEEDED + alert emitted
			server.aiGateway.costGuard.recordUsage({
				licenseId: "lic-rf-clinic",
				modelId: "yandexgpt-lite",
				provider: "yandexgpt",
				promptTokens: 100,
				completionTokens: 100,
				explicitCostMicroUsd: 2_000_000,
			});
			const afterGlobalHeaders = signAiGatewayHttpRequest({
				licenseId: "lic-rf-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: yandexBody,
			});
			const globalFuseRes = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...afterGlobalHeaders },
				body: yandexBody,
			});
			assert.equal(globalFuseRes.status, 503);
			const globalFuseJson = (await globalFuseRes.json()) as { error?: { code?: string } };
			assert.equal(globalFuseJson.error?.code, "GLOBAL_SPEND_CAP_EXCEEDED");
			assert.ok(globalAlerts.length >= 1, "Expected global spend cap alert callback");
		} finally {
			await server.stop();
		}
	});

	it("4. Streams SSE chunks without full buffering, aborts upstream immediately on client disconnect, and logs 0 bytes of PHI or API keys", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const capturedLogLines: string[] = [];
		const sensitivePatientText = "Иванов Пётр Сергеевич 1984 г.р., жалобы на острую боль зуб 36 пульпит";
		const secretPlatformKey = "AIzaSyPlatformSecretKeyNeverInLogs987654321";

		let upstreamAborted = false;
		let resolveAbortSeen!: () => void;
		const abortSeenPromise = new Promise<void>((resolve) => {
			resolveAbortSeen = resolve;
		});

		let callCount = 0;
		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			onLog: (_entry, serialized) => {
				capturedLogLines.push(serialized);
			},
			aiGateway: {
				auth: {
					licenses: [
						{
							licenseId: "lic-sse-clinic",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
					],
				},
				providerKeys: {
					geminiApiKey: secretPlatformKey,
				},
				upstreamFetch: async (_url, init) => {
					callCount += 1;
					const isDisconnectTest = callCount === 2;
					const encoder = new TextEncoder();

					const stream = new ReadableStream<Uint8Array>({
						start(controller) {
							controller.enqueue(
								encoder.encode(
									`data: ${JSON.stringify({ choices: [{ delta: { content: "Часть 1 " } }] })}\n\n`,
								),
							);
							if (!isDisconnectTest) {
								setTimeout(() => {
									controller.enqueue(
										encoder.encode(
											`data: ${JSON.stringify({
												choices: [{ delta: { content: "Часть 2" } }],
												usage: { prompt_tokens: 42, completion_tokens: 17 },
											})}\n\n`,
										),
									);
									controller.enqueue(encoder.encode("data: [DONE]\n\n"));
									controller.close();
								}, 15);
							} else {
								init.signal.addEventListener("abort", () => {
									upstreamAborted = true;
									resolveAbortSeen();
									try {
										controller.close();
									} catch {
										// Stream already closed
									}
								});
							}
						},
					});

					return new Response(stream, {
						status: 200,
						headers: { "content-type": "text/event-stream; charset=utf-8" },
					});
				},
			},
		});

		const addr = await server.start();
		try {
			const baseUrl = `http://${addr.host}:${addr.port}`;
			const bodyObj = {
				model: "gemini-3.6-flash",
				stream: true,
				messages: [{ role: "user", content: sensitivePatientText }],
			};
			const bodyBuf = Buffer.from(JSON.stringify(bodyObj), "utf8");

			// 4a. Normal SSE stream completes and records usage from final SSE event
			const headers1 = signAiGatewayHttpRequest({
				licenseId: "lic-sse-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: bodyBuf,
			});
			const sseRes = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headers1 },
				body: bodyBuf,
			});
			assert.equal(sseRes.status, 200);
			assert.ok(sseRes.headers.get("content-type")?.includes("text/event-stream"));
			const fullSseText = await sseRes.text();
			assert.ok(fullSseText.includes("Часть 1 "));
			assert.ok(fullSseText.includes("Часть 2"));

			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 1);
			assert.equal(ledger[0]?.promptTokens, 42);
			assert.equal(ledger[0]?.completionTokens, 17);

			// 4b. Client abruptly destroys socket mid-SSE -> upstream AbortSignal fires immediately
			const headers2 = signAiGatewayHttpRequest({
				licenseId: "lic-sse-clinic",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: bodyBuf,
			});

			await new Promise<void>((resolve, reject) => {
				const req = http.request(
					{
						host: addr.host,
						port: addr.port,
						path: "/ai-gateway/chat/completions",
						method: "POST",
						headers: {
							"content-type": "application/json",
							"content-length": bodyBuf.byteLength,
							...headers2,
						},
					},
					(res) => {
						res.once("data", () => {
							req.destroy();
							resolve();
						});
					},
				);
				req.on("error", (err) => {
					if ((err as NodeJS.ErrnoException).code === "ECONNRESET") {
						resolve();
						return;
					}
					reject(err);
				});
				req.write(bodyBuf);
				req.end();
			});

			await Promise.race([
				abortSeenPromise,
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new Error("Upstream AbortSignal was not triggered on client disconnect")), 2_000),
				),
			]);
			assert.equal(upstreamAborted, true);

			// 4c. Zero-PHI & Zero-API-Key log verification: 0 bytes of patient prompt or API keys anywhere in logs!
			assert.ok(capturedLogLines.length > 0, "Expected captured structured logs");
			const allLogsCombined = capturedLogLines.join("\n");
			assert.equal(allLogsCombined.includes("Иванов"), false, "Patient PHI leaked into logs!");
			assert.equal(allLogsCombined.includes("пульпит"), false, "Clinical prompt leaked into logs!");
			assert.equal(allLogsCombined.includes(secretPlatformKey), false, "Platform API key leaked into logs!");
			assert.equal(allLogsCombined.includes("AIzaSy"), false, "API key prefix leaked into logs!");
		} finally {
			await server.stop();
		}
	});

	it("5. H-04 (08S): tracks DeepSeek cached_tokens/reasoning_tokens with off-peak vs peak tariffs and blocks DeepSeek/OpenRouter in rf_only", async () => {
		const clinicKeys = generateEd25519KeyPair();
		const rfKeys = generateEd25519KeyPair();
		const offPeakMs = Date.UTC(2026, 11, 22, 2, 0, 0); // Tuesday 02:00 UTC -> off-peak
		const peakMs = Date.UTC(2026, 11, 22, 12, 0, 0); // Tuesday 12:00 UTC -> peak
		let currentNowMs = offPeakMs;
		let callCount = 0;

		const server = createCloudRelayServer({
			controlPlaneEnabled: false,
			silentLogs: true,
			aiGateway: {
				nowFn: () => currentNowMs,
				auth: {
					licenses: [
						{
							licenseId: "lic-ds-std",
							publicKeyPem: clinicKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "standard",
						},
						{
							licenseId: "lic-ds-rf",
							publicKeyPem: rfKeys.publicKeyPem,
							planTier: "clinic_pro",
							dataResidency: "rf_only",
						},
					],
				},
				providerKeys: {
					deepseekApiKey: "sk-deepseek-secret-test-9999",
					openrouterApiKey: "sk-openrouter-secret-test-9999",
				},
				upstreamFetch: async () => {
					callCount += 1;
					return new Response(
						JSON.stringify({
							id: `chatcmpl-ds-${callCount}`,
							choices: [{ message: { role: "assistant", content: "OK" } }],
							usage: {
								prompt_tokens: 1_000_000,
								prompt_cache_hit_tokens: 900_000,
								completion_tokens: 100_000,
								completion_tokens_details: { reasoning_tokens: 20_000 },
							},
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				},
			},
		});

		const addr = await server.start();
		try {
			const baseUrl = `http://${addr.host}:${addr.port}`;
			const dsBody = Buffer.from(JSON.stringify({ model: "deepseek-flash", messages: [{ role: "user", content: "hi" }] }), "utf8");

			// 5a. rf_only MUST block DeepSeek and OpenRouter before upstream call
			for (const model of ["deepseek-flash", "qwen/qwen3.5-flash"]) {
				const body = Buffer.from(JSON.stringify({ model, messages: [] }), "utf8");
				const headers = signAiGatewayHttpRequest({
					licenseId: "lic-ds-rf",
					privateKeyPem: rfKeys.privateKeyPem,
					method: "POST",
					path: "/ai-gateway/chat/completions",
					bodyBuffer: body,
					timestampSec: Math.floor(currentNowMs / 1000),
				});
				const blocked = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
					method: "POST",
					headers: { "content-type": "application/json", ...headers },
					body,
				});
				assert.equal(blocked.status, 403, `Expected 403 for ${model} under rf_only`);
				const errJson = (await blocked.json()) as { error?: { code?: string } };
				assert.equal(errJson.error?.code, "RF_ONLY_POLICY_VIOLATION");
			}
			assert.equal(callCount, 0);

			// 5b. off-peak deepseek-flash: 100k*$0.15 + 900k*$0.003 + 100k*$0.60 = 15000 + 2700 + 60000 = 77700 microUSD
			const headersOff = signAiGatewayHttpRequest({
				licenseId: "lic-ds-std",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: dsBody,
				timestampSec: Math.floor(currentNowMs / 1000),
			});
			const resOff = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headersOff },
				body: dsBody,
			});
			assert.equal(resOff.status, 200);

			// 5c. peak deepseek-flash: exactly 2x off-peak = 155400 microUSD
			currentNowMs = peakMs;
			const headersPeak = signAiGatewayHttpRequest({
				licenseId: "lic-ds-std",
				privateKeyPem: clinicKeys.privateKeyPem,
				method: "POST",
				path: "/ai-gateway/chat/completions",
				bodyBuffer: dsBody,
				timestampSec: Math.floor(currentNowMs / 1000),
			});
			const resPeak = await fetch(`${baseUrl}/ai-gateway/chat/completions`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headersPeak },
				body: dsBody,
			});
			assert.equal(resPeak.status, 200);

			const ledger = server.aiGateway.costGuard.getBillingLedger();
			assert.equal(ledger.length, 2);
			assert.equal(ledger[0]?.provider, "deepseek");
			assert.equal(ledger[0]?.cachedPromptTokens, 900_000);
			assert.equal(ledger[0]?.reasoningTokens, 20_000);
			assert.equal(ledger[0]?.costMicroUsd, 77_700);
			assert.equal(ledger[1]?.costMicroUsd, 155_400);

			// 5d. Readiness check must pass with DeepSeek-only provider key (no Gemini/OpenAI key)
			const dsOnlyServer = createCloudRelayServer({
				controlPlaneEnabled: false,
				silentLogs: true,
				aiGateway: {
					providerKeys: { deepseekApiKey: "sk-deepseek-only-check" },
				},
			});
			const ready = dsOnlyServer.aiGateway.isReadinessOk();
			assert.equal(ready.checks.providersConfigured, true, "DeepSeek-only relay must report providersConfigured=true");
			// Verify OpenRouter custom baseUrl builds /api/v1/chat/completions
			const { buildProviderEndpointUrl } = await import("../src/services/rfPolicyRouter.js");
			assert.equal(
				buildProviderEndpointUrl({ provider: "openrouter", kind: "chat", model: "qwen/qwen3.5-flash", customBase: "https://openrouter.ai" }),
				"https://openrouter.ai/api/v1/chat/completions",
			);
			assert.equal(
				buildProviderEndpointUrl({ provider: "openrouter", kind: "chat", model: "qwen/qwen3.5-flash", customBase: "https://openrouter.ai/api/v1" }),
				"https://openrouter.ai/api/v1/chat/completions",
			);
		} finally {
			await server.stop();
		}
	});

	it("6. Wave2B/2C: signs, validates (.strict()), and verifies tts_cloud, stt_live_translate, thirdPartyStt, and providerDefaults with legacy backward compatibility", () => {
		resetModelManifestV2Cache();
		const manifestKeys = generateEd25519KeyPair();
		try {
			const signer = new ManifestSignerService({
				privateKeyPem: manifestKeys.privateKeyPem,
				publicKeyPem: manifestKeys.publicKeyPem,
				initialManifestSeq: 10,
			});
			const snap = signer.getSignedManifestSnapshot();
			assert.deepEqual(snap.manifest.thirdPartyStt, DEFAULT_RELAY_THIRD_PARTY_STT);
			assert.deepEqual(snap.manifest.providerDefaults, DEFAULT_RELAY_PROVIDER_DEFAULTS);
			assert.deepEqual(snap.manifest.slots.tts_cloud, DEFAULT_RELAY_TTS_CLOUD_SLOT);
			assert.deepEqual(
				snap.manifest.slots.stt_live_translate,
				DEFAULT_RELAY_STT_LIVE_TRANSLATE_SLOT,
			);
			assert.equal(validateRelayManifestPayload(snap.manifest).success, true);
			assert.equal(verifySignedManifestPayload(snap.manifest, manifestKeys.publicKeyPem), true);
			assert.equal(signer.getAllowedModelIds().has("gemini-3.8-flash-tts"), true);
			assert.equal(signer.getAllowedModelIds().has("gemini-3.5-live-translate-preview"), true);

			// Cross-app round-trip into apps/api applyModelManifestV2
			const applied = applyModelManifestV2(snap.manifest, {
				publicKeyPem: manifestKeys.publicKeyPem,
				requireSignature: true,
			});
			assert.equal(applied.slots.tts_cloud?.models[0], "gemini-3.8-flash-tts");
			assert.equal(
				applied.slots.stt_live_translate?.models[0],
				"gemini-3.5-live-translate-preview",
			);
			assert.equal(applied.thirdPartyStt?.cloudflare_whisper, "@cf/openai/whisper");
			assert.equal(applied.providerDefaults?.anthropic, "claude-5.6-sonnet");

			// Tampering ANY of the 4 Wave2B fields MUST break Ed25519 verification and applyModelManifestV2
			const tamperedVariants: RelayModelManifestV2[] = [
				{
					...snap.manifest,
					thirdPartyStt: {
						...snap.manifest.thirdPartyStt,
						cloudflare_whisper: "@cf/evil/whisper",
					},
				},
				{
					...snap.manifest,
					providerDefaults: {
						...snap.manifest.providerDefaults,
						anthropic: "evil-claude-model",
					},
				},
				{
					...snap.manifest,
					slots: {
						...snap.manifest.slots,
						tts_cloud: {
							provider: "gemini",
							models: ["evil-tts-model"],
							maxOutputTokens: 4096,
						},
					},
				},
				{
					...snap.manifest,
					slots: {
						...snap.manifest.slots,
						stt_live_translate: {
							provider: "gemini",
							models: ["evil-translate-model"],
							maxOutputTokens: 2048,
						},
					},
				},
			];
			for (const tampered of tamperedVariants) {
				assert.equal(
					verifySignedManifestPayload(tampered, manifestKeys.publicKeyPem),
					false,
				);
				assert.throws(
					() =>
						applyModelManifestV2(tampered, {
							publicKeyPem: manifestKeys.publicKeyPem,
							requireSignature: true,
						}),
					/MANIFEST_SIGNATURE_INVALID/,
				);
			}

			// .strict() on incoming updateCatalog mutations rejects unknown keys
			const callUpdateRaw = (payload: Record<string, unknown>): void => {
				Reflect.apply(signer.updateCatalog, signer, [payload]);
			};
			assert.throws(() => {
				callUpdateRaw({ unknownField: true });
			});
			assert.throws(() => {
				callUpdateRaw({ thirdPartyStt: { groq_whisper: "ok", rogue: "bad" } });
			});
			assert.throws(() => {
				callUpdateRaw({ providerDefaults: { openai: "gpt-6.2-sol", rogue: "bad" } });
			});
			assert.throws(() => {
				callUpdateRaw({ ttsCloudSlot: { models: ["m1"], provider: "gemini", rogue: 1 } });
			});
			assert.throws(() => {
				callUpdateRaw({
					sttLiveTranslateSlot: { models: ["m1"], provider: "gemini", rogue: 1 },
				});
			});

			// Valid hot-reload catalog update bumps seq and exposes new allowed models
			const nextSeq = signer.updateCatalog({
				thirdPartyStt: { cloudflare_whisper: "@cf/openai/whisper-v11" },
				providerDefaults: { anthropic: "claude-9-sonnet" },
				ttsCloudSlot: { models: ["gemini-9-flash-tts"], provider: "gemini", maxOutputTokens: 4096 },
				sttLiveTranslateSlot: {
					models: ["gemini-9-live-translate"],
					provider: "gemini",
					maxOutputTokens: 2048,
				},
			});
			assert.equal(nextSeq, 11);
			const updatedSnap = signer.getSignedManifestSnapshot();
			assert.equal(verifySignedManifestPayload(updatedSnap.manifest, manifestKeys.publicKeyPem), true);
			assert.equal(updatedSnap.manifest.thirdPartyStt?.cloudflare_whisper, "@cf/openai/whisper-v11");
			assert.equal(updatedSnap.manifest.providerDefaults?.anthropic, "claude-9-sonnet");
			assert.equal(signer.getAllowedModelIds().has("gemini-9-flash-tts"), true);
			assert.equal(signer.getAllowedModelIds().has("gemini-9-live-translate"), true);

			// Backward compatibility: legacy manifest omitting all 4 optional fields stays valid
			const legacySigner = new ManifestSignerService({
				privateKeyPem: manifestKeys.privateKeyPem,
				publicKeyPem: manifestKeys.publicKeyPem,
				initialManifestSeq: 12,
				thirdPartyStt: null,
				providerDefaults: null,
				ttsCloudSlot: null,
				sttLiveTranslateSlot: null,
			});
			const legacySnap = legacySigner.getSignedManifestSnapshot();
			assert.equal("thirdPartyStt" in legacySnap.manifest, false);
			assert.equal("providerDefaults" in legacySnap.manifest, false);
			assert.equal("tts_cloud" in legacySnap.manifest.slots, false);
			assert.equal("stt_live_translate" in legacySnap.manifest.slots, false);
			assert.equal(validateRelayManifestPayload(legacySnap.manifest).success, true);
			assert.equal(
				verifySignedManifestPayload(legacySnap.manifest, manifestKeys.publicKeyPem),
				true,
			);
			const appliedLegacy = applyModelManifestV2(legacySnap.manifest, {
				publicKeyPem: manifestKeys.publicKeyPem,
				requireSignature: true,
			});
			assert.equal(appliedLegacy.manifestSeq, 12);
		} finally {
			resetModelManifestV2Cache();
		}
	});
});
