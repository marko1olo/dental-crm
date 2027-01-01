/**
 * @file apps/cloud-relay/src/routes/aiGateway.ts
 * @description Live HTTP handlers for Sealed AI Gateway Relay & ModelManifestV2 CDN:
 * - GET  /v1/manifest, /manifests/model-manifest-v2.json, /ai-gateway/v1/manifest.v2.json
 * - GET  /v1/usage
 * - GET  /ready
 * - POST /ai-gateway/{,v1/}{chat/completions,embeddings,audio/transcriptions,vision/triage,decisions}
 * - POST /ai-gateway/gemini/v1beta/models/:modelAction
 * - POST /rf-gateway/v1/{chat/completions,embeddings,audio/transcriptions,vision/triage,decisions}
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
import { maskKeysInText, serializeRelayError, type RelayLogger } from "../logger.js";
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
	buildProviderAuthHeader,
	collectRelayProviderKeys,
	isBudgetOrQuotaExceeded403,
	normalizeCloptimaModelName,
	RelayProviderKeyPool,
	resolveRelayKeyContour,
	sanitizeAgentRouterText,
} from "../services/providerKeyPool.js";
import {
	AiGatewayCostGuard,
	buildProviderEndpointUrl,
	DEFAULT_ALLOWED_MODELS,
	estimateCostMicroUsd,
	parseGeminiModelAction,
	resolveRfPolicyUpstreamRoute,
	validateUpstreamEndpointUrl,
	type AiGatewayCostGuardConfig,
	type AiGatewayRequestKind,
	type AiGatewayUpstreamProvider,
	type BudgetReservation,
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
		readonly timeoutMs?: number | undefined;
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
const MAX_ERROR_BODY_BYTES = 64 * 1024;
const CONSERVATIVE_AUDIO_BYTES_PER_SECOND = 16 * 1024; // ~128 kbps lower-bound estimate when duration metadata missing
const MAX_MULTIPART_PARTS_SCAN = 64;
const MAX_MULTIPART_HEADER_BYTES = 8 * 1024;
const MAX_MULTIPART_TEXT_FIELD_BYTES = 256;

const NON_OPENAI_MULTIPART_PROVIDERS = new Set<AiGatewayUpstreamProvider>([
	"yandexgpt",
	"salutespeech",
	"gigachat",
]);

interface ParsedMultipartBoundary {
	readonly boundary: string;
	readonly eol: "\r\n" | "\n";
	readonly delimiter: Buffer;
}

interface MultipartFieldMatch {
	readonly found: true;
	readonly value: string;
	readonly valueStart: number;
	readonly valueEnd: number;
}

function parseMultipartBoundary(
	bodyBuffer: Buffer,
	contentType: string,
): ParsedMultipartBoundary | null {
	if (!contentType.toLowerCase().includes("multipart/form-data")) return null;
	const match = /;\s*boundary=(?:"([^"\r\n]+)"|([^\s;"\r\n]+))/i.exec(contentType);
	const boundary = (match?.[1] ?? match?.[2] ?? "").trim();
	if (!boundary || boundary.length > 200 || /[\r\n]/.test(boundary)) return null;
	const delimiter = Buffer.from(`--${boundary}`, "latin1");
	if (bodyBuffer.byteLength < delimiter.byteLength + 1) return null;
	if (!bodyBuffer.subarray(0, delimiter.byteLength).equals(delimiter)) return null;
	const nextByte = bodyBuffer[delimiter.byteLength];
	const nextByteAfter = bodyBuffer[delimiter.byteLength + 1];
	let eol: "\r\n" | "\n" | null = null;
	if (nextByte === 0x0d && nextByteAfter === 0x0a) {
		eol = "\r\n";
	} else if (nextByte === 0x0a) {
		eol = "\n";
	}
	if (!eol) return null;
	return { boundary, eol, delimiter };
}

function findMultipartTextField(
	bodyBuffer: Buffer,
	parsed: ParsedMultipartBoundary,
	fieldName: string,
): MultipartFieldMatch | { readonly found: false } {
	const eolBuf = Buffer.from(parsed.eol, "latin1");
	const doubleEolBuf = Buffer.from(parsed.eol + parsed.eol, "latin1");
	const nextDelimiterBuf = Buffer.from(parsed.eol + "--" + parsed.boundary, "latin1");
	const targetLower = fieldName.toLowerCase();
	let cursor = 0;

	for (let partIdx = 0; partIdx < MAX_MULTIPART_PARTS_SCAN; partIdx += 1) {
		if (cursor + parsed.delimiter.byteLength > bodyBuffer.byteLength) return { found: false };
		if (!bodyBuffer.subarray(cursor, cursor + parsed.delimiter.byteLength).equals(parsed.delimiter)) {
			return { found: false };
		}
		const afterDelim = cursor + parsed.delimiter.byteLength;
		if (
			afterDelim + 1 < bodyBuffer.byteLength &&
			bodyBuffer[afterDelim] === 0x2d &&
			bodyBuffer[afterDelim + 1] === 0x2d
		) {
			return { found: false };
		}
		if (!bodyBuffer.subarray(afterDelim, afterDelim + eolBuf.byteLength).equals(eolBuf)) {
			return { found: false };
		}
		const headerStart = afterDelim + eolBuf.byteLength;
		const headerEnd = bodyBuffer.indexOf(doubleEolBuf, headerStart);
		if (headerEnd < 0 || headerEnd - headerStart > MAX_MULTIPART_HEADER_BYTES) {
			return { found: false };
		}
		const valueStart = headerEnd + doubleEolBuf.byteLength;
		const nextBoundary = bodyBuffer.indexOf(nextDelimiterBuf, valueStart);
		if (nextBoundary < 0) return { found: false };

		const headerText = bodyBuffer.subarray(headerStart, headerEnd).toString("utf8");
		const dispositionLine = headerText
			.split(/\r?\n/)
			.find((line) => line.toLowerCase().startsWith("content-disposition:"));
		if (dispositionLine && !/;\s*filename\s*=/i.test(dispositionLine)) {
			const nameMatch = /;\s*name=(?:"([^"\r\n]*)"|([^\s;"\r\n]+))/i.exec(dispositionLine);
			const parsedName = (nameMatch?.[1] ?? nameMatch?.[2] ?? "").trim().toLowerCase();
			if (parsedName === targetLower) {
				if (nextBoundary - valueStart > MAX_MULTIPART_TEXT_FIELD_BYTES) {
					return { found: false };
				}
				return {
					found: true,
					value: bodyBuffer.subarray(valueStart, nextBoundary).toString("utf8"),
					valueStart,
					valueEnd: nextBoundary,
				};
			}
		}

		cursor = nextBoundary + eolBuf.byteLength;
	}
	return { found: false };
}

function ensureMultipartModelField(
	bodyBuffer: Buffer,
	contentType: string,
	model: string,
): Buffer {
	const trimmedModel = model.trim();
	if (!trimmedModel || /[\r\n]/.test(trimmedModel)) return bodyBuffer;
	const parsed = parseMultipartBoundary(bodyBuffer, contentType);
	if (!parsed) return bodyBuffer;
	const existing = findMultipartTextField(bodyBuffer, parsed, "model");
	const modelBytes = Buffer.from(trimmedModel, "utf8");
	if (existing.found) {
		if (existing.value.trim() === trimmedModel) return bodyBuffer;
		return Buffer.concat([
			bodyBuffer.subarray(0, existing.valueStart),
			modelBytes,
			bodyBuffer.subarray(existing.valueEnd),
		]);
	}
	const injectedPart = Buffer.from(
		`--${parsed.boundary}${parsed.eol}Content-Disposition: form-data; name="model"${parsed.eol}${parsed.eol}${trimmedModel}${parsed.eol}`,
		"utf8",
	);
	return Buffer.concat([injectedPart, bodyBuffer]);
}

function estimateAudioSecondsFromBuffer(
	bodyBuffer: Uint8Array,
	contentType: string,
	explicitSeconds: number,
): number {
	const declared = Number.isFinite(explicitSeconds) && explicitSeconds > 0 ? explicitSeconds : 0;
	const ct = contentType.toLowerCase();
	if (ct.includes("application/json")) {
		return Math.max(1, Math.ceil(declared));
	}
	// Parse WAV RIFF/WAVE header byteRate when present and valid
	if (bodyBuffer.byteLength >= 44) {
		const buf = Buffer.from(bodyBuffer.buffer, bodyBuffer.byteOffset, Math.min(bodyBuffer.byteLength, 256));
		if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WAVE") {
			const byteRate = buf.readUInt32LE(28);
			if (byteRate >= 4_000 && byteRate <= 1_000_000) {
				const wavSeconds = Math.ceil(Math.max(1, bodyBuffer.byteLength - 44) / byteRate);
				return Math.max(1, declared, wavSeconds);
			}
		}
	}
	const sizeBasedSeconds = Math.max(1, Math.ceil(bodyBuffer.byteLength / CONSERVATIVE_AUDIO_BYTES_PER_SECOND));
	return Math.max(declared, sizeBasedSeconds);
}

async function readBoundedResponseBuffer(
	upstreamRes: Response,
	maxBytes: number,
	onCancelError?: (err: unknown) => void,
): Promise<Buffer> {
	if (!upstreamRes.body) {
		return Buffer.alloc(0);
	}
	const reader = upstreamRes.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (total < maxBytes) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			const remaining = maxBytes - total;
			if (value.byteLength >= remaining) {
				chunks.push(value.subarray(0, remaining));
				total += remaining;
				await reader.cancel().catch((cancelErr: unknown) => {
					onCancelError?.(cancelErr);
				});
				break;
			}
			chunks.push(value);
			total += value.byteLength;
		}
	} finally {
		reader.releaseLock();
	}
	return Buffer.concat(chunks, total);
}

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
		model: z.string().min(1).max(160).optional(),
		provider: z.string().min(1).max(64).optional(),
		audioSeconds: z.number().nonnegative().max(7200).optional(),
	})
	.passthrough();

const decisionsMetaSchema = z
	.object({
		model: z.string().min(1).max(160),
		provider: z.string().min(1).max(64).optional(),
		input: z.array(z.unknown()).min(1),
		questions: z.record(z.unknown()).refine((q) => Object.keys(q).length > 0),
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

function sanitizeUpstreamErrorBody(params: {
	readonly status: number;
	readonly contentType: string;
	readonly errBuf: Buffer;
	readonly serverNowIso: string;
}): { readonly body: Buffer; readonly contentType: string } {
	const errText = params.errBuf.toString("utf8");
	const isBudgetErr =
		params.status === 402 || isBudgetOrQuotaExceeded403(params.status, errText);
	const leaksInternalDetails =
		/litellm|openrouterexception|traceback \(most recent call last\)|https?:\/\/[^\s"'<>]+|sk-[a-zA-Z0-9_-]{8,}|AIza[a-zA-Z0-9_-]{8,}|AQVN[a-zA-Z0-9_-]{8,}/i.test(
			errText,
		);
	const maskedErrText = maskKeysInText(errText);
	const shouldSanitizeBody =
		isBudgetErr || leaksInternalDetails || maskedErrText !== errText;
	if (!shouldSanitizeBody) {
		return { body: params.errBuf, contentType: params.contentType };
	}
	return {
		body: Buffer.from(
			JSON.stringify({
				ok: false,
				error: {
					code: isBudgetErr ? "UPSTREAM_BUDGET_EXCEEDED" : "UPSTREAM_ERROR",
					message: isBudgetErr
						? "Лимит бюджета внешнего провайдера ИИ исчерпан. Повторите запрос позже или переключите модель."
						: "Внешний сервис ИИ временно недоступен. Повторите запрос.",
					serverNowIso: params.serverNowIso,
					retryable: params.status === 429 || params.status >= 500,
				},
			}),
			"utf8",
		),
		contentType: "application/json; charset=utf-8",
	};
}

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

interface ExtractedUsageMetrics {
	readonly promptTokens: number;
	readonly cachedPromptTokens?: number | undefined;
	readonly completionTokens: number;
	readonly reasoningTokens?: number | undefined;
}

function readOptionalTokenInt(obj: object, key: string): number | undefined {
	const raw = Reflect.get(obj, key);
	return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : undefined;
}

function extractUsageFromJsonObject(raw: unknown): ExtractedUsageMetrics | null {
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
	const promptDetails = Reflect.get(usage, "prompt_tokens_details");
	const completionDetails = Reflect.get(usage, "completion_tokens_details");
	const cachedPromptTokens =
		(promptDetails && typeof promptDetails === "object"
			? readOptionalTokenInt(promptDetails, "cached_tokens")
			: undefined) ??
		readOptionalTokenInt(usage, "prompt_cache_hit_tokens") ??
		readOptionalTokenInt(usage, "cachedContentTokenCount") ??
		readOptionalTokenInt(usage, "cache_read_input_tokens");
	const reasoningTokens =
		(completionDetails && typeof completionDetails === "object"
			? readOptionalTokenInt(completionDetails, "reasoning_tokens")
			: undefined) ??
		readOptionalTokenInt(usage, "thoughtsTokenCount");
	if (typeof p === "number" || typeof c === "number") {
		return {
			promptTokens: typeof p === "number" && Number.isFinite(p) ? Math.max(0, Math.trunc(p)) : 0,
			completionTokens: typeof c === "number" && Number.isFinite(c) ? Math.max(0, Math.trunc(c)) : 0,
			...(cachedPromptTokens !== undefined ? { cachedPromptTokens } : {}),
			...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
		};
	}
	return null;
}

function tryExtractUsageFromSseLine(line: string): ExtractedUsageMetrics | null {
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
	if (pathOnly === "/ai-gateway/decisions" || pathOnly === "/ai-gateway/v1/decisions") {
		return { kind: "decisions", forceRfGateway: false };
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
	if (pathOnly === "/rf-gateway/v1/decisions" || pathOnly === "/rf-gateway/decisions") {
		return { kind: "decisions", forceRfGateway: true };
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
	public readonly keyPool: RelayProviderKeyPool;
	private readonly providerKeys: UpstreamProviderKeys;
	private readonly providerBaseUrls: UpstreamProviderBaseUrls;
	private readonly trustedUpstreamHosts: Set<string>;
	private readonly explicitAllowedModels: Set<string> | null;
	private cachedAllowedModelsSeq = -1;
	private cachedAllowedModels: Set<string> = new Set();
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
			allowInsecureLoopback: config.allowInsecureLoopbackUpstream,
			logger,
		});
		this.keyPool = new RelayProviderKeyPool({ nowFn: this.nowFn });
		this.providerKeys = config.providerKeys ?? {};
		this.providerBaseUrls = config.providerBaseUrls ?? {};
		this.trustedUpstreamHosts = collectTrustedHostsFromBaseUrls(this.providerBaseUrls);
		this.adminSecret = config.adminSecret ?? process.env.DENTE_CONTROL_PLANE_ADMIN_SECRET;

		if (config.allowedModels) {
			this.explicitAllowedModels = new Set<string>(config.allowedModels);
		} else {
			this.explicitAllowedModels = null;
			this.refreshAllowedModels();
		}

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
					timeoutMs: init.timeoutMs ?? this.upstreamTimeoutMs,
				});
			});
	}

	public close(): void {
		this.egressProxy.destroy();
		this.persistence.close();
	}

	private refreshAllowedModels(): ReadonlySet<string> {
		if (this.explicitAllowedModels !== null) {
			return this.explicitAllowedModels;
		}
		const currentSeq = this.manifestSigner.getCurrentSeq();
		if (currentSeq === this.cachedAllowedModelsSeq) {
			return this.cachedAllowedModels;
		}
		const allowed = new Set<string>(DEFAULT_ALLOWED_MODELS);
		for (const evictedId of this.manifestSigner.getEvictedModelIds()) {
			allowed.delete(evictedId);
		}
		for (const disabledId of this.manifestSigner.getDisabledModelIds()) {
			allowed.delete(disabledId);
		}
		for (const id of this.manifestSigner.getAllowedModelIds()) {
			allowed.add(id);
		}
		this.cachedAllowedModels = allowed;
		this.cachedAllowedModelsSeq = currentSeq;
		return allowed;
	}

	public getAllowedModels(): ReadonlySet<string> {
		return this.refreshAllowedModels();
	}

	public isReadinessOk(): {
		readonly ok: boolean;
		readonly checks: Record<string, boolean | string | number>;
	} {
		const manifestOk = this.manifestSigner.getCurrentSeq() >= 1;
		const persistenceOk = !this.persistence.isEnabled() || this.persistence.isHealthy();
		const hasAnyProviderKey = Boolean(
			collectRelayProviderKeys("gemini", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("groq", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("modular", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("cloptima", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("dl_new", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("agentrouter", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("openai", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("anthropic", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("deepseek", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("openrouter", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("yandexgpt", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("gigachat", this.providerKeys).length > 0 ||
				collectRelayProviderKeys("salutespeech", this.providerKeys).length > 0,
		);
		const egressStatus = this.egressProxy.getStatus();
		return {
			ok: manifestOk && persistenceOk && hasAnyProviderKey,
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

		// Verify auth/revocation/clock/device BEFORE occupying audio concurrency slots or reading up to 25 MB body
		const preAuth = this.authGuard.verifyRequestPreBody(req.headers);
		if (!preAuth.ok) {
			this.logger.warn(
				{
					route: pathOnly,
					code: preAuth.code,
					statusCode: preAuth.statusCode,
				},
				"AI Gateway request rejected before body read by auth/revocation/clock guard",
			);
			sendGatewayJson(
				res,
				preAuth.statusCode,
				{
					ok: false,
					error: {
						code: preAuth.code,
						message: preAuth.message,
						serverNowIso: preAuth.serverNowIso,
						maxSkewSec: preAuth.maxSkewSec,
						retryable: preAuth.code === "CLOCK_SKEW_EXCEEDED",
					},
				},
				preAuth.serverNowIso,
			);
			return;
		}

		const reservedInFlightNonceKey =
			preAuth.authMode === "ed25519_headers" ? preAuth.inFlightNonceKey : undefined;
		let bodyBuffer: Buffer;
		try {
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

				const authResult =
					preAuth.authMode === "dgt1_token"
						? preAuth.verified
						: this.authGuard.verifyRequest({
								method: "POST",
								path: pathOnly,
								headers: req.headers,
								bodyBuffer,
								reservedInFlightNonceKey,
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
				this.authGuard.releaseInFlightNonce(reservedInFlightNonceKey);

			const contentType =
				typeof req.headers["content-type"] === "string"
					? req.headers["content-type"]
					: "application/json";
			const isJsonBody = contentType.toLowerCase().includes("application/json");

			const defaultAudioModel =
				kind === "audio" ? (this.manifestSigner.getDefaultAudioModelId() ?? "") : "";
			let model = endpoint.geminiModel ?? defaultAudioModel;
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
					model = parsedAudio.data.model ?? defaultAudioModel;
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
				} else if (kind === "decisions") {
					const parsedDecisions = decisionsMetaSchema.safeParse(parsedJson);
					if (!parsedDecisions.success) {
						sendGatewayJson(
							res,
							400,
							{
								ok: false,
								error: {
									code: "VALIDATION_ERROR",
									message: "Invalid decisions request payload (requires model, non-empty input, and questions).",
									serverNowIso: authResult.serverNowIso,
								},
							},
							authResult.serverNowIso,
						);
						return;
					}
					model = parsedDecisions.data.model;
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
				} else if (kind === "audio") {
					const parsedBoundary = parseMultipartBoundary(bodyBuffer, contentType);
					const formModel = parsedBoundary
						? findMultipartTextField(bodyBuffer, parsedBoundary, "model")
						: { found: false as const };
					if (formModel.found && formModel.value.trim().length > 0) {
						model = formModel.value.trim();
					}
				}
				if (typeof providerHeader === "string" && providerHeader.trim().length > 0) {
					providerHint = providerHeader.trim();
				} else if (kind === "audio") {
					const parsedBoundary = parseMultipartBoundary(bodyBuffer, contentType);
					const formProvider = parsedBoundary
						? findMultipartTextField(bodyBuffer, parsedBoundary, "provider")
						: { found: false as const };
					if (formProvider.found && formProvider.value.trim().length > 0) {
						providerHint = formProvider.value.trim();
					}
				}
			}

			// 1. Sovereign RF residency + anti-SSRF + model allowlist check
			const headerResidency =
				typeof req.headers["x-dente-data-residency"] === "string"
					? req.headers["x-dente-data-residency"]
					: undefined;
			const headerSessionId =
				typeof req.headers["x-dente-session-id"] === "string" &&
				req.headers["x-dente-session-id"].trim().length > 0
					? req.headers["x-dente-session-id"].trim()
					: undefined;
			const rfRoute = resolveRfPolicyUpstreamRoute({
				kind,
				model,
				providerHint,
				geminiAction: endpoint.geminiAction,
				forceRfGateway: endpoint.forceRfGateway,
				licenseDataResidency: authResult.license.dataResidency,
				headerDataResidency: headerResidency,
				sessionId: headerSessionId,
				providerKeys: this.providerKeys,
				baseUrls: this.providerBaseUrls,
				allowedModels: this.getAllowedModels(),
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

			// 2. Multi-tier cost & per-org/per-device rate limit check with synchronous in-flight budget reservation
			const effectiveAudioSeconds =
				kind === "audio"
					? estimateAudioSecondsFromBuffer(bodyBuffer, contentType, audioSeconds)
					: 0;
			const estimatedPromptTokens = kind === "audio" ? 0 : Math.max(1, Math.ceil(bodyBuffer.byteLength / 4));
			const estimatedCostMicroUsd = estimateCostMicroUsd({
				provider: rfRoute.target.provider,
				modelId: rfRoute.target.model,
				promptTokens: estimatedPromptTokens,
				completionTokens: 0,
				audioSeconds: effectiveAudioSeconds,
				nowMs: this.nowFn(),
			});
			const quotaCheck = this.costGuard.checkPreRequest({
				license: authResult.license,
				deviceId: authResult.deviceId,
				requestedMaxTokens,
				estimatedPromptTokens,
				estimatedCostMicroUsd,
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
			const budgetReservation: BudgetReservation = quotaCheck.reservation;

			// Rewrite outbound JSON body when clamping max_tokens or stripping Cloptima `vertex_ai/` prefix
			let rewrittenBodyObj: Record<string, unknown> | null = null;
			if (parsedJsonObject) {
				let nextBodyObj: Record<string, unknown> | null = null;
				if (
					kind === "audio" &&
					parsedJsonObject.model === undefined &&
					rfRoute.target.model.length > 0
				) {
					nextBodyObj = {
						...parsedJsonObject,
						model: rfRoute.target.model,
					};
				}
				if (
					kind !== "audio" &&
					kind !== "embeddings" &&
					kind !== "gemini_native" &&
					kind !== "decisions"
				) {
					const rawMaxTokens = parsedJsonObject.max_tokens;
					if (typeof rawMaxTokens === "number" && rawMaxTokens > quotaCheck.clampedMaxTokens) {
						nextBodyObj = {
							...parsedJsonObject,
							max_tokens: quotaCheck.clampedMaxTokens,
						};
					}
				}
				if (
					rfRoute.target.provider === "cloptima" &&
					typeof parsedJsonObject.model === "string" &&
					/^vertex_ai\//i.test(parsedJsonObject.model.trim())
				) {
					nextBodyObj = {
						...(nextBodyObj ?? parsedJsonObject),
						model: normalizeCloptimaModelName(parsedJsonObject.model),
					};
				}
				// 03_TRAPS #2 & #26: AgentRouter requires explicit max_tokens=100000 and outbound
				// sanitization of Russian word "ключевое" -> "главное" (avoids false HTTP 500 content-blocked).
				if (rfRoute.target.provider === "agentrouter") {
					const baseObj = nextBodyObj ?? parsedJsonObject;
					let arUpdated = false;
					const arPatch: Record<string, unknown> = { ...baseObj };
					if (arPatch.max_tokens === undefined) {
						arPatch.max_tokens = 100_000;
						arUpdated = true;
					}
					if (Array.isArray(arPatch.messages)) {
						let messagesChanged = false;
						const nextMessages = arPatch.messages.map((msg) => {
							if (!msg || typeof msg !== "object" || Array.isArray(msg)) return msg;
							const rec = Object.fromEntries(Object.entries(msg));
							if (typeof rec.content === "string") {
								const cleaned = sanitizeAgentRouterText(rec.content);
								if (cleaned !== rec.content) {
									messagesChanged = true;
									return { ...rec, content: cleaned };
								}
							} else if (Array.isArray(rec.content)) {
								let partsChanged = false;
								const nextParts = rec.content.map((part) => {
									if (part && typeof part === "object" && !Array.isArray(part)) {
										const partType = Reflect.get(part, "type");
										const partText = Reflect.get(part, "text");
										if (partType === "text" && typeof partText === "string") {
											const cleaned = sanitizeAgentRouterText(partText);
											if (cleaned !== partText) {
												partsChanged = true;
												return { ...Object.fromEntries(Object.entries(part)), text: cleaned };
											}
										}
									}
									return part;
								});
								if (partsChanged) {
									messagesChanged = true;
									return { ...rec, content: nextParts };
								}
							}
							return msg;
						});
						if (messagesChanged) {
							arPatch.messages = nextMessages;
							arUpdated = true;
						}
					}
					if (arUpdated) {
						nextBodyObj = arPatch;
					}
				}
				if (nextBodyObj) {
					rewrittenBodyObj = nextBodyObj;
					outboundBody = JSON.stringify(nextBodyObj);
				}
			}

			// 3. Build ordered key-pool & same-model provider failover plan
			const enforceRfOnly =
				endpoint.forceRfGateway ||
				authResult.license.dataResidency === "rf_only" ||
				(headerResidency ?? "").trim().toLowerCase() === "rf_only";
			const contour = resolveRelayKeyContour(kind, rfRoute.target.model);

			interface UpstreamAttemptTarget {
				readonly provider: AiGatewayUpstreamProvider;
				readonly model: string;
				readonly endpointUrl: string;
				readonly useEgressProxy: boolean;
				readonly key: string;
				readonly authHeaderName: string;
				readonly authHeaderValue: string;
				readonly extraHeaders: Record<string, string>;
			}

			const attemptTargets: UpstreamAttemptTarget[] = [];
			const primaryKeys = collectRelayProviderKeys(rfRoute.target.provider, this.providerKeys);
			const orderedPrimaryKeys = this.keyPool.orderCandidateKeys(
				rfRoute.target.provider,
				primaryKeys,
				{
					sessionId: headerSessionId,
					contour,
					model: rfRoute.target.model,
				},
			);
			if (orderedPrimaryKeys.length > 0) {
				for (const candidateKey of orderedPrimaryKeys) {
					const authHeader = buildProviderAuthHeader(rfRoute.target.provider, kind, candidateKey);
					attemptTargets.push({
						provider: rfRoute.target.provider,
						model: rfRoute.target.model,
						endpointUrl: rfRoute.target.endpointUrl,
						useEgressProxy: rfRoute.target.useEgressProxy,
						key: candidateKey,
						authHeaderName: authHeader.authHeaderName,
						authHeaderValue: authHeader.authHeaderValue,
						extraHeaders: authHeader.extraHeaders,
					});
				}
			} else if (primaryKeys.length === 0) {
				const hasModularFallback =
					!enforceRfOnly &&
					rfRoute.target.provider === "dl_new" &&
					collectRelayProviderKeys("modular", this.providerKeys).length > 0;
				if (!hasModularFallback) {
					// Preserve unauthenticated test/local behavior when a provider has no configured keys
					attemptTargets.push({
						provider: rfRoute.target.provider,
						model: rfRoute.target.model,
						endpointUrl: rfRoute.target.endpointUrl,
						useEgressProxy: rfRoute.target.useEgressProxy,
						key: "",
						authHeaderName: rfRoute.target.authHeaderName,
						authHeaderValue: rfRoute.target.authHeaderValue,
						extraHeaders: rfRoute.target.extraHeaders,
					});
				}
			}

			// Same-model provider failover on non-RF traffic:
			//   - agentrouter -> dl.new -> Modular (alias resolved from manifest/config, never hardcoded)
			//   - dl.new -> Modular
			if (!enforceRfOnly && rfRoute.target.provider === "agentrouter") {
				const resolvedAlias = this.manifestSigner.resolveFailoverModelId(
					rfRoute.target.model,
					rfRoute.target.provider,
				);
				const arFallbackModel =
					resolvedAlias !== rfRoute.target.model &&
					this.getAllowedModels().has(resolvedAlias)
						? resolvedAlias
						: rfRoute.target.model;
				for (const fbProvider of ["dl_new", "modular"] as const) {
					const fbKeys = collectRelayProviderKeys(fbProvider, this.providerKeys);
					const orderedFbKeys = this.keyPool.orderCandidateKeys(fbProvider, fbKeys, {
						sessionId: headerSessionId,
						contour,
						model: arFallbackModel,
					});
					if (orderedFbKeys.length === 0) continue;
					const fbEndpoint = buildProviderEndpointUrl({
						provider: fbProvider,
						kind,
						model: arFallbackModel,
						customBase:
							fbProvider === "dl_new"
								? this.providerBaseUrls.dlNewBaseUrl
								: this.providerBaseUrls.modularBaseUrl,
					});
					const fbCheck = validateUpstreamEndpointUrl(fbEndpoint, {
						requireRfHost: false,
						trustedHosts: this.trustedUpstreamHosts,
						allowInsecureLoopback: this.allowInsecureLoopbackUpstream,
					});
					if (!fbCheck.ok) continue;
					for (const fbKey of orderedFbKeys) {
						const fbAuth = buildProviderAuthHeader(fbProvider, kind, fbKey);
						attemptTargets.push({
							provider: fbProvider,
							model: arFallbackModel,
							endpointUrl: fbEndpoint,
							useEgressProxy: true,
							key: fbKey,
							authHeaderName: fbAuth.authHeaderName,
							authHeaderValue: fbAuth.authHeaderValue,
							extraHeaders: fbAuth.extraHeaders,
						});
					}
				}
			} else if (!enforceRfOnly && rfRoute.target.provider === "dl_new") {
				const modularKeys = collectRelayProviderKeys("modular", this.providerKeys);
				const orderedModularKeys = this.keyPool.orderCandidateKeys("modular", modularKeys, {
					sessionId: headerSessionId,
					contour,
					model: rfRoute.target.model,
				});
				if (orderedModularKeys.length > 0) {
					const modularEndpoint = buildProviderEndpointUrl({
						provider: "modular",
						kind,
						model: rfRoute.target.model,
						customBase: this.providerBaseUrls.modularBaseUrl,
					});
					const modularCheck = validateUpstreamEndpointUrl(modularEndpoint, {
						requireRfHost: false,
						trustedHosts: this.trustedUpstreamHosts,
						allowInsecureLoopback: this.allowInsecureLoopbackUpstream,
					});
					if (modularCheck.ok) {
						for (const modKey of orderedModularKeys) {
							const modAuth = buildProviderAuthHeader("modular", kind, modKey);
							attemptTargets.push({
								provider: "modular",
								model: rfRoute.target.model,
								endpointUrl: modularEndpoint,
								useEgressProxy: true,
								key: modKey,
								authHeaderName: modAuth.authHeaderName,
								authHeaderValue: modAuth.authHeaderValue,
								extraHeaders: modAuth.extraHeaders,
							});
						}
					}
				}
			}

			if (attemptTargets.length === 0) {
				// All Cloptima keys are cached as allowlist-negatives for this model: fail fast with honest 403
				sendGatewayJson(
					res,
					403,
					{
						ok: false,
						error: {
							code: "MODEL_NOT_ALLOWED",
							message: `No configured ${rfRoute.target.provider} key permits model "${rfRoute.target.model}".`,
							serverNowIso: authResult.serverNowIso,
						},
					},
					authResult.serverNowIso,
				);
				return;
			}

			// 4. Upstream call with per-attempt failover, overall deadline, and immediate abort on client disconnect
			const effectiveTimeoutMs = kind === "audio" ? this.audioUpstreamTimeoutMs : this.upstreamTimeoutMs;
			const startedAtMs = this.nowFn();
			const deadlineMs = startedAtMs + effectiveTimeoutMs;
			let activeAbortController: AbortController | null = null;
			let clientDisconnected = false;
			const onClientClose = (): void => {
				if (!res.writableEnded) {
					clientDisconnected = true;
					activeAbortController?.abort(new Error("CLIENT_DISCONNECTED"));
				}
			};
			req.on("aborted", onClientClose);
			res.on("close", onClientClose);

			let lastErrorResponse: {
				readonly status: number;
				readonly contentType: string;
				readonly retryAfter: string | null;
				readonly body: Buffer;
				readonly provider: AiGatewayUpstreamProvider;
			} | null = null;
			let lastThrownError: unknown = null;
			let lastAttemptProvider: AiGatewayUpstreamProvider = rfRoute.target.provider;

			try {
				for (let attemptIdx = 0; attemptIdx < attemptTargets.length; attemptIdx += 1) {
					const attempt = attemptTargets[attemptIdx];
					if (!attempt) continue;
					lastAttemptProvider = attempt.provider;
					if (clientDisconnected || res.destroyed) return;

					const remainingMs = deadlineMs - this.nowFn();
					if (attemptIdx > 0 && remainingMs < 500) {
						break;
					}
					const perAttemptTimeoutMs = Math.max(500, remainingMs > 0 ? remainingMs : effectiveTimeoutMs);
					const upstreamAbortController = new AbortController();
					activeAbortController = upstreamAbortController;
					const timeoutHandle = setTimeout(() => {
						upstreamAbortController.abort(new Error("UPSTREAM_TIMEOUT"));
					}, perAttemptTimeoutMs);
					timeoutHandle.unref();

					const upstreamHeaders: Record<string, string> = {
						"content-type": contentType,
						...attempt.extraHeaders,
					};
					if (
						kind === "audio" &&
						!isJsonBody &&
						attempt.model.length > 0 &&
						!/[\r\n]/.test(attempt.model)
					) {
						upstreamHeaders["x-dente-model"] = attempt.model;
					}
					if (attempt.authHeaderValue) {
						upstreamHeaders[attempt.authHeaderName] = attempt.authHeaderValue;
					}

					let attemptBody =
						attempt.provider !== rfRoute.target.provider && parsedJsonObject
							? JSON.stringify({
									...(rewrittenBodyObj ?? parsedJsonObject),
									model: attempt.model,
								})
							: outboundBody;
					if (
						kind === "audio" &&
						!isJsonBody &&
						attempt.model.length > 0 &&
						!NON_OPENAI_MULTIPART_PROVIDERS.has(attempt.provider) &&
						Buffer.isBuffer(outboundBody)
					) {
						attemptBody = ensureMultipartModelField(outboundBody, contentType, attempt.model);
					}
					try {
						const upstreamRes = await this.upstreamFetch(attempt.endpointUrl, {
							method: "POST",
							headers: upstreamHeaders,
							body: attemptBody,
							signal: upstreamAbortController.signal,
							bypassProxy: !attempt.useEgressProxy,
							redirect: "manual",
							timeoutMs: perAttemptTimeoutMs,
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
							const resolvedRedirect = new URL(loc, attempt.endpointUrl).toString();
							const redirectCheck = validateUpstreamEndpointUrl(resolvedRedirect, {
								requireRfHost: enforceRfOnly,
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

						// Upstream 4xx / 5xx: rotate key on retryable statuses, ZERO billing
						if (isErrorStatus) {
							const errBuf = await readBoundedResponseBuffer(
								upstreamRes,
								MAX_ERROR_BODY_BYTES,
								(cancelErr) => {
									this.logger.debug(
										{ err: serializeRelayError(cancelErr), route: pathOnly },
										"Error response reader cancel settled after hitting 64KB cap",
									);
								},
							);
							const status = upstreamRes.status;
							const isCloptimaAllowlistMiss =
								attempt.provider === "cloptima" && (status === 403 || status === 404);
							const isRetryableKeyStatus =
								status === 401 ||
								status === 402 ||
								status === 403 ||
								status === 429 ||
								status >= 500 ||
								isCloptimaAllowlistMiss;

							const errText = errBuf.toString("utf8");
							if (attempt.key && isRetryableKeyStatus) {
								this.keyPool.noteFailure({
									provider: attempt.provider,
									contour,
									model: attempt.model,
									key: attempt.key,
									statusCode: status,
									retryAfterHeader,
									errorMessage: errText.slice(0, 1024),
								});
							}

							lastErrorResponse = {
								status,
								contentType: upstreamCt,
								retryAfter: retryAfterHeader,
								body: errBuf,
								provider: attempt.provider,
							};

							const hasNextAttempt = attemptIdx + 1 < attemptTargets.length;
							if (isRetryableKeyStatus && hasNextAttempt && !clientDisconnected) {
								this.logger.warn(
									{
										licenseId: authResult.license.licenseId,
										orgId: authResult.orgId,
										route: pathOnly,
										provider: attempt.provider,
										nextProvider: attemptTargets[attemptIdx + 1]?.provider,
										modelId: attempt.model,
										contour,
										statusCode: status,
										attempt: attemptIdx + 1,
										totalAttempts: attemptTargets.length,
									},
									"AI Gateway upstream error; failing over to next key/provider",
								);
								continue;
							}

							const sanitized = sanitizeUpstreamErrorBody({
								status,
								contentType: upstreamCt,
								errBuf,
								serverNowIso: authResult.serverNowIso,
							});
							const extraRespHeaders: Record<string, string> = {
								"content-type": sanitized.contentType,
								"content-length": String(sanitized.body.byteLength),
								"x-dente-server-time": authResult.serverNowIso,
								"x-dente-upstream-provider": attempt.provider,
								"cache-control": "no-store",
							};
							if (retryAfterHeader) {
								extraRespHeaders["retry-after"] = retryAfterHeader;
							}
							if (!res.headersSent && !res.destroyed) {
								res.writeHead(status, extraRespHeaders);
								res.end(sanitized.body);
							}
							this.logger.warn(
								{
									licenseId: authResult.license.licenseId,
									orgId: authResult.orgId,
									deviceId: authResult.deviceId,
									route: pathOnly,
									provider: attempt.provider,
									modelId: attempt.model,
									contour,
									statusCode: status,
									billed: false,
									latencyMs: this.nowFn() - startedAtMs,
								},
								"AI Gateway upstream returned error status (0 billing)",
							);
							return;
						}

						// Winning 2xx response: clear key cooldowns on this contour/model
						if (attempt.key) {
							this.keyPool.noteSuccess(attempt.provider, contour, attempt.model, attempt.key);
						}

						const isSseStream = upstreamCt.toLowerCase().includes("text/event-stream");

						// Streaming SSE path with strict drain backpressure & line-buffered usage extraction
						if (isSseStream && upstreamRes.body) {
							res.writeHead(upstreamRes.status, {
								"content-type": "text/event-stream; charset=utf-8",
								"cache-control": "no-cache, no-transform",
								connection: "keep-alive",
								"x-dente-server-time": authResult.serverNowIso,
								"x-dente-upstream-provider": attempt.provider,
							});
							res.flushHeaders();

							const reader = upstreamRes.body.getReader();
							const decoder = new TextDecoder();
							let lineBuffer = "";
							let finalUsage: ExtractedUsageMetrics | null = null;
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

							if (streamedBytes > 0) {
								const usage: ExtractedUsageMetrics = finalUsage ?? {
									promptTokens: estimatedPromptTokens,
									completionTokens: Math.max(1, Math.ceil(streamedBytes / 8)),
								};
								const billing = this.costGuard.recordUsage({
									licenseId: authResult.license.licenseId,
									orgId: authResult.orgId,
									deviceId: authResult.deviceId,
									modelId: attempt.model,
									provider: attempt.provider,
									promptTokens: usage.promptTokens,
									cachedPromptTokens: usage.cachedPromptTokens,
									completionTokens: usage.completionTokens,
									reasoningTokens: usage.reasoningTokens,
									audioSeconds: effectiveAudioSeconds,
									reservation: budgetReservation,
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

						// Successful non-streaming response: buffer JSON up to 512 KB (including chunked responses without Content-Length)
						const contentLenHeader = upstreamRes.headers.get("content-length");
						const declaredRespBytes = contentLenHeader ? Number.parseInt(contentLenHeader, 10) : Number.NaN;
						const isJsonResponse = upstreamCt.toLowerCase().includes("application/json");
						const knownTooLargeForUsageBuffer =
							Number.isFinite(declaredRespBytes) && declaredRespBytes > MAX_JSON_USAGE_BUFFER_BYTES;

						if (isJsonResponse && !knownTooLargeForUsageBuffer && upstreamRes.body) {
							const reader = upstreamRes.body.getReader();
							const bufferedChunks: Uint8Array[] = [];
							let bufferedBytes = 0;
							let overflowed = false;
							let streamedBytes = 0;

							try {
								while (true) {
									const { done, value } = await reader.read();
									if (done) break;
									if (!value || value.byteLength === 0) continue;

									if (!overflowed && bufferedBytes + value.byteLength <= MAX_JSON_USAGE_BUFFER_BYTES) {
										bufferedChunks.push(value);
										bufferedBytes += value.byteLength;
										continue;
									}

									if (!overflowed) {
										overflowed = true;
										if (!res.headersSent && !res.destroyed) {
											const passHeaders: Record<string, string> = {
												"content-type": upstreamCt,
												"x-dente-server-time": authResult.serverNowIso,
												"x-dente-upstream-provider": attempt.provider,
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
										for (const chunk of bufferedChunks) {
											streamedBytes += chunk.byteLength;
											if (!res.write(chunk)) {
												await once(res, "drain", { signal: upstreamAbortController.signal });
											}
										}
										bufferedChunks.length = 0;
									}

									streamedBytes += value.byteLength;
									if (!res.write(value)) {
										await once(res, "drain", { signal: upstreamAbortController.signal });
									}
								}
							} finally {
								reader.releaseLock();
							}

							if (overflowed) {
								if (!res.writableEnded && !res.destroyed) {
									res.end();
								}
								const billing = this.costGuard.recordUsage({
									licenseId: authResult.license.licenseId,
									orgId: authResult.orgId,
									deviceId: authResult.deviceId,
									modelId: attempt.model,
									provider: attempt.provider,
									promptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
									completionTokens:
										kind === "audio" || kind === "decisions"
											? 0
											: Math.max(1, Math.ceil(streamedBytes / 4)),
									audioSeconds: effectiveAudioSeconds,
									reservation: budgetReservation,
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
									"AI Gateway oversized JSON response streamed",
								);
								return;
							}

							const respBuf = Buffer.concat(bufferedChunks, bufferedBytes);
							let parsedUsage: ExtractedUsageMetrics | null = null;
							try {
								const parsedResp: unknown = JSON.parse(respBuf.toString("utf8"));
								parsedUsage = extractUsageFromJsonObject(parsedResp);
							} catch (parseErr: unknown) {
								this.logger.debug(
									{ err: serializeRelayError(parseErr), route: pathOnly },
									"Upstream JSON usage metadata not parseable",
								);
							}

							const usage: ExtractedUsageMetrics = parsedUsage ?? {
								promptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
								completionTokens:
									kind === "audio" || kind === "decisions"
										? 0
										: Math.max(1, Math.ceil(respBuf.byteLength / 4)),
							};
							const billing = this.costGuard.recordUsage({
								licenseId: authResult.license.licenseId,
								orgId: authResult.orgId,
								deviceId: authResult.deviceId,
								modelId: attempt.model,
								provider: attempt.provider,
								promptTokens: usage.promptTokens,
								cachedPromptTokens: usage.cachedPromptTokens,
								completionTokens: usage.completionTokens,
								reasoningTokens: usage.reasoningTokens,
								audioSeconds: effectiveAudioSeconds,
								reservation: budgetReservation,
							});

							if (!res.headersSent && !res.destroyed) {
								res.writeHead(upstreamRes.status, {
									"content-type": upstreamCt,
									"content-length": String(respBuf.byteLength),
									"x-dente-server-time": authResult.serverNowIso,
									"x-dente-upstream-provider": attempt.provider,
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
							return;
						}

						if (upstreamRes.body) {
							if (!res.headersSent && !res.destroyed) {
								const passHeaders: Record<string, string> = {
									"content-type": upstreamCt,
									"x-dente-server-time": authResult.serverNowIso,
									"x-dente-upstream-provider": attempt.provider,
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
								modelId: attempt.model,
								provider: attempt.provider,
								promptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
								completionTokens:
									kind === "audio" || kind === "decisions"
										? 0
										: Math.max(1, Math.ceil(streamedBytes / 4)),
								audioSeconds: effectiveAudioSeconds,
								reservation: budgetReservation,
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

						const respBuf = Buffer.alloc(0);
						const billing = this.costGuard.recordUsage({
							licenseId: authResult.license.licenseId,
							orgId: authResult.orgId,
							deviceId: authResult.deviceId,
							modelId: attempt.model,
							provider: attempt.provider,
							promptTokens: kind === "audio" ? 0 : estimatedPromptTokens,
							completionTokens: 0,
							audioSeconds: effectiveAudioSeconds,
							reservation: budgetReservation,
						});

						if (!res.headersSent && !res.destroyed) {
							res.writeHead(upstreamRes.status, {
								"content-type": upstreamCt,
								"content-length": String(respBuf.byteLength),
								"x-dente-server-time": authResult.serverNowIso,
								"x-dente-upstream-provider": attempt.provider,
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
						return;
					} catch (err: unknown) {
						if (clientDisconnected) {
							this.logger.info(
								{
									licenseId: authResult.license.licenseId,
									orgId: authResult.orgId,
									deviceId: authResult.deviceId,
									route: pathOnly,
									provider: attempt.provider,
									modelId: attempt.model,
									abortedByClient: true,
									billed: false,
								},
								"AI Gateway upstream aborted after client disconnect",
							);
							return;
						}
						lastThrownError = err;
						if (attempt.key) {
							this.keyPool.noteFailure({
								provider: attempt.provider,
								contour,
								model: attempt.model,
								key: attempt.key,
								networkError: true,
							});
						}
						const hasNextAttempt = attemptIdx + 1 < attemptTargets.length;
						if (!res.headersSent && hasNextAttempt && this.nowFn() < deadlineMs - 500) {
							this.logger.warn(
								{
									licenseId: authResult.license.licenseId,
									orgId: authResult.orgId,
									route: pathOnly,
									provider: attempt.provider,
									nextProvider: attemptTargets[attemptIdx + 1]?.provider,
									modelId: attempt.model,
									contour,
									err: serializeRelayError(err),
								},
								"AI Gateway upstream network error; failing over to next key/provider",
							);
							continue;
						}
						break;
					} finally {
						clearTimeout(timeoutHandle);
					}
				}

				if (lastErrorResponse && !res.headersSent && !res.destroyed) {
					const sanitizedLast = sanitizeUpstreamErrorBody({
						status: lastErrorResponse.status,
						contentType: lastErrorResponse.contentType,
						errBuf: lastErrorResponse.body,
						serverNowIso: authResult.serverNowIso,
					});
					const extraRespHeaders: Record<string, string> = {
						"content-type": sanitizedLast.contentType,
						"content-length": String(sanitizedLast.body.byteLength),
						"x-dente-server-time": authResult.serverNowIso,
						"x-dente-upstream-provider": lastErrorResponse.provider,
						"cache-control": "no-store",
					};
					if (lastErrorResponse.retryAfter) {
						extraRespHeaders["retry-after"] = lastErrorResponse.retryAfter;
					}
					res.writeHead(lastErrorResponse.status, extraRespHeaders);
					res.end(sanitizedLast.body);
					return;
				}

				this.logger.warn(
					{
						licenseId: authResult.license.licenseId,
						orgId: authResult.orgId,
						deviceId: authResult.deviceId,
						route: pathOnly,
						provider: lastAttemptProvider,
						modelId: rfRoute.target.model,
						err: serializeRelayError(lastThrownError ?? new Error("All upstream attempts failed")),
						detail: maskKeysInText(
							lastThrownError instanceof Error ? lastThrownError.message : String(lastThrownError ?? ""),
						),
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
				this.costGuard.releaseReservation(budgetReservation);
				req.off("aborted", onClientClose);
				res.off("close", onClientClose);
			}
		} finally {
			if (kind === "audio") {
				this.activeAudioUploads = Math.max(0, this.activeAudioUploads - 1);
			}
		}
		} finally {
			this.authGuard.releaseInFlightNonce(reservedInFlightNonceKey);
		}
	}
}
