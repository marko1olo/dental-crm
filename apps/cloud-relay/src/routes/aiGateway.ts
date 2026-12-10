/**
 * @file apps/cloud-relay/src/routes/aiGateway.ts
 * @description Live HTTP handlers for W04 Sealed AI Gateway Relay & ModelManifestV2 CDN:
 * - GET  /manifests/model-manifest-v2.json (+ /ai-gateway/v1/manifest.v2.json)
 * - POST /ai-gateway/chat/completions
 * - POST /ai-gateway/audio/transcriptions
 * - POST /ai-gateway/vision/triage
 * Zero-PHI transit proxy: never buffers full SSE streams, aborts upstream on client disconnect,
 * enforces Ed25519 auth + nonce anti-replay + MINE-24 clock skew + 152-FZ rf_only + 4-tier cost caps.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { serializeRelayError, type RelayLogger } from "../logger.js";
import {
	LicenseAuthGuard,
	type LicenseAuthGuardConfig,
} from "../services/licenseAuthGuard.js";
import {
	ManifestSignerService,
	type ManifestSignerConfig,
} from "../services/manifestSigner.js";
import {
	AiGatewayCostGuard,
	resolveRfPolicyUpstreamRoute,
	type AiGatewayCostGuardConfig,
	type UpstreamProviderBaseUrls,
	type UpstreamProviderKeys,
} from "../services/rfPolicyRouter.js";

export type UpstreamFetchFn = (
	url: string,
	init: {
		readonly method: string;
		readonly headers: Record<string, string>;
		readonly body: Uint8Array | string;
		readonly signal: AbortSignal;
	},
) => Promise<Response>;

export interface AiGatewayRouterConfig {
	readonly manifest?: ManifestSignerConfig | undefined;
	readonly auth?: LicenseAuthGuardConfig | undefined;
	readonly costGuard?: AiGatewayCostGuardConfig | undefined;
	readonly providerKeys?: UpstreamProviderKeys | undefined;
	readonly providerBaseUrls?: UpstreamProviderBaseUrls | undefined;
	readonly upstreamTimeoutMs?: number | undefined;
	readonly maxBodyBytes?: number | undefined;
	readonly upstreamFetch?: UpstreamFetchFn | undefined;
	readonly nowFn?: (() => number) | undefined;
}

const chatAndVisionMetaSchema = z
	.object({
		model: z.string().min(1).max(160),
		provider: z.string().min(1).max(64).optional(),
		stream: z.boolean().optional(),
		max_tokens: z.number().int().positive().max(65536).optional(),
		maxTokens: z.number().int().positive().max(65536).optional(),
	})
	.passthrough();

const audioMetaSchema = z
	.object({
		model: z.string().min(1).max(160).default("gemini-3.8-flash"),
		provider: z.string().min(1).max(64).optional(),
		audioSeconds: z.number().nonnegative().max(7200).optional(),
	})
	.passthrough();

function sendGatewayJson(
	res: ServerResponse,
	statusCode: number,
	body: Record<string, unknown>,
	serverNowIso: string,
	extraHeaders: Record<string, string> = {},
): void {
	if (res.headersSent) return;
	const json = JSON.stringify(body);
	res.writeHead(statusCode, {
		"content-type": "application/json; charset=utf-8",
		"content-length": String(Buffer.byteLength(json, "utf8")),
		"x-dente-server-time": serverNowIso,
		"cache-control": "no-store",
		...extraHeaders,
	});
	res.end(json);
}

async function readRawRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.byteLength;
		if (total > maxBytes) {
			throw new Error("PAYLOAD_TOO_LARGE");
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks);
}

function extractUsageFromJsonObject(raw: unknown): {
	readonly promptTokens: number;
	readonly completionTokens: number;
} | null {
	if (!raw || typeof raw !== "object") return null;
	const usage = Reflect.get(raw, "usage");
	if (!usage || typeof usage !== "object") return null;
	const p = Reflect.get(usage, "prompt_tokens") ?? Reflect.get(usage, "promptTokens") ?? Reflect.get(usage, "input_tokens");
	const c = Reflect.get(usage, "completion_tokens") ?? Reflect.get(usage, "completionTokens") ?? Reflect.get(usage, "output_tokens");
	if (typeof p === "number" || typeof c === "number") {
		return {
			promptTokens: typeof p === "number" && Number.isFinite(p) ? Math.max(0, Math.trunc(p)) : 0,
			completionTokens: typeof c === "number" && Number.isFinite(c) ? Math.max(0, Math.trunc(c)) : 0,
		};
	}
	return null;
}

function tryExtractUsageFromSseChunk(
	sseText: string,
	onFragment?: (err: unknown) => void,
): {
	readonly promptTokens: number;
	readonly completionTokens: number;
} | null {
	let lastUsage: { readonly promptTokens: number; readonly completionTokens: number } | null = null;
	const lines = sseText.split(/\r?\n/);
	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed.startsWith("data:")) continue;
		const dataStr = trimmed.slice(5).trim();
		if (!dataStr || dataStr === "[DONE]") continue;
		try {
			const parsed: unknown = JSON.parse(dataStr);
			const usage = extractUsageFromJsonObject(parsed);
			if (usage) lastUsage = usage;
		} catch (parseErr: unknown) {
			onFragment?.(parseErr);
		}
	}
	return lastUsage;
}

function resolveGatewayEndpointKind(pathOnly: string): "chat" | "audio" | "vision" | null {
	if (
		pathOnly === "/ai-gateway/chat/completions" ||
		pathOnly === "/ai-gateway/v1/chat/completions"
	) {
		return "chat";
	}
	if (
		pathOnly === "/ai-gateway/audio/transcriptions" ||
		pathOnly === "/ai-gateway/v1/audio/transcriptions"
	) {
		return "audio";
	}
	if (
		pathOnly === "/ai-gateway/vision/triage" ||
		pathOnly === "/ai-gateway/v1/vision/triage"
	) {
		return "vision";
	}
	return null;
}

export class AiGatewayRouter {
	public readonly manifestSigner: ManifestSignerService;
	public readonly authGuard: LicenseAuthGuard;
	public readonly costGuard: AiGatewayCostGuard;
	private readonly providerKeys: UpstreamProviderKeys;
	private readonly providerBaseUrls: UpstreamProviderBaseUrls;
	private readonly upstreamTimeoutMs: number;
	private readonly maxBodyBytes: number;
	private readonly upstreamFetch: UpstreamFetchFn;
	private readonly nowFn: () => number;
	private readonly logger: RelayLogger;

	constructor(config: AiGatewayRouterConfig, logger: RelayLogger) {
		this.nowFn = config.nowFn ?? Date.now;
		this.manifestSigner = new ManifestSignerService({
			nowFn: this.nowFn,
			...config.manifest,
		});
		this.authGuard = new LicenseAuthGuard({
			nowFn: this.nowFn,
			...config.auth,
		});
		this.costGuard = new AiGatewayCostGuard({
			nowFn: this.nowFn,
			...config.costGuard,
		});
		this.providerKeys = config.providerKeys ?? {};
		this.providerBaseUrls = config.providerBaseUrls ?? {};
		this.upstreamTimeoutMs = Math.max(1_000, config.upstreamTimeoutMs ?? 45_000);
		this.maxBodyBytes = Math.max(64 * 1024, config.maxBodyBytes ?? 20 * 1024 * 1024);
		this.upstreamFetch =
			config.upstreamFetch ??
			(async (url, init) => {
				return fetch(url, {
					method: init.method,
					headers: init.headers,
					body: typeof init.body === "string" ? init.body : Buffer.from(init.body),
					signal: init.signal,
				});
			});
		this.logger = logger;
	}

	public canHandle(method: string, pathOnly: string): boolean {
		if (
			method === "GET" &&
			(pathOnly === "/manifests/model-manifest-v2.json" ||
				pathOnly === "/ai-gateway/v1/manifest.v2.json")
		) {
			return true;
		}
		if (method === "POST" && resolveGatewayEndpointKind(pathOnly) !== null) {
			return true;
		}
		return false;
	}

	public async handleHttpRequest(
		req: IncomingMessage,
		res: ServerResponse,
		pathOnly: string,
	): Promise<boolean> {
		const method = (req.method || "GET").toUpperCase();
		if (
			method === "GET" &&
			(pathOnly === "/manifests/model-manifest-v2.json" ||
				pathOnly === "/ai-gateway/v1/manifest.v2.json")
		) {
			this.handleGetModelManifest(req, res);
			return true;
		}

		const kind = method === "POST" ? resolveGatewayEndpointKind(pathOnly) : null;
		if (!kind) return false;

		await this.handleAiGatewayProxy(req, res, pathOnly, kind);
		return true;
	}

	private handleGetModelManifest(req: IncomingMessage, res: ServerResponse): void {
		const snapshot = this.manifestSigner.getSignedManifestSnapshot();
		const ifNoneMatch = req.headers["if-none-match"];
		const normalizedInm =
			typeof ifNoneMatch === "string" ? ifNoneMatch.trim() : "";

		if (normalizedInm && normalizedInm === snapshot.etag) {
			res.writeHead(304, {
				etag: snapshot.etag,
				"cache-control": snapshot.cacheControl,
				"x-dente-server-time": snapshot.serverNowIso,
			});
			res.end();
			return;
		}

		res.writeHead(200, {
			"content-type": "application/json; charset=utf-8",
			"content-length": String(Buffer.byteLength(snapshot.jsonBody, "utf8")),
			etag: snapshot.etag,
			"cache-control": snapshot.cacheControl,
			"x-dente-server-time": snapshot.serverNowIso,
		});
		res.end(snapshot.jsonBody);
	}

	private async handleAiGatewayProxy(
		req: IncomingMessage,
		res: ServerResponse,
		pathOnly: string,
		kind: "chat" | "audio" | "vision",
	): Promise<void> {
		const serverNowIso = new Date(this.nowFn()).toISOString();

		let bodyBuffer: Buffer;
		try {
			bodyBuffer = await readRawRequestBody(req, this.maxBodyBytes);
		} catch (err: unknown) {
			const isTooLarge = err instanceof Error && err.message === "PAYLOAD_TOO_LARGE";
			sendGatewayJson(
				res,
				isTooLarge ? 413 : 400,
				{
					ok: false,
					error: {
						code: "VALIDATION_ERROR",
						message: isTooLarge ? "Request body exceeds AI gateway limit." : "Failed to read request body.",
						serverNowIso,
					},
				},
				serverNowIso,
			);
			return;
		}

		const authResult = this.authGuard.verifyRequest({
			method: "POST",
			path: pathOnly,
			headers: req.headers,
			bodyBuffer,
		});
		if (!authResult.ok) {
			this.logger.warn(
				{
					route: pathOnly,
					code: authResult.code,
					statusCode: authResult.statusCode,
				},
				"AI Gateway request rejected by Ed25519/clock/nonce guard",
			);
			sendGatewayJson(
				res,
				authResult.statusCode,
				{
					ok: false,
					error: {
						code: authResult.code,
						message: authResult.message,
						serverNowIso: authResult.serverNowIso,
						maxSkewSec: authResult.maxSkewSec,
						retryable: authResult.code === "CLOCK_SKEW_EXCEEDED",
					},
				},
				authResult.serverNowIso,
			);
			return;
		}

		const contentType =
			typeof req.headers["content-type"] === "string"
				? req.headers["content-type"]
				: "application/json";
		const isJsonBody = contentType.toLowerCase().includes("application/json");

		let model = kind === "audio" ? "gemini-3.8-flash" : "";
		let providerHint: string | undefined;
		let requestedMaxTokens: number | undefined;
		let audioSeconds = 0;
		let outboundBody: Buffer | string = bodyBuffer;

		if (isJsonBody) {
			let parsedJson: unknown;
			try {
				parsedJson = JSON.parse(bodyBuffer.toString("utf8"));
			} catch {
				sendGatewayJson(
					res,
					400,
					{
						ok: false,
						error: {
							code: "VALIDATION_ERROR",
							message: "Invalid JSON payload.",
							serverNowIso: authResult.serverNowIso,
						},
					},
					authResult.serverNowIso,
				);
				return;
			}

			if (kind === "audio") {
				const parsedAudio = audioMetaSchema.safeParse(parsedJson);
				if (!parsedAudio.success) {
					sendGatewayJson(
						res,
						400,
						{
							ok: false,
							error: {
								code: "VALIDATION_ERROR",
								message: "Invalid audio transcription request.",
								serverNowIso: authResult.serverNowIso,
							},
						},
						authResult.serverNowIso,
					);
					return;
				}
				model = parsedAudio.data.model;
				providerHint = parsedAudio.data.provider;
				audioSeconds = parsedAudio.data.audioSeconds ?? 0;
			} else {
				const parsedChat = chatAndVisionMetaSchema.safeParse(parsedJson);
				if (!parsedChat.success) {
					sendGatewayJson(
						res,
						400,
						{
							ok: false,
							error: {
								code: "VALIDATION_ERROR",
								message: "Missing required 'model' field in AI Gateway payload.",
								serverNowIso: authResult.serverNowIso,
							},
						},
						authResult.serverNowIso,
					);
					return;
				}
				model = parsedChat.data.model;
				providerHint = parsedChat.data.provider;
				requestedMaxTokens = parsedChat.data.max_tokens ?? parsedChat.data.maxTokens;
			}
		} else {
			// Multipart / binary audio upload: read model/provider from headers
			const modelHeader = req.headers["x-dente-model"];
			const providerHeader = req.headers["x-dente-provider"];
			if (typeof modelHeader === "string" && modelHeader.trim().length > 0) {
				model = modelHeader.trim();
			}
			if (typeof providerHeader === "string" && providerHeader.trim().length > 0) {
				providerHint = providerHeader.trim();
			}
		}

		// 1. Physical 152-FZ rf_only residency check
		const headerResidency =
			typeof req.headers["x-dente-data-residency"] === "string"
				? req.headers["x-dente-data-residency"]
				: undefined;
		const rfRoute = resolveRfPolicyUpstreamRoute({
			kind,
			model,
			providerHint,
			licenseDataResidency: authResult.license.dataResidency,
			headerDataResidency: headerResidency,
			providerKeys: this.providerKeys,
			baseUrls: this.providerBaseUrls,
		});
		if (!rfRoute.allowed) {
			this.logger.warn(
				{
					licenseId: authResult.license.licenseId,
					route: pathOnly,
					model,
					code: rfRoute.code,
				},
				"Blocked foreign AI request under rf_only policy",
			);
			sendGatewayJson(
				res,
				rfRoute.statusCode,
				{
					ok: false,
					error: {
						code: rfRoute.code,
						message: rfRoute.message,
						serverNowIso: authResult.serverNowIso,
					},
				},
				authResult.serverNowIso,
			);
			return;
		}

		// 2. 4-tier cost & rate limit check
		const estimatedPromptTokens = Math.max(1, Math.ceil(bodyBuffer.byteLength / 4));
		const quotaCheck = this.costGuard.checkPreRequest({
			license: authResult.license,
			requestedMaxTokens,
			estimatedPromptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
		});
		if (!quotaCheck.allowed) {
			this.logger.warn(
				{
					licenseId: authResult.license.licenseId,
					route: pathOnly,
					model: rfRoute.target.model,
					code: quotaCheck.code,
				},
				"AI Gateway quota or spend cap enforced",
			);
			sendGatewayJson(
				res,
				quotaCheck.statusCode,
				{
					ok: false,
					error: {
						code: quotaCheck.code,
						message: quotaCheck.message,
						serverNowIso: authResult.serverNowIso,
						retryable: quotaCheck.code === "RATE_LIMIT_EXCEEDED",
					},
				},
				authResult.serverNowIso,
			);
			return;
		}

		// Clamp max_tokens in JSON payload without touching or logging prompt text
		if (isJsonBody && kind !== "audio") {
			const parsedRaw: unknown = JSON.parse(bodyBuffer.toString("utf8"));
			if (parsedRaw && typeof parsedRaw === "object" && !Array.isArray(parsedRaw)) {
				const rawMaxTokens = Reflect.get(parsedRaw, "max_tokens");
				if (typeof rawMaxTokens === "number" && rawMaxTokens > quotaCheck.clampedMaxTokens) {
					const cloned: Record<string, unknown> = { ...parsedRaw, max_tokens: quotaCheck.clampedMaxTokens };
					outboundBody = JSON.stringify(cloned);
				}
			}
		}

		// 3. Upstream transit call with immediate abort on client disconnect & 45s timeout
		const upstreamAbortController = new AbortController();
		const timeoutHandle = setTimeout(() => {
			upstreamAbortController.abort(new Error("UPSTREAM_TIMEOUT"));
		}, this.upstreamTimeoutMs);
		timeoutHandle.unref();

		let clientDisconnected = false;
		const onClientClose = (): void => {
			if (!res.writableEnded) {
				clientDisconnected = true;
				upstreamAbortController.abort(new Error("CLIENT_DISCONNECTED"));
			}
		};
		req.on("aborted", onClientClose);
		res.on("close", onClientClose);

		const upstreamHeaders: Record<string, string> = {
			"content-type": contentType,
		};
		if (rfRoute.target.authHeaderValue) {
			upstreamHeaders[rfRoute.target.authHeaderName] = rfRoute.target.authHeaderValue;
		}

		try {
			const upstreamRes = await this.upstreamFetch(rfRoute.target.endpointUrl, {
				method: "POST",
				headers: upstreamHeaders,
				body: outboundBody,
				signal: upstreamAbortController.signal,
			});

			const upstreamCt = upstreamRes.headers.get("content-type") ?? "application/json; charset=utf-8";
			const isSseStream = upstreamCt.toLowerCase().includes("text/event-stream");

			if (isSseStream && upstreamRes.body) {
				res.writeHead(upstreamRes.status, {
					"content-type": "text/event-stream; charset=utf-8",
					"cache-control": "no-cache, no-transform",
					connection: "keep-alive",
					"x-dente-server-time": authResult.serverNowIso,
				});
				res.flushHeaders();

				const reader = upstreamRes.body.getReader();
				const decoder = new TextDecoder();
				let finalUsage: { readonly promptTokens: number; readonly completionTokens: number } | null = null;
				let streamedBytes = 0;

				try {
					while (true) {
						if (clientDisconnected || res.destroyed) {
							upstreamAbortController.abort(new Error("CLIENT_DISCONNECTED"));
							await reader.cancel().catch((cancelErr: unknown) => {
								this.logger.debug(
									{ err: serializeRelayError(cancelErr), route: pathOnly },
									"Upstream SSE reader cancel settled after client disconnect",
								);
							});
							break;
						}
						const { done, value } = await reader.read();
						if (done) break;
						if (value && value.byteLength > 0) {
							streamedBytes += value.byteLength;
							res.write(value);
							const chunkText = decoder.decode(value, { stream: true });
							const parsedUsage = tryExtractUsageFromSseChunk(chunkText);
							if (parsedUsage) {
								finalUsage = parsedUsage;
							}
						}
					}
				} finally {
					reader.releaseLock();
				}

				if (!res.writableEnded && !res.destroyed) {
					res.end();
				}

				const usage = finalUsage ?? {
					promptTokens: estimatedPromptTokens,
					completionTokens: Math.max(1, Math.ceil(streamedBytes / 8)),
				};
				const billing = this.costGuard.recordUsage({
					licenseId: authResult.license.licenseId,
					modelId: rfRoute.target.model,
					provider: rfRoute.target.provider,
					promptTokens: usage.promptTokens,
					completionTokens: usage.completionTokens,
					audioSeconds,
				});

				// Zero-PHI audit log: ONLY anonymized billing metadata, 0 bytes of prompt/response/keys
				this.logger.info(
					{
						licenseId: billing.licenseId,
						route: pathOnly,
						provider: billing.provider,
						modelId: billing.modelId,
						statusCode: upstreamRes.status,
						stream: true,
						clientDisconnected,
						promptTokens: billing.promptTokens,
						completionTokens: billing.completionTokens,
						costMicroUsd: billing.costMicroUsd,
					},
					"AI Gateway SSE stream completed",
				);
				return;
			}

			// Non-streaming JSON / binary response
			const respBuf = Buffer.from(await upstreamRes.arrayBuffer());
			let parsedUsage: { readonly promptTokens: number; readonly completionTokens: number } | null = null;
			if (upstreamCt.toLowerCase().includes("application/json")) {
				try {
					const parsedResp: unknown = JSON.parse(respBuf.toString("utf8"));
					parsedUsage = extractUsageFromJsonObject(parsedResp);
				} catch (parseErr: unknown) {
					this.logger.debug(
						{ err: serializeRelayError(parseErr), route: pathOnly },
						"Upstream JSON usage metadata not parseable",
					);
				}
			}

			const usage = parsedUsage ?? {
				promptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
				completionTokens: kind === "audio" ? 0 : Math.max(1, Math.ceil(respBuf.byteLength / 4)),
			};
			const billing = this.costGuard.recordUsage({
				licenseId: authResult.license.licenseId,
				modelId: rfRoute.target.model,
				provider: rfRoute.target.provider,
				promptTokens: usage.promptTokens,
				completionTokens: usage.completionTokens,
				audioSeconds: kind === "audio" ? Math.max(1, audioSeconds) : 0,
			});

			if (!res.headersSent && !res.destroyed) {
				res.writeHead(upstreamRes.status, {
					"content-type": upstreamCt,
					"content-length": String(respBuf.byteLength),
					"x-dente-server-time": authResult.serverNowIso,
					"x-dente-usage": JSON.stringify(billing),
					"cache-control": "no-store",
				});
				res.end(respBuf);
			}

			this.logger.info(
				{
					licenseId: billing.licenseId,
					route: pathOnly,
					provider: billing.provider,
					modelId: billing.modelId,
					statusCode: upstreamRes.status,
					stream: false,
					promptTokens: billing.promptTokens,
					completionTokens: billing.completionTokens,
					audioSeconds: billing.audioSeconds,
					costMicroUsd: billing.costMicroUsd,
				},
				"AI Gateway request completed",
			);
		} catch (err: unknown) {
			if (clientDisconnected) {
				this.logger.info(
					{
						licenseId: authResult.license.licenseId,
						route: pathOnly,
						provider: rfRoute.target.provider,
						modelId: rfRoute.target.model,
						abortedByClient: true,
					},
					"AI Gateway upstream aborted after client disconnect",
				);
				return;
			}
			this.logger.warn(
				{
					licenseId: authResult.license.licenseId,
					route: pathOnly,
					provider: rfRoute.target.provider,
					modelId: rfRoute.target.model,
					err: serializeRelayError(err),
				},
				"AI Gateway upstream call failed",
			);
			if (!res.headersSent && !res.destroyed) {
				sendGatewayJson(
					res,
					502,
					{
						ok: false,
						error: {
							code: "UPSTREAM_ERROR",
							message: "AI upstream provider call failed.",
							serverNowIso: authResult.serverNowIso,
							retryable: true,
						},
					},
					authResult.serverNowIso,
				);
			} else if (!res.destroyed) {
				res.destroy();
			}
		} finally {
			clearTimeout(timeoutHandle);
			req.off("aborted", onClientClose);
			res.off("close", onClientClose);
		}
	}
}
