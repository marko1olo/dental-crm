/**
 * @file apps/cloud-relay/src/routes/aiGateway.ts
 * @description Live HTTP handlers for Sealed AI Gateway Relay & ModelManifestV2 CDN:
 * - GET  /v1/manifest, /manifests/model-manifest-v2.json, /ai-gateway/v1/manifest.v2.json
 * - GET  /v1/usage
 * - GET  /ready
 * - POST /ai-gateway/{,v1/}{chat/completions,embeddings,audio/transcriptions,vision/triage}
 * - POST /ai-gateway/gemini/v1beta/models/:modelAction
 * - POST /rf-gateway/v1/{chat/completions,embeddings,audio/transcriptions,vision/triage}
 * Zero-PHI transit proxy with SSE drain backpressure, streaming non-SSE responses,
 * zero billing on 4xx/5xx upstream responses, Retry-After passthrough, strict anti-SSRF,
 * per-kind payload limits, and outbound egress proxy strictly bypassed for sovereign RF routes.
 */

import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { verifyBearerTokenTimingSafe } from "../ed25519Auth.js";
import { serializeRelayError, type RelayLogger } from "../logger.js";
import { EgressProxyClient } from "../services/egressProxy.js";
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
	DEFAULT_ALLOWED_MODELS,
	parseGeminiModelAction,
	resolveRfPolicyUpstreamRoute,
	validateUpstreamEndpointUrl,
	type AiGatewayCostGuardConfig,
	type AiGatewayRequestKind,
	type UpstreamProviderBaseUrls,
	type UpstreamProviderKeys,
} from "../services/rfPolicyRouter.js";
import {
	UsagePersistenceStore,
	type RevocationKind,
	type UsagePersistenceConfig,
} from "../services/usagePersistence.js";

export type UpstreamFetchFn = (
	url: string,
	init: {
		readonly method: string;
		readonly headers: Record<string, string>;
		readonly body: Uint8Array | string;
		readonly signal: AbortSignal;
		readonly bypassProxy?: boolean | undefined;
		readonly redirect?: "manual" | undefined;
	},
) => Promise<Response>;

export interface AiGatewayRouterConfig {
	readonly manifest?: ManifestSignerConfig | undefined;
	readonly auth?: LicenseAuthGuardConfig | undefined;
	readonly costGuard?: AiGatewayCostGuardConfig | undefined;
	readonly persistence?: UsagePersistenceConfig | undefined;
	readonly providerKeys?: UpstreamProviderKeys | undefined;
	readonly providerBaseUrls?: UpstreamProviderBaseUrls | undefined;
	readonly allowedModels?: readonly string[] | ReadonlySet<string> | undefined;
	readonly egressProxyUrl?: string | undefined;
	readonly adminSecret?: string | undefined;
	readonly upstreamTimeoutMs?: number | undefined;
	readonly audioUpstreamTimeoutMs?: number | undefined;
	readonly maxBodyBytes?: number | undefined;
	readonly maxChatBodyBytes?: number | undefined;
	readonly maxVisionBodyBytes?: number | undefined;
	readonly maxAudioBodyBytes?: number | undefined;
	readonly maxConcurrentAudioUploads?: number | undefined;
	readonly allowInsecureLoopbackUpstream?: boolean | undefined;
	readonly upstreamFetch?: UpstreamFetchFn | undefined;
	readonly nowFn?: (() => number) | undefined;
}

const DEFAULT_MAX_CHAT_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_VISION_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_JSON_USAGE_BUFFER_BYTES = 512 * 1024;

const FORBIDDEN_CLIENT_URL_KEYS = ["baseUrl", "base_url", "endpointUrl", "endpoint_url", "targetUrl", "target_url", "upstreamUrl", "upstream_url"];

const chatAndVisionMetaSchema = z
	.object({
		model: z.string().min(1).max(160),
		provider: z.string().min(1).max(64).optional(),
		stream: z.boolean().optional(),
		max_tokens: z.number().int().positive().max(65536).optional(),
		maxTokens: z.number().int().positive().max(65536).optional(),
	})
	.passthrough();

const embeddingsMetaSchema = z
	.object({
		model: z.string().min(1).max(160),
		provider: z.string().min(1).max(64).optional(),
	})
	.passthrough();

const audioMetaSchema = z
	.object({
		model: z.string().min(1).max(160).default("gemini-3.8-flash"),
		provider: z.string().min(1).max(64).optional(),
		audioSeconds: z.number().nonnegative().max(7200).optional(),
	})
	.passthrough();

const revocationBodySchema = z
	.object({
		kind: z.enum(["license", "device", "jti"]),
		value: z.string().min(1).max(256),
		reason: z.string().max(256).optional(),
		ttlMs: z.number().int().positive().max(365 * 24 * 60 * 60_000).optional(),
	})
	.strict();

function sendGatewayJson(
	res: ServerResponse,
	statusCode: number,
	body: Record<string, unknown>,
	serverNowIso: string,
	extraHeaders: Record<string, string> = {},
): void {
	if (res.headersSent || res.destroyed) return;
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
	const declaredLength = req.headers["content-length"];
	if (typeof declaredLength === "string") {
		const parsedLen = Number.parseInt(declaredLength, 10);
		if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
			throw new Error("PAYLOAD_TOO_LARGE");
		}
	}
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
	const usage = Reflect.get(raw, "usage") ?? Reflect.get(raw, "usageMetadata");
	if (!usage || typeof usage !== "object") return null;
	const p =
		Reflect.get(usage, "prompt_tokens") ??
		Reflect.get(usage, "promptTokens") ??
		Reflect.get(usage, "input_tokens") ??
		Reflect.get(usage, "promptTokenCount");
	const c =
		Reflect.get(usage, "completion_tokens") ??
		Reflect.get(usage, "completionTokens") ??
		Reflect.get(usage, "output_tokens") ??
		Reflect.get(usage, "candidatesTokenCount");
	if (typeof p === "number" || typeof c === "number") {
		return {
			promptTokens: typeof p === "number" && Number.isFinite(p) ? Math.max(0, Math.trunc(p)) : 0,
			completionTokens: typeof c === "number" && Number.isFinite(c) ? Math.max(0, Math.trunc(c)) : 0,
		};
	}
	return null;
}

function tryExtractUsageFromSseLine(line: string): {
	readonly promptTokens: number;
	readonly completionTokens: number;
} | null {
	const trimmed = line.trim();
	if (!trimmed.startsWith("data:")) return null;
	const dataStr = trimmed.slice(5).trim();
	if (!dataStr || dataStr === "[DONE]") return null;
	try {
		const parsed: unknown = JSON.parse(dataStr);
		return extractUsageFromJsonObject(parsed);
	} catch {
		return null;
	}
}

interface ResolvedEndpointRoute {
	readonly kind: AiGatewayRequestKind;
	readonly forceRfGateway: boolean;
	readonly geminiModel?: string | undefined;
	readonly geminiAction?: "generateContent" | "streamGenerateContent" | undefined;
}

function resolveGatewayEndpoint(pathOnly: string): ResolvedEndpointRoute | null {
	if (pathOnly === "/ai-gateway/chat/completions" || pathOnly === "/ai-gateway/v1/chat/completions") {
		return { kind: "chat", forceRfGateway: false };
	}
	if (pathOnly === "/ai-gateway/embeddings" || pathOnly === "/ai-gateway/v1/embeddings") {
		return { kind: "embeddings", forceRfGateway: false };
	}
	if (pathOnly === "/ai-gateway/audio/transcriptions" || pathOnly === "/ai-gateway/v1/audio/transcriptions") {
		return { kind: "audio", forceRfGateway: false };
	}
	if (pathOnly === "/ai-gateway/vision/triage" || pathOnly === "/ai-gateway/v1/vision/triage") {
		return { kind: "vision", forceRfGateway: false };
	}
	if (pathOnly === "/rf-gateway/v1/chat/completions" || pathOnly === "/rf-gateway/chat/completions") {
		return { kind: "chat", forceRfGateway: true };
	}
	if (pathOnly === "/rf-gateway/v1/embeddings") {
		return { kind: "embeddings", forceRfGateway: true };
	}
	if (pathOnly === "/rf-gateway/v1/audio/transcriptions" || pathOnly === "/rf-gateway/audio/transcriptions") {
		return { kind: "audio", forceRfGateway: true };
	}
	if (pathOnly === "/rf-gateway/v1/vision/triage" || pathOnly === "/rf-gateway/vision/triage") {
		return { kind: "vision", forceRfGateway: true };
	}
	const geminiPrefix = "/ai-gateway/gemini/v1beta/models/";
	if (pathOnly.startsWith(geminiPrefix)) {
		const rawAction = pathOnly.slice(geminiPrefix.length);
		const parsed = parseGeminiModelAction(rawAction);
		if (!parsed) return null;
		return {
			kind: "gemini_native",
			forceRfGateway: false,
			geminiModel: parsed.model,
			geminiAction: parsed.action,
		};
	}
	return null;
}

function collectTrustedHostsFromBaseUrls(baseUrls: UpstreamProviderBaseUrls): Set<string> {
	const hosts = new Set<string>();
	for (const candidate of Object.values(baseUrls)) {
		if (!candidate) continue;
		try {
			const parsed = new URL(candidate);
			const host = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
			if (host) hosts.add(host);
		} catch {
			// Invalid env URL will still be rejected by validateUpstreamEndpointUrl
		}
	}
	return hosts;
}

export class AiGatewayRouter {
	public readonly persistence: UsagePersistenceStore;
	public readonly manifestSigner: ManifestSignerService;
	public readonly authGuard: LicenseAuthGuard;
	public readonly costGuard: AiGatewayCostGuard;
	public readonly egressProxy: EgressProxyClient;
	private readonly providerKeys: UpstreamProviderKeys;
	private readonly providerBaseUrls: UpstreamProviderBaseUrls;
	private readonly trustedUpstreamHosts: Set<string>;
	private readonly allowedModels: Set<string>;
	private readonly adminSecret: string | undefined;
	private readonly upstreamTimeoutMs: number;
	private readonly audioUpstreamTimeoutMs: number;
	private readonly maxChatBodyBytes: number;
	private readonly maxVisionBodyBytes: number;
	private readonly maxAudioBodyBytes: number;
	private readonly maxConcurrentAudioUploads: number;
	private readonly allowInsecureLoopbackUpstream: boolean;
	private readonly upstreamFetch: UpstreamFetchFn;
	private readonly nowFn: () => number;
	private readonly logger: RelayLogger;
	private activeAudioUploads = 0;

	constructor(config: AiGatewayRouterConfig, logger: RelayLogger) {
		this.nowFn = config.nowFn ?? Date.now;
		this.logger = logger;
		this.persistence = new UsagePersistenceStore({
			nowFn: this.nowFn,
			logger,
			...config.persistence,
		});
		this.manifestSigner = new ManifestSignerService({
			nowFn: this.nowFn,
			...config.manifest,
		});
		this.authGuard = new LicenseAuthGuard({
			nowFn: this.nowFn,
			persistence: this.persistence,
			...config.auth,
		});
		this.costGuard = new AiGatewayCostGuard({
			nowFn: this.nowFn,
			persistence: this.persistence,
			...config.costGuard,
		});
		this.egressProxy = new EgressProxyClient({
			proxyUrl: config.egressProxyUrl,
			logger,
		});
		this.providerKeys = config.providerKeys ?? {};
		this.providerBaseUrls = config.providerBaseUrls ?? {};
		this.trustedUpstreamHosts = collectTrustedHostsFromBaseUrls(this.providerBaseUrls);
		this.adminSecret = config.adminSecret ?? process.env.DENTE_CONTROL_PLANE_ADMIN_SECRET;

		const allowed = new Set<string>(DEFAULT_ALLOWED_MODELS);
		for (const id of this.manifestSigner.getAllowedModelIds()) {
			allowed.add(id);
		}
		if (config.allowedModels) {
			allowed.clear();
			for (const id of config.allowedModels) {
				allowed.add(id);
			}
		}
		this.allowedModels = allowed;

		this.upstreamTimeoutMs = Math.max(1_000, config.upstreamTimeoutMs ?? 45_000);
		this.audioUpstreamTimeoutMs = Math.max(5_000, config.audioUpstreamTimeoutMs ?? 120_000);
		const fallbackMax = config.maxBodyBytes;
		this.maxChatBodyBytes = Math.max(64 * 1024, config.maxChatBodyBytes ?? fallbackMax ?? DEFAULT_MAX_CHAT_BYTES);
		this.maxVisionBodyBytes = Math.max(64 * 1024, config.maxVisionBodyBytes ?? fallbackMax ?? DEFAULT_MAX_VISION_BYTES);
		this.maxAudioBodyBytes = Math.max(64 * 1024, config.maxAudioBodyBytes ?? fallbackMax ?? DEFAULT_MAX_AUDIO_BYTES);
		this.maxConcurrentAudioUploads = Math.max(1, config.maxConcurrentAudioUploads ?? 8);
		this.allowInsecureLoopbackUpstream = Boolean(config.allowInsecureLoopbackUpstream);

		this.upstreamFetch =
			config.upstreamFetch ??
			(async (url, init) => {
				return this.egressProxy.fetch(url, {
					method: init.method,
					headers: init.headers,
					body: init.body,
					signal: init.signal,
					bypassProxy: init.bypassProxy,
					redirect: "manual",
					timeoutMs: this.upstreamTimeoutMs,
				});
			});
	}

	public close(): void {
		this.persistence.close();
	}

	public isReadinessOk(): {
		readonly ok: boolean;
		readonly checks: Record<string, boolean | string | number>;
	} {
		const manifestOk = this.manifestSigner.getCurrentSeq() >= 1;
		const persistenceOk = !this.persistence.isEnabled() || this.persistence.isHealthy();
		const hasAnyProviderKey = Boolean(
			this.providerKeys.geminiApiKey ||
				this.providerKeys.openaiApiKey ||
				this.providerKeys.anthropicApiKey ||
				this.providerKeys.groqApiKey ||
				this.providerKeys.yandexApiKey ||
				this.providerKeys.gigachatApiKey ||
				this.providerKeys.saluteSpeechApiKey ||
				process.env.GEMINI_API_KEY ||
				process.env.OPENAI_API_KEY ||
				process.env.ANTHROPIC_API_KEY ||
				process.env.GROQ_API_KEY ||
				process.env.YANDEX_API_KEY ||
				process.env.GIGACHAT_API_KEY ||
				process.env.SALUTESPEECH_API_KEY,
		);
		const egressStatus = this.egressProxy.getStatus();
		return {
			ok: manifestOk && persistenceOk,
			checks: {
				manifestOk,
				persistenceOk,
				persistenceEnabled: this.persistence.isEnabled(),
				providersConfigured: hasAnyProviderKey,
				egressProxyEnabled: egressStatus.enabled,
				activeAudioUploads: this.activeAudioUploads,
			},
		};
	}

	private isAdminAuthorized(req: IncomingMessage): boolean {
		const expected = this.adminSecret;
		if (!expected || expected.length < 16) return false;
		const provided = req.headers["x-control-plane-admin-secret"];
		if (typeof provided !== "string" || provided.length === 0) return false;
		return verifyBearerTokenTimingSafe(provided, expected);
	}

	public canHandle(method: string, pathOnly: string): boolean {
		if (
			method === "GET" &&
			(pathOnly === "/manifests/model-manifest-v2.json" ||
				pathOnly === "/ai-gateway/v1/manifest.v2.json" ||
				pathOnly === "/v1/manifest" ||
				pathOnly === "/v1/usage" ||
				pathOnly === "/ready")
		) {
			return true;
		}
		if (pathOnly === "/internal/revocations" && (method === "GET" || method === "POST" || method === "DELETE")) {
			return true;
		}
		if (method === "POST" && resolveGatewayEndpoint(pathOnly) !== null) {
			return true;
		}
		// Reject malformed gemini path traversal attempts with explicit 403/400 instead of falling through to 404
		if (method === "POST" && pathOnly.startsWith("/ai-gateway/gemini/")) {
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
		const serverNowIso = new Date(this.nowFn()).toISOString();

		if (
			method === "GET" &&
			(pathOnly === "/manifests/model-manifest-v2.json" ||
				pathOnly === "/ai-gateway/v1/manifest.v2.json" ||
				pathOnly === "/v1/manifest")
		) {
			this.handleGetModelManifest(req, res);
			return true;
		}

		if (method === "GET" && pathOnly === "/ready") {
			const status = this.isReadinessOk();
			sendGatewayJson(
				res,
				status.ok ? 200 : 503,
				{ ok: status.ok, service: "dente-cloud-relay", checks: status.checks },
				serverNowIso,
			);
			return true;
		}

		if (method === "GET" && pathOnly === "/v1/usage") {
			const auth = this.authGuard.verifyRequest({
				method: "GET",
				path: pathOnly,
				headers: req.headers,
				bodyBuffer: Buffer.alloc(0),
			});
			if (!auth.ok) {
				sendGatewayJson(
					res,
					auth.statusCode,
					{
						ok: false,
						error: {
							code: auth.code,
							message: auth.message,
							serverNowIso: auth.serverNowIso,
							maxSkewSec: auth.maxSkewSec,
						},
					},
					auth.serverNowIso,
				);
				return true;
			}
			const summary = this.costGuard.getUsageSummary(auth.license);
			sendGatewayJson(res, 200, { ok: true, usage: summary }, auth.serverNowIso);
			return true;
		}

		if (pathOnly === "/internal/revocations") {
			await this.handleInternalRevocations(req, res, method, serverNowIso);
			return true;
		}

		if (method === "POST" && pathOnly.startsWith("/ai-gateway/gemini/")) {
			const endpoint = resolveGatewayEndpoint(pathOnly);
			if (!endpoint) {
				sendGatewayJson(
					res,
					403,
					{
						ok: false,
						error: {
							code: "SSRF_TARGET_BLOCKED",
							message: "Invalid Gemini model or action path.",
							serverNowIso,
						},
					},
					serverNowIso,
				);
				return true;
			}
			await this.handleAiGatewayProxy(req, res, pathOnly, endpoint);
			return true;
		}

		const endpoint = method === "POST" ? resolveGatewayEndpoint(pathOnly) : null;
		if (!endpoint) return false;

		await this.handleAiGatewayProxy(req, res, pathOnly, endpoint);
		return true;
	}

	private async handleInternalRevocations(
		req: IncomingMessage,
		res: ServerResponse,
		method: string,
		serverNowIso: string,
	): Promise<void> {
		if (!this.isAdminAuthorized(req)) {
			sendGatewayJson(
				res,
				403,
				{ ok: false, error: { code: "FORBIDDEN", message: "Admin secret required.", serverNowIso } },
				serverNowIso,
			);
			return;
		}
		if (method === "GET") {
			sendGatewayJson(
				res,
				200,
				{ ok: true, revocations: this.authGuard.listRevocations() },
				serverNowIso,
			);
			return;
		}
		let bodyBuffer: Buffer;
		try {
			bodyBuffer = await readRawRequestBody(req, 16 * 1024);
		} catch {
			sendGatewayJson(
				res,
				400,
				{ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid request body.", serverNowIso } },
				serverNowIso,
			);
			return;
		}
		let parsedRaw: unknown;
		try {
			parsedRaw = JSON.parse(bodyBuffer.toString("utf8"));
		} catch {
			sendGatewayJson(
				res,
				400,
				{ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid JSON payload.", serverNowIso } },
				serverNowIso,
			);
			return;
		}
		const parsed = revocationBodySchema.safeParse(parsedRaw);
		if (!parsed.success) {
			sendGatewayJson(
				res,
				400,
				{ ok: false, error: { code: "VALIDATION_ERROR", message: "Invalid revocation payload.", serverNowIso } },
				serverNowIso,
			);
			return;
		}
		if (method === "POST") {
			const entry = this.authGuard.revoke({
				kind: parsed.data.kind as RevocationKind,
				value: parsed.data.value,
				reason: parsed.data.reason,
				ttlMs: parsed.data.ttlMs,
			});
			this.logger.info({ kind: entry.kind, value: entry.value }, "Gateway revocation added");
			sendGatewayJson(res, 201, { ok: true, revocation: entry }, serverNowIso);
			return;
		}
		const removed = this.authGuard.unrevoke(parsed.data.kind, parsed.data.value);
		sendGatewayJson(res, 200, { ok: true, removed }, serverNowIso);
	}

	private handleGetModelManifest(req: IncomingMessage, res: ServerResponse): void {
		const snapshot = this.manifestSigner.getSignedManifestSnapshot();
		const ifNoneMatch = req.headers["if-none-match"];
		const normalizedInm = typeof ifNoneMatch === "string" ? ifNoneMatch.trim() : "";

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

	private resolveMaxBodyBytesForKind(kind: AiGatewayRequestKind): number {
		if (kind === "audio") return this.maxAudioBodyBytes;
		if (kind === "vision") return this.maxVisionBodyBytes;
		return this.maxChatBodyBytes;
	}

	private async handleAiGatewayProxy(
		req: IncomingMessage,
		res: ServerResponse,
		pathOnly: string,
		endpoint: ResolvedEndpointRoute,
	): Promise<void> {
		const kind = endpoint.kind;
		const serverNowIso = new Date(this.nowFn()).toISOString();

		if (kind === "audio" && this.activeAudioUploads >= this.maxConcurrentAudioUploads) {
			sendGatewayJson(
				res,
				429,
				{
					ok: false,
					error: {
						code: "RATE_LIMIT_EXCEEDED",
						message: "Too many concurrent audio transcriptions; retry shortly.",
						serverNowIso,
						retryable: true,
					},
				},
				serverNowIso,
				{ "retry-after": "2" },
			);
			return;
		}

		if (kind === "audio") {
			this.activeAudioUploads += 1;
		}

		try {
			const maxBytes = this.resolveMaxBodyBytesForKind(kind);
			let bodyBuffer: Buffer;
			try {
				bodyBuffer = await readRawRequestBody(req, maxBytes);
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
					"AI Gateway request rejected by auth/revocation/clock guard",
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

			let model = endpoint.geminiModel ?? (kind === "audio" ? "gemini-3.8-flash" : "");
			let providerHint: string | undefined;
			let requestedMaxTokens: number | undefined;
			let audioSeconds = 0;
			let parsedJsonObject: Record<string, unknown> | null = null;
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

				if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
					const obj = parsedJson as Record<string, unknown>;
					for (const forbiddenKey of FORBIDDEN_CLIENT_URL_KEYS) {
						if (Object.prototype.hasOwnProperty.call(obj, forbiddenKey) && obj[forbiddenKey] !== undefined) {
							this.logger.warn(
								{ licenseId: authResult.license.licenseId, route: pathOnly, forbiddenKey },
								"Blocked client attempt to override upstream URL",
							);
							sendGatewayJson(
								res,
								403,
								{
									ok: false,
									error: {
										code: "SSRF_TARGET_BLOCKED",
										message: "Client-supplied upstream URL overrides are forbidden.",
										serverNowIso: authResult.serverNowIso,
									},
								},
								authResult.serverNowIso,
							);
							return;
						}
					}
					parsedJsonObject = obj;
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
				} else if (kind === "embeddings") {
					const parsedEmb = embeddingsMetaSchema.safeParse(parsedJson);
					if (!parsedEmb.success) {
						sendGatewayJson(
							res,
							400,
							{
								ok: false,
								error: {
									code: "VALIDATION_ERROR",
									message: "Missing required 'model' field in embeddings request.",
									serverNowIso: authResult.serverNowIso,
								},
							},
							authResult.serverNowIso,
						);
						return;
					}
					model = parsedEmb.data.model;
					providerHint = parsedEmb.data.provider;
				} else if (kind === "gemini_native") {
					model = endpoint.geminiModel ?? "";
					providerHint = "gemini";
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
				const modelHeader = req.headers["x-dente-model"];
				const providerHeader = req.headers["x-dente-provider"];
				if (typeof modelHeader === "string" && modelHeader.trim().length > 0) {
					model = modelHeader.trim();
				}
				if (typeof providerHeader === "string" && providerHeader.trim().length > 0) {
					providerHint = providerHeader.trim();
				}
			}

			// 1. Sovereign RF residency + anti-SSRF + model allowlist check
			const headerResidency =
				typeof req.headers["x-dente-data-residency"] === "string"
					? req.headers["x-dente-data-residency"]
					: undefined;
			const rfRoute = resolveRfPolicyUpstreamRoute({
				kind,
				model,
				providerHint,
				geminiAction: endpoint.geminiAction,
				forceRfGateway: endpoint.forceRfGateway,
				licenseDataResidency: authResult.license.dataResidency,
				headerDataResidency: headerResidency,
				providerKeys: this.providerKeys,
				baseUrls: this.providerBaseUrls,
				allowedModels: this.allowedModels,
				trustedUpstreamHosts: this.trustedUpstreamHosts,
				allowInsecureLoopback: this.allowInsecureLoopbackUpstream,
			});
			if (!rfRoute.allowed) {
				this.logger.warn(
					{
						licenseId: authResult.license.licenseId,
						orgId: authResult.orgId,
						deviceId: authResult.deviceId,
						route: pathOnly,
						model,
						code: rfRoute.code,
					},
					"Blocked AI Gateway request by policy/allowlist/SSRF guard",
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

			// 2. Multi-tier cost & per-org/per-device rate limit check
			const estimatedPromptTokens = Math.max(1, Math.ceil(bodyBuffer.byteLength / 4));
			const quotaCheck = this.costGuard.checkPreRequest({
				license: authResult.license,
				deviceId: authResult.deviceId,
				requestedMaxTokens,
				estimatedPromptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
			});
			if (!quotaCheck.allowed) {
				this.logger.warn(
					{
						licenseId: authResult.license.licenseId,
						orgId: authResult.orgId,
						deviceId: authResult.deviceId,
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
					{ "retry-after": String(quotaCheck.retryAfterSec) },
				);
				return;
			}

			// Clamp max_tokens using the single parsed JSON object (no double JSON.parse)
			if (parsedJsonObject && kind !== "audio" && kind !== "embeddings" && kind !== "gemini_native") {
				const rawMaxTokens = parsedJsonObject.max_tokens;
				if (typeof rawMaxTokens === "number" && rawMaxTokens > quotaCheck.clampedMaxTokens) {
					outboundBody = JSON.stringify({
						...parsedJsonObject,
						max_tokens: quotaCheck.clampedMaxTokens,
					});
				}
			}

			// 3. Upstream call with immediate abort on client disconnect & timeout
			const upstreamAbortController = new AbortController();
			const effectiveTimeoutMs = kind === "audio" ? this.audioUpstreamTimeoutMs : this.upstreamTimeoutMs;
			const timeoutHandle = setTimeout(() => {
				upstreamAbortController.abort(new Error("UPSTREAM_TIMEOUT"));
			}, effectiveTimeoutMs);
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
				...rfRoute.target.extraHeaders,
			};
			if (rfRoute.target.authHeaderValue) {
				upstreamHeaders[rfRoute.target.authHeaderName] = rfRoute.target.authHeaderValue;
			}

			const startedAtMs = this.nowFn();
			try {
				const upstreamRes = await this.upstreamFetch(rfRoute.target.endpointUrl, {
					method: "POST",
					headers: upstreamHeaders,
					body: outboundBody,
					signal: upstreamAbortController.signal,
					bypassProxy: !rfRoute.target.useEgressProxy,
					redirect: "manual",
				});

				// Validate upstream redirects strictly (never follow redirects to private/arbitrary hosts)
				if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
					const loc = upstreamRes.headers.get("location");
					if (!loc) {
						sendGatewayJson(
							res,
							502,
							{
								ok: false,
								error: {
									code: "UPSTREAM_ERROR",
									message: "Upstream returned an empty redirect.",
									serverNowIso: authResult.serverNowIso,
									retryable: false,
								},
							},
							authResult.serverNowIso,
						);
						return;
					}
					const resolvedRedirect = new URL(loc, rfRoute.target.endpointUrl).toString();
					const redirectCheck = validateUpstreamEndpointUrl(resolvedRedirect, {
						requireRfHost: endpoint.forceRfGateway || authResult.license.dataResidency === "rf_only",
						trustedHosts: this.trustedUpstreamHosts,
						allowInsecureLoopback: this.allowInsecureLoopbackUpstream,
					});
					sendGatewayJson(
						res,
						redirectCheck.ok ? 502 : 403,
						{
							ok: false,
							error: {
								code: redirectCheck.ok ? "UPSTREAM_ERROR" : "SSRF_TARGET_BLOCKED",
								message: redirectCheck.ok
									? "Upstream redirects are not followed by the gateway."
									: redirectCheck.reason,
								serverNowIso: authResult.serverNowIso,
								retryable: false,
							},
						},
						authResult.serverNowIso,
					);
					return;
				}

				const upstreamCt = upstreamRes.headers.get("content-type") ?? "application/json; charset=utf-8";
				const retryAfterHeader = upstreamRes.headers.get("retry-after");
				const isErrorStatus = upstreamRes.status >= 400;
				const isSseStream = !isErrorStatus && upstreamCt.toLowerCase().includes("text/event-stream");

				// Streaming SSE path with strict drain backpressure & line-buffered usage extraction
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
					let lineBuffer = "";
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
								if (!res.write(value)) {
									await once(res, "drain", { signal: upstreamAbortController.signal });
								}
								lineBuffer += decoder.decode(value, { stream: true });
								const lines = lineBuffer.split(/\r?\n/);
								lineBuffer = lines.pop() ?? "";
								for (const line of lines) {
									const parsedUsage = tryExtractUsageFromSseLine(line);
									if (parsedUsage) finalUsage = parsedUsage;
								}
							}
						}
						// Flush trailing line buffer after EOF
						if (lineBuffer.trim().length > 0) {
							const trailingUsage = tryExtractUsageFromSseLine(lineBuffer);
							if (trailingUsage) finalUsage = trailingUsage;
						}
					} finally {
						reader.releaseLock();
					}

					if (!res.writableEnded && !res.destroyed) {
						res.end();
					}

					// Only bill when at least one chunk was actually streamed
					if (streamedBytes > 0) {
						const usage = finalUsage ?? {
							promptTokens: estimatedPromptTokens,
							completionTokens: Math.max(1, Math.ceil(streamedBytes / 8)),
						};
						const billing = this.costGuard.recordUsage({
							licenseId: authResult.license.licenseId,
							orgId: authResult.orgId,
							deviceId: authResult.deviceId,
							modelId: rfRoute.target.model,
							provider: rfRoute.target.provider,
							promptTokens: usage.promptTokens,
							completionTokens: usage.completionTokens,
							audioSeconds,
						});
						this.logger.info(
							{
								licenseId: billing.licenseId,
								orgId: authResult.orgId,
								deviceId: authResult.deviceId,
								route: pathOnly,
								provider: billing.provider,
								modelId: billing.modelId,
								statusCode: upstreamRes.status,
								stream: true,
								clientDisconnected,
								promptTokens: billing.promptTokens,
								completionTokens: billing.completionTokens,
								costMicroUsd: billing.costMicroUsd,
								latencyMs: this.nowFn() - startedAtMs,
							},
							"AI Gateway SSE stream completed",
						);
					}
					return;
				}

				// Upstream 4xx / 5xx: pass through honest status & Retry-After, ZERO billing
				if (isErrorStatus) {
					const errBuf = Buffer.from(await upstreamRes.arrayBuffer());
					const extraRespHeaders: Record<string, string> = {
						"content-type": upstreamCt,
						"content-length": String(errBuf.byteLength),
						"x-dente-server-time": authResult.serverNowIso,
						"cache-control": "no-store",
					};
					if (retryAfterHeader) {
						extraRespHeaders["retry-after"] = retryAfterHeader;
					}
					if (!res.headersSent && !res.destroyed) {
						res.writeHead(upstreamRes.status, extraRespHeaders);
						res.end(errBuf);
					}
					this.logger.warn(
						{
							licenseId: authResult.license.licenseId,
							orgId: authResult.orgId,
							deviceId: authResult.deviceId,
							route: pathOnly,
							provider: rfRoute.target.provider,
							modelId: rfRoute.target.model,
							statusCode: upstreamRes.status,
							billed: false,
							latencyMs: this.nowFn() - startedAtMs,
						},
						"AI Gateway upstream returned error status (0 billing)",
					);
					return;
				}

				// Successful non-streaming response: stream large bodies directly without buffering whole payload in RAM
				const contentLenHeader = upstreamRes.headers.get("content-length");
				const declaredRespBytes = contentLenHeader ? Number.parseInt(contentLenHeader, 10) : Number.NaN;
				const shouldBufferForUsage =
					upstreamCt.toLowerCase().includes("application/json") &&
					Number.isFinite(declaredRespBytes) &&
					declaredRespBytes >= 0 &&
					declaredRespBytes <= MAX_JSON_USAGE_BUFFER_BYTES;

				if (!shouldBufferForUsage && upstreamRes.body) {
					if (!res.headersSent && !res.destroyed) {
						const passHeaders: Record<string, string> = {
							"content-type": upstreamCt,
							"x-dente-server-time": authResult.serverNowIso,
							"cache-control": "no-store",
						};
						if (Number.isFinite(declaredRespBytes) && declaredRespBytes >= 0) {
							passHeaders["content-length"] = String(declaredRespBytes);
						}
						if (retryAfterHeader) {
							passHeaders["retry-after"] = retryAfterHeader;
						}
						res.writeHead(upstreamRes.status, passHeaders);
					}
					let streamedBytes = 0;
					const nodeReadable = Readable.fromWeb(upstreamRes.body as import("node:stream/web").ReadableStream<Uint8Array>);
					nodeReadable.on("data", (chunk: Buffer | Uint8Array) => {
						streamedBytes += chunk.byteLength;
					});
					await pipeline(nodeReadable, res, { signal: upstreamAbortController.signal });

					const billing = this.costGuard.recordUsage({
						licenseId: authResult.license.licenseId,
						orgId: authResult.orgId,
						deviceId: authResult.deviceId,
						modelId: rfRoute.target.model,
						provider: rfRoute.target.provider,
						promptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
						completionTokens: kind === "audio" ? 0 : Math.max(1, Math.ceil(streamedBytes / 4)),
						audioSeconds: kind === "audio" ? Math.max(1, audioSeconds) : 0,
					});
					this.logger.info(
						{
							licenseId: billing.licenseId,
							orgId: authResult.orgId,
							deviceId: authResult.deviceId,
							route: pathOnly,
							provider: billing.provider,
							modelId: billing.modelId,
							statusCode: upstreamRes.status,
							stream: false,
							promptTokens: billing.promptTokens,
							completionTokens: billing.completionTokens,
							audioSeconds: billing.audioSeconds,
							costMicroUsd: billing.costMicroUsd,
							latencyMs: this.nowFn() - startedAtMs,
						},
						"AI Gateway streamed response completed",
					);
					return;
				}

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
					orgId: authResult.orgId,
					deviceId: authResult.deviceId,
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
						orgId: authResult.orgId,
						deviceId: authResult.deviceId,
						route: pathOnly,
						provider: billing.provider,
						modelId: billing.modelId,
						statusCode: upstreamRes.status,
						stream: false,
						promptTokens: billing.promptTokens,
						completionTokens: billing.completionTokens,
						audioSeconds: billing.audioSeconds,
						costMicroUsd: billing.costMicroUsd,
						latencyMs: this.nowFn() - startedAtMs,
					},
					"AI Gateway request completed",
				);
			} catch (err: unknown) {
				if (clientDisconnected) {
					this.logger.info(
						{
							licenseId: authResult.license.licenseId,
							orgId: authResult.orgId,
							deviceId: authResult.deviceId,
							route: pathOnly,
							provider: rfRoute.target.provider,
							modelId: rfRoute.target.model,
							abortedByClient: true,
							billed: false,
						},
						"AI Gateway upstream aborted after client disconnect",
					);
					return;
				}
				this.logger.warn(
					{
						licenseId: authResult.license.licenseId,
						orgId: authResult.orgId,
						deviceId: authResult.deviceId,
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
		} finally {
			if (kind === "audio") {
				this.activeAudioUploads = Math.max(0, this.activeAudioUploads - 1);
			}
		}
	}
}
