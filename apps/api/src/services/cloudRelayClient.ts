import {
	createHash,
	createPrivateKey,
	createPublicKey,
	randomBytes,
	randomInt,
	sign,
	verify,
	type KeyObject,
} from "node:crypto";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { WebSocket } from "ws";
import { z } from "zod";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { namedDevelopmentModeActive } from "../security/bypass.js";

const fallbackLogger = createApiLogger("cloudRelayClient");

export const RELAY_CHUNK_SIZE_BYTES = 64 * 1024;
const WS_HIGH_WATER_BYTES = 256 * 1024;
const DCR1_MAGIC = Buffer.from("DCR1", "ascii");
const DCR1_VERSION = 1;
const FIXED_PREFIX_BYTES = 18;
const SIGNING_PREFIX_BYTES = 16;
const ED25519_SIGNATURE_BYTES = 64;
const FRAME_FLAG_ED25519_SIGNED = 0x01;

const FrameType = {
	REQ_HEAD: 1,
	REQ_CHUNK: 2,
	REQ_END: 3,
	RES_HEAD: 4,
	RES_CHUNK: 5,
	RES_END: 6,
	STREAM_ABORT: 7,
} as const;

type FrameTypeCode = (typeof FrameType)[keyof typeof FrameType];

/**
 * cloudRelayClient.ts — Stateless Edge NAT Traversal agent for local clinic Fastify API.
 * Uses 64 KiB binary chunked DCR1 streams with native Ed25519 signatures (zero Base64 in RAM)
 * while maintaining backward compatibility for legacy JSON HTTP_REQUEST/HTTP_RESPONSE frames.
 */
export interface CloudRelayConfig {
	readonly enabled: boolean;
	readonly relayUrl: string;
	readonly authToken: string;
	readonly clinicId: string;
	readonly localBaseUrl?: string | undefined;
	readonly reconnectInitialMs?: number | undefined;
	readonly reconnectMaxMs?: number | undefined;
	readonly pingIntervalMs?: number | undefined;
	readonly requestTimeoutMs?: number | undefined;
	readonly chunkSizeBytes?: number | undefined;
	readonly ed25519PrivateKeyPem?: string | undefined;
	readonly ed25519KeyId?: string | undefined;
	readonly relayPublicKeyPem?: string | undefined;
	readonly requireSignedBinaryFrames?: boolean | undefined;
}

export interface TunnelRequestPayload {
	readonly type: "HTTP_REQUEST";
	readonly id: string;
	readonly clinicId: string;
	readonly method: string;
	readonly url: string;
	readonly headers: Record<string, string>;
	readonly body?: string | null | undefined;
	readonly isBase64?: boolean | undefined;
}

export interface TunnelResponsePayload {
	readonly type: "HTTP_RESPONSE";
	readonly id: string;
	readonly statusCode: number;
	readonly headers?: Record<string, string> | undefined;
	readonly body?: string | null | undefined;
	readonly isBase64?: boolean | undefined;
}

export type RelayOutboundMessage =
	| {
			readonly type: "EDGE_HELLO";
			readonly clinicId: string;
			readonly appVersion: string;
			readonly protocolVersion?: number | undefined;
			readonly capabilities?: readonly string[] | undefined;
			readonly authProof?:
				| {
						readonly clinicId: string;
						readonly keyId: string;
						readonly timestampMs: number;
						readonly nonce: string;
						readonly signatureBase64Url: string;
				  }
				| undefined;
	  }
	| { readonly type: "PONG"; readonly timestamp: number }
	| { readonly type: "PING"; readonly timestamp: number }
	| TunnelResponsePayload;

type TunnelHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface InboundBinaryStream {
	readonly streamId: string;
	readonly bodyStream: PassThrough;
	readonly controller: AbortController;
	expectedSeq: number;
	completed: boolean;
}

const dcr1HeadSchema = z
	.object({
		id: z.string().min(1).max(128),
		clinicId: z.string().min(1).max(128),
		method: z.string().min(1).max(16),
		url: z.string().min(1).max(4096),
		headers: z.record(z.string()),
		hasBody: z.boolean(),
		ts: z.number().finite().optional(),
		nonce: z.string().min(8).max(128).optional(),
	})
	.strict();

const dcr1EndSchema = z
	.object({
		totalBytes: z.number().int().min(0),
		sha256: z.string().length(64),
	})
	.strict();

function toTunnelHttpMethod(method: string): TunnelHttpMethod | null {
	const upper = method.toUpperCase();
	if (
		upper === "GET" ||
		upper === "POST" ||
		upper === "PUT" ||
		upper === "PATCH" ||
		upper === "DELETE"
	) {
		return upper;
	}
	return null;
}

function isTunnelRequestPayload(msg: object): msg is TunnelRequestPayload {
	return (
		"type" in msg &&
		msg.type === "HTTP_REQUEST" &&
		"id" in msg &&
		typeof msg.id === "string" &&
		"clinicId" in msg &&
		typeof msg.clinicId === "string" &&
		"method" in msg &&
		typeof msg.method === "string" &&
		"url" in msg &&
		typeof msg.url === "string" &&
		"headers" in msg &&
		typeof msg.headers === "object" &&
		msg.headers !== null
	);
}

/** Allowed tunnel route prefixes (protects clinic LAN from SSRF & path traversal). */
export const ALLOWED_TUNNEL_ROUTES: readonly { readonly path: string; readonly exact?: boolean }[] = [
	{ path: "/health", exact: true },
	{ path: "/api/health", exact: true },
	{ path: "/api/clinical/dental-lab/presets", exact: true },
	{ path: "/api/portal/lab-order", exact: false },
	{ path: "/api/lab/portal", exact: false },
	{ path: "/api/portal/scans", exact: false },
	{ path: "/api/portal/direct-storage", exact: false },
	{ path: "/api/portal/appointments", exact: false },
	{ path: "/api/portal/documents", exact: false },
	{ path: "/api/portal/payments", exact: false },
	{ path: "/api/portal/profile", exact: false },
	{ path: "/api/portal/family", exact: false },
	{ path: "/api/portal/tax-certificates", exact: false },
	{ path: "/api/public/booking", exact: false },
	{ path: "/api/public-booking", exact: false },
	{ path: "/api/whatsapp/webhook", exact: false },
	{ path: "/api/telegram/webhook", exact: false },
	{ path: "/api/sbp/webhook", exact: false },
	{ path: "/api/integrations/prodoctorov", exact: false },
	{ path: "/api/v1/webhooks", exact: false },
];

export const ALLOWED_TUNNEL_ROUTE_PREFIXES = ALLOWED_TUNNEL_ROUTES.map((r) => r.path);

export function isRouteAllowedForTunnel(urlPath: string): boolean {
	if (!urlPath || typeof urlPath !== "string") return false;
	const rawPath = urlPath.split("?")[0] ?? "/";
	let decodedPath: string;
	try {
		decodedPath = decodeURIComponent(rawPath);
	} catch (err: unknown) {
		fallbackLogger.debug({ err: safeLogError(err) }, "Rejected malformed percent-encoded tunnel URL");
		return false;
	}

	const normalized = path.posix.normalize(decodedPath);
	if (normalized.includes("..") || !normalized.startsWith("/")) {
		return false;
	}

	return ALLOWED_TUNNEL_ROUTES.some((allowed) =>
		allowed.exact
			? normalized === allowed.path
			: normalized === allowed.path || normalized.startsWith(`${allowed.path}/`),
	);
}

const BLOCKED_TUNNEL_HEADERS = new Set([
	"host",
	"connection",
	"content-length",
	"transfer-encoding",
	"keep-alive",
	"upgrade",
	"proxy-connection",
	"x-organization-id",
	"x-dente-admin-secret",
	"x-admin-secret",
	"x-dente-superadmin-secret",
	"x-forwarded-for",
	"x-real-ip",
]);

function sanitizeTunnelHeaders(headers: Record<string, unknown>): Record<string, string> {
	const sanitized: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		const lower = k.toLowerCase();
		if (BLOCKED_TUNNEL_HEADERS.has(lower)) continue;
		if (typeof v === "string") {
			sanitized[lower] = v;
		} else if (Array.isArray(v)) {
			sanitized[lower] = v.map(String).join(", ");
		}
	}
	return sanitized;
}

function buildDcr1SigningInput(
	version: number,
	frameType: FrameTypeCode,
	idBytes: Uint8Array,
	seq: number,
	payload: Uint8Array,
): Buffer {
	const out = Buffer.allocUnsafe(SIGNING_PREFIX_BYTES + idBytes.byteLength + payload.byteLength);
	DCR1_MAGIC.copy(out, 0);
	out[4] = version;
	out[5] = frameType;
	out[6] = FRAME_FLAG_ED25519_SIGNED;
	out[7] = idBytes.byteLength;
	out.writeUInt32BE(seq >>> 0, 8);
	out.writeUInt32BE(payload.byteLength >>> 0, 12);
	Buffer.from(idBytes).copy(out, SIGNING_PREFIX_BYTES);
	Buffer.from(payload).copy(out, SIGNING_PREFIX_BYTES + idBytes.byteLength);
	return out;
}

function encodeDcr1Frame(
	frameType: FrameTypeCode,
	streamId: string,
	seq: number,
	payload: Uint8Array,
	privateKey?: KeyObject,
): Buffer {
	const idBytes = Buffer.from(streamId, "utf8");
	let flags = 0;
	let signature: Uint8Array = new Uint8Array(0);
	if (privateKey) {
		flags = FRAME_FLAG_ED25519_SIGNED;
		const signingInput = buildDcr1SigningInput(DCR1_VERSION, frameType, idBytes, seq, payload);
		signature = sign(null, signingInput, privateKey);
	}
	const totalLen = FIXED_PREFIX_BYTES + idBytes.byteLength + signature.byteLength + payload.byteLength;
	const frame = Buffer.allocUnsafe(totalLen);
	DCR1_MAGIC.copy(frame, 0);
	frame[4] = DCR1_VERSION;
	frame[5] = frameType;
	frame[6] = flags;
	frame[7] = idBytes.byteLength;
	frame.writeUInt32BE(seq >>> 0, 8);
	frame.writeUInt32BE(payload.byteLength >>> 0, 12);
	frame.writeUInt16BE(signature.byteLength, 16);

	let offset = FIXED_PREFIX_BYTES;
	idBytes.copy(frame, offset);
	offset += idBytes.byteLength;
	if (signature.byteLength > 0) {
		Buffer.from(signature.buffer, signature.byteOffset, signature.byteLength).copy(frame, offset);
		offset += signature.byteLength;
	}
	if (payload.byteLength > 0) {
		Buffer.from(payload).copy(frame, offset);
	}
	return frame;
}

function isDcr1Buffer(buf: Buffer): boolean {
	return (
		buf.byteLength >= FIXED_PREFIX_BYTES &&
		buf[0] === 0x44 &&
		buf[1] === 0x43 &&
		buf[2] === 0x52 &&
		buf[3] === 0x31
	);
}

function toFrameTypeCode(value: number): FrameTypeCode | null {
	switch (value) {
		case FrameType.REQ_HEAD:
			return FrameType.REQ_HEAD;
		case FrameType.REQ_CHUNK:
			return FrameType.REQ_CHUNK;
		case FrameType.REQ_END:
			return FrameType.REQ_END;
		case FrameType.RES_HEAD:
			return FrameType.RES_HEAD;
		case FrameType.RES_CHUNK:
			return FrameType.RES_CHUNK;
		case FrameType.RES_END:
			return FrameType.RES_END;
		case FrameType.STREAM_ABORT:
			return FrameType.STREAM_ABORT;
		default:
			return null;
	}
}

function decodeDcr1Frame(raw: Buffer):
	| {
			readonly ok: true;
			readonly frameType: FrameTypeCode;
			readonly flags: number;
			readonly streamId: string;
			readonly seq: number;
			readonly signature: Buffer;
			readonly payload: Buffer;
			readonly signedInput: Buffer;
	  }
	| { readonly ok: false; readonly reason: string } {
	if (!isDcr1Buffer(raw)) return { ok: false, reason: "INVALID_MAGIC" };
	const version = raw[4] ?? 0;
	if (version !== DCR1_VERSION) return { ok: false, reason: "UNSUPPORTED_VERSION" };
	const frameType = toFrameTypeCode(raw[5] ?? 0);
	if (frameType === null) return { ok: false, reason: "INVALID_FRAME_TYPE" };
	const flags = raw[6] ?? 0;
	const idLen = raw[7] ?? 0;
	if (idLen === 0 || idLen > 128) return { ok: false, reason: "INVALID_STREAM_ID" };
	const seq = raw.readUInt32BE(8);
	const payloadLen = raw.readUInt32BE(12);
	const sigLen = raw.readUInt16BE(16);
	if (payloadLen > 256 * 1024 || (sigLen !== 0 && sigLen !== ED25519_SIGNATURE_BYTES)) {
		return { ok: false, reason: "INVALID_FRAME_SIZE" };
	}
	if (raw.byteLength !== FIXED_PREFIX_BYTES + idLen + sigLen + payloadLen) {
		return { ok: false, reason: "FRAME_LENGTH_MISMATCH" };
	}
	const idStart = FIXED_PREFIX_BYTES;
	const sigStart = idStart + idLen;
	const payloadStart = sigStart + sigLen;
	const idBytes = raw.subarray(idStart, sigStart);
	const signature = raw.subarray(sigStart, payloadStart);
	const payload = raw.subarray(payloadStart, payloadStart + payloadLen);
	return {
		ok: true,
		frameType,
		flags,
		streamId: idBytes.toString("utf8"),
		seq,
		signature,
		payload,
		signedInput: buildDcr1SigningInput(version, frameType, idBytes, seq, payload),
	};
}

let currentClockSkewOffsetMs = 0;

export function setNetworkClockSkewMs(skewMs: number): void {
	currentClockSkewOffsetMs = skewMs;
}

export function getNetworkClockSkewMs(): number {
	return currentClockSkewOffsetMs;
}

export function getCalibratedNow(): Date {
	return new Date(Date.now() + currentClockSkewOffsetMs);
}

export function loadCloudRelayConfigFromEnv(): CloudRelayConfig {
	const relayUrl = process.env.CLOUD_RELAY_URL || "";
	const rawToken =
		process.env.CLOUD_RELAY_TOKEN ||
		process.env.EDGE_AUTH_TOKEN ||
		(namedDevelopmentModeActive() ? "dev-edge-relay-secret-token" : "");
	const authToken = rawToken.trim();
	const clinicId = process.env.CLOUD_RELAY_CLINIC_ID || process.env.CLINIC_ID || "default-clinic";
	const enabled =
		Boolean(authToken) &&
		(process.env.CLOUD_RELAY_ENABLED === "true" ||
			(Boolean(relayUrl) && process.env.CLOUD_RELAY_ENABLED !== "false"));

	const port = process.env.API_PORT || process.env.PORT || "4100";
	const localBaseUrl = process.env.CLOUD_RELAY_LOCAL_API_URL || `http://127.0.0.1:${port}`;

	return {
		enabled,
		relayUrl,
		authToken,
		clinicId,
		localBaseUrl,
		reconnectInitialMs: 1000,
		reconnectMaxMs: 30000,
		pingIntervalMs: 20000,
		requestTimeoutMs: 60_000,
		chunkSizeBytes: RELAY_CHUNK_SIZE_BYTES,
		ed25519PrivateKeyPem: process.env.CLOUD_RELAY_PRIVATE_KEY_PEM || undefined,
		ed25519KeyId: process.env.CLOUD_RELAY_KEY_ID || undefined,
		relayPublicKeyPem: process.env.CLOUD_RELAY_PUBLIC_KEY_PEM || undefined,
		requireSignedBinaryFrames: process.env.CLOUD_RELAY_REQUIRE_ED25519 === "true",
	};
}

export class CloudRelayClient {
	private ws: WebSocket | null = null;
	private isRunning = false;
	private reconnectAttempts = 0;
	private missedPongs = 0;
	private reconnectTimer: NodeJS.Timeout | null = null;
	private pingTimer: NodeJS.Timeout | null = null;
	private lastConnectedAt: number | null = null;
	private lastError: string | null = null;
	private readonly config: CloudRelayConfig;
	private readonly app?: FastifyInstance | undefined;
	private readonly privateKey: KeyObject | undefined;
	private readonly relayPublicKey: KeyObject | undefined;
	private readonly inboundStreams = new BoundedTtlMap<string, InboundBinaryStream>({
		maxEntries: 512,
		ttlMs: 120_000,
		onEvict: (_id, stream, reason) => {
			if (!stream.completed && reason !== "clear") {
				stream.completed = true;
				const err = new Error(`Inbound relay stream evicted (${reason})`);
				stream.controller.abort(err);
				stream.bodyStream.destroy(err);
			}
		},
	});

	constructor(config: CloudRelayConfig, app?: FastifyInstance | undefined) {
		this.config = config;
		this.app = app;
		this.privateKey = config.ed25519PrivateKeyPem
			? createPrivateKey({ key: config.ed25519PrivateKeyPem, format: "pem" })
			: undefined;
		this.relayPublicKey = config.relayPublicKeyPem
			? createPublicKey({ key: config.relayPublicKeyPem, format: "pem" })
			: undefined;
	}

	private log(): {
		debug: (obj: unknown, msg: string) => void;
		warn: (obj: unknown, msg: string) => void;
	} {
		return this.app?.log ?? fallbackLogger;
	}

	public getStatus() {
		return {
			enabled: this.config.enabled,
			relayUrl: this.config.relayUrl,
			clinicId: this.config.clinicId,
			isConnected: Boolean(this.ws && this.ws.readyState === WebSocket.OPEN),
			reconnectAttempts: this.reconnectAttempts,
			lastConnectedAt: this.lastConnectedAt ? new Date(this.lastConnectedAt).toISOString() : null,
			lastError: this.lastError,
		};
	}

	public start(): void {
		if (!this.config.enabled || !this.config.relayUrl || !this.config.authToken) {
			return;
		}
		this.isRunning = true;
		this.connect();
	}

	public stop(): void {
		this.isRunning = false;
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
		for (const [, stream] of this.inboundStreams.entries()) {
			if (!stream.completed) {
				stream.completed = true;
				stream.controller.abort(new Error("CloudRelayClient stopped"));
				stream.bodyStream.destroy();
			}
		}
		this.inboundStreams.clear();
		if (this.ws) {
			try {
				this.ws.close(1000, "Клиент клиники остановлен");
			} catch (err: unknown) {
				this.log().debug({ err: safeLogError(err) }, "Error closing WebSocket on stop");
			}
			this.ws = null;
		}
	}

	private buildAuthProof():
		| {
				readonly clinicId: string;
				readonly keyId: string;
				readonly timestampMs: number;
				readonly nonce: string;
				readonly signatureBase64Url: string;
		  }
		| undefined {
		if (!this.privateKey) return undefined;
		const keyId = this.config.ed25519KeyId ?? "default";
		const timestampMs = Date.now();
		const nonce = randomBytes(16).toString("hex");
		const message = Buffer.from(
			`DCR1:EDGE_HELLO:${this.config.clinicId}:${keyId}:${timestampMs}:${nonce}`,
			"utf8",
		);
		const signatureBase64Url = sign(null, message, this.privateKey).toString("base64url");
		return {
			clinicId: this.config.clinicId,
			keyId,
			timestampMs,
			nonce,
			signatureBase64Url,
		};
	}

	private connect(): void {
		if (!this.isRunning || !this.config.authToken) return;

		try {
			const upgradeProof = this.buildAuthProof();
			const headers: Record<string, string> = {
				authorization: `Bearer ${this.config.authToken}`,
				"x-dente-clinic-id": this.config.clinicId,
			};
			if (upgradeProof) {
				headers["x-dente-ed25519-key-id"] = upgradeProof.keyId;
				headers["x-dente-ed25519-timestamp"] = String(upgradeProof.timestampMs);
				headers["x-dente-ed25519-nonce"] = upgradeProof.nonce;
				headers["x-dente-ed25519-signature"] = upgradeProof.signatureBase64Url;
			}

			this.ws = new WebSocket(this.config.relayUrl, { headers });

			this.ws.on("open", () => {
				this.reconnectAttempts = 0;
				this.missedPongs = 0;
				this.lastConnectedAt = Date.now();
				this.lastError = null;
				const helloProof = this.buildAuthProof();

				this.sendMessage({
					type: "EDGE_HELLO",
					clinicId: this.config.clinicId,
					appVersion: "0.2.0",
					protocolVersion: 2,
					capabilities: ["dcr1-binary-64k", "ed25519"],
					...(helloProof ? { authProof: helloProof } : {}),
				});

				this.startHeartbeat();
			});

			this.ws.on("message", (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
				const buf = Buffer.isBuffer(raw)
					? raw
					: Array.isArray(raw)
						? Buffer.concat(raw)
						: Buffer.from(raw);
				if (isBinary || isDcr1Buffer(buf)) {
					this.handleBinaryFrame(buf).catch((err: unknown) => {
						this.lastError = err instanceof Error ? err.message : String(err);
						this.log().warn({ err: safeLogError(err) }, "Error processing binary DCR1 frame");
					});
					return;
				}
				this.handleMessage(buf.toString("utf8")).catch((err: unknown) => {
					this.lastError = err instanceof Error ? err.message : String(err);
				});
			});

			this.ws.on("close", () => {
				this.stopHeartbeat();
				this.scheduleReconnect();
			});

			this.ws.on("error", (err: Error) => {
				this.lastError = err.message;
				if (this.ws) {
					try {
						this.ws.close();
					} catch (closeErr: unknown) {
						this.log().debug({ err: safeLogError(closeErr) }, "Error closing WebSocket after error");
					}
				}
			});
		} catch (err: unknown) {
			this.lastError = err instanceof Error ? err.message : String(err);
			this.scheduleReconnect();
		}
	}

	private startHeartbeat(): void {
		this.stopHeartbeat();
		this.missedPongs = 0;
		const pingTimer = setInterval(() => {
			if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

			if (this.missedPongs >= 2) {
				this.lastError = "HEARTBEAT_TIMEOUT: 2 consecutive missed PONGs from cloud relay";
				try {
					this.ws.terminate();
				} catch (termErr: unknown) {
					this.log().warn({ err: safeLogError(termErr) }, "Error terminating unresponsive WebSocket");
				}
				return;
			}

			this.missedPongs++;
			this.sendMessage({ type: "PING", timestamp: Date.now() });
		}, this.config.pingIntervalMs ?? 20000);
		pingTimer.unref();
		this.pingTimer = pingTimer;
	}

	private stopHeartbeat(): void {
		if (this.pingTimer) {
			clearInterval(this.pingTimer);
			this.pingTimer = null;
		}
	}

	private scheduleReconnect(): void {
		if (!this.isRunning) return;
		if (this.reconnectTimer) return;

		const initialMs = this.config.reconnectInitialMs ?? 1000;
		const maxMs = this.config.reconnectMaxMs ?? 30000;
		const delay = Math.min(initialMs * Math.pow(1.5, this.reconnectAttempts), maxMs) + randomInt(0, 500);

		this.reconnectAttempts++;

		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			this.connect();
		}, delay);
		this.reconnectTimer.unref();
	}

	private sendMessage(msg: RelayOutboundMessage): void {
		if (this.ws && this.ws.readyState === WebSocket.OPEN) {
			this.ws.send(JSON.stringify(msg));
		}
	}

	private async sendBinaryFrameWithBackpressure(frame: Buffer, signal?: AbortSignal): Promise<void> {
		if (signal?.aborted) {
			throw new Error("Binary tunnel send aborted");
		}
		const ws = this.ws;
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			throw new Error("Cloud relay WebSocket is not open");
		}
		await new Promise<void>((resolve, reject) => {
			let settled = false;
			const onAbort = (): void => {
				if (settled) return;
				settled = true;
				reject(new Error("Cloud relay binary send aborted"));
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			ws.send(frame, { binary: true }, (err) => {
				signal?.removeEventListener("abort", onAbort);
				if (settled) return;
				settled = true;
				if (err) {
					reject(err);
					return;
				}
				resolve();
			});
		});
		if (ws.bufferedAmount > WS_HIGH_WATER_BYTES) {
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, 2);
				timer.unref();
			});
		}
	}

	private async sendBinaryErrorResponse(streamId: string, statusCode: number, error: string, message: string): Promise<void> {
		const payloadBytes = Buffer.from(JSON.stringify({ error, message }), "utf8");
		const headFrame = encodeDcr1Frame(
			FrameType.RES_HEAD,
			streamId,
			0,
			Buffer.from(
				JSON.stringify({
					id: streamId,
					statusCode,
					headers: { "content-type": "application/json" },
					hasBody: true,
					ts: Date.now(),
				}),
				"utf8",
			),
			this.privateKey,
		);
		const chunkFrame = encodeDcr1Frame(FrameType.RES_CHUNK, streamId, 1, payloadBytes, this.privateKey);
		const sha256 = createHash("sha256").update(payloadBytes).digest("hex");
		const endFrame = encodeDcr1Frame(
			FrameType.RES_END,
			streamId,
			2,
			Buffer.from(JSON.stringify({ totalBytes: payloadBytes.byteLength, sha256 }), "utf8"),
			this.privateKey,
		);
		await this.sendBinaryFrameWithBackpressure(headFrame);
		await this.sendBinaryFrameWithBackpressure(chunkFrame);
		await this.sendBinaryFrameWithBackpressure(endFrame);
	}

	private async handleBinaryFrame(rawBuf: Buffer): Promise<void> {
		const decoded = decodeDcr1Frame(rawBuf);
		if (!decoded.ok) {
			this.log().warn({ reason: decoded.reason }, "Dropped malformed DCR1 frame");
			return;
		}

		const isSigned = (decoded.flags & FRAME_FLAG_ED25519_SIGNED) !== 0;
		const requireSig = Boolean(this.config.requireSignedBinaryFrames || this.relayPublicKey);
		if (requireSig && (!isSigned || !this.relayPublicKey)) {
			this.lastError = "SECURITY_ERROR: Missing Ed25519 signature or verification key";
			await this.sendBinaryErrorResponse(
				decoded.streamId,
				401,
				"InvalidFrameSignature",
				"Подпись Ed25519 кадра отсутствует или не задан публичный ключ релея.",
			);
			return;
		}
		if (isSigned && this.relayPublicKey) {
			const valid = verify(null, decoded.signedInput, this.relayPublicKey, decoded.signature);
			if (!valid) {
				this.lastError = "SECURITY_ERROR: Invalid Ed25519 frame signature";
				const existing = this.inboundStreams.get(decoded.streamId);
				if (existing && !existing.completed) {
					existing.completed = true;
					existing.controller.abort(new Error("Invalid Ed25519 frame signature"));
					existing.bodyStream.destroy();
					this.inboundStreams.delete(decoded.streamId);
				}
				await this.sendBinaryErrorResponse(
					decoded.streamId,
					401,
					"InvalidFrameSignature",
					"Нарушена подпись Ed25519 входящего кадра облачного релея.",
				);
				return;
			}
		}

		if (decoded.frameType === FrameType.REQ_HEAD) {
			let headJson: unknown;
			try {
				headJson = JSON.parse(decoded.payload.toString("utf8"));
			} catch (err: unknown) {
				this.log().warn({ err: safeLogError(err) }, "Malformed JSON in DCR1 REQ_HEAD");
				return;
			}
			const parsedHead = dcr1HeadSchema.safeParse(headJson);
			if (!parsedHead.success) {
				await this.sendBinaryErrorResponse(decoded.streamId, 400, "InvalidRequestHead", "Некорректный заголовок туннельного запроса.");
				return;
			}
			const head = parsedHead.data;
			if (head.clinicId !== this.config.clinicId) {
				await this.sendBinaryErrorResponse(
					decoded.streamId,
					403,
					"ForbiddenTunnelClinic",
					"Идентификатор клиники в запросе туннеля не совпадает с текущей клиникой.",
				);
				return;
			}
			if (!isRouteAllowedForTunnel(head.url)) {
				await this.sendBinaryErrorResponse(
					decoded.streamId,
					403,
					"ForbiddenTunnelRoute",
					"Доступ через туннель разрешен только к порталу зуботехнической лаборатории.",
				);
				return;
			}

			const bodyStream = new PassThrough({ highWaterMark: 4 * RELAY_CHUNK_SIZE_BYTES });
			bodyStream.on("error", (streamErr: Error) => {
				this.log().warn({ streamId: decoded.streamId, err: safeLogError(streamErr) }, "Inbound relay PassThrough stream error");
			});
			const controller = new AbortController();
			const entry: InboundBinaryStream = {
				streamId: decoded.streamId,
				bodyStream,
				controller,
				expectedSeq: 1,
				completed: false,
			};
			this.inboundStreams.set(decoded.streamId, entry);
			if (!head.hasBody) {
				bodyStream.end();
			}

			void this.executeBinaryTunnelRequest(head, entry).catch((err: unknown) => {
				this.log().warn({ streamId: decoded.streamId, err: safeLogError(err) }, "Binary tunnel request failed");
			});
			return;
		}

		const active = this.inboundStreams.get(decoded.streamId);
		if (!active || active.completed) return;

		if (decoded.seq !== active.expectedSeq) {
			active.completed = true;
			active.controller.abort(new Error("Out-of-order DCR1 chunk"));
			active.bodyStream.destroy();
			this.inboundStreams.delete(decoded.streamId);
			return;
		}
		active.expectedSeq++;

		if (decoded.frameType === FrameType.REQ_CHUNK) {
			if (decoded.payload.byteLength > 0 && !active.bodyStream.destroyed) {
				const ok = active.bodyStream.write(decoded.payload);
				if (!ok && this.ws) {
					const wsRef = this.ws;
					wsRef.pause();
					active.bodyStream.once("drain", () => {
						if (wsRef.readyState === wsRef.OPEN) {
							wsRef.resume();
						}
					});
				}
			}
			return;
		}

		if (decoded.frameType === FrameType.REQ_END) {
			let endJson: unknown;
			try {
				endJson = JSON.parse(decoded.payload.toString("utf8"));
			} catch (err: unknown) {
				this.log().warn({ err: safeLogError(err) }, "Malformed JSON in DCR1 REQ_END");
				active.bodyStream.destroy();
				return;
			}
			const parsedEnd = dcr1EndSchema.safeParse(endJson);
			if (!parsedEnd.success) {
				active.bodyStream.destroy(new Error("Invalid REQ_END schema"));
				return;
			}
			active.completed = true;
			active.bodyStream.end();
			this.inboundStreams.delete(decoded.streamId);
			return;
		}

		if (decoded.frameType === FrameType.STREAM_ABORT) {
			active.completed = true;
			active.controller.abort(new Error("Stream aborted by cloud relay"));
			active.bodyStream.destroy();
			this.inboundStreams.delete(decoded.streamId);
		}
	}

	private async streamResponseFrames(
		streamId: string,
		statusCode: number,
		headers: Record<string, string>,
		bodyChunks: AsyncIterable<Uint8Array> | null,
		signal: AbortSignal,
	): Promise<void> {
		const chunkSize = Math.max(
			1024,
			Math.min(this.config.chunkSizeBytes ?? RELAY_CHUNK_SIZE_BYTES, RELAY_CHUNK_SIZE_BYTES),
		);
		let seq = 0;
		const headFrame = encodeDcr1Frame(
			FrameType.RES_HEAD,
			streamId,
			seq++,
			Buffer.from(
				JSON.stringify({
					id: streamId,
					statusCode,
					headers,
					hasBody: Boolean(bodyChunks),
					ts: Date.now(),
				}),
				"utf8",
			),
			this.privateKey,
		);
		await this.sendBinaryFrameWithBackpressure(headFrame, signal);

		const hasher = createHash("sha256");
		let totalBytes = 0;

		if (bodyChunks) {
			for await (const rawChunk of bodyChunks) {
				if (signal.aborted) break;
				const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
				let offset = 0;
				while (offset < chunk.byteLength) {
					const end = Math.min(offset + chunkSize, chunk.byteLength);
					const slice = chunk.subarray(offset, end);
					hasher.update(slice);
					totalBytes += slice.byteLength;
					const chunkFrame = encodeDcr1Frame(
						FrameType.RES_CHUNK,
						streamId,
						seq++,
						slice,
						this.privateKey,
					);
					await this.sendBinaryFrameWithBackpressure(chunkFrame, signal);
					offset = end;
				}
			}
		}

		const sha256 = hasher.digest("hex");
		const endFrame = encodeDcr1Frame(
			FrameType.RES_END,
			streamId,
			seq,
			Buffer.from(JSON.stringify({ totalBytes, sha256 }), "utf8"),
			this.privateKey,
		);
		await this.sendBinaryFrameWithBackpressure(endFrame, signal);
	}

	private resolveLocalHttpBaseUrl(): string | null {
		const addr = this.app?.server?.address();
		if (addr && typeof addr === "object") {
			const host = addr.address === "::" || addr.address === "0.0.0.0" ? "127.0.0.1" : addr.address;
			return `http://${host}:${addr.port}`;
		}
		if (!this.app) {
			const defaultPort = process.env.API_PORT || process.env.PORT || "4100";
			return this.config.localBaseUrl || `http://127.0.0.1:${defaultPort}`;
		}
		return null;
	}

	private async executeBinaryTunnelRequest(
		head: z.infer<typeof dcr1HeadSchema>,
		entry: InboundBinaryStream,
	): Promise<void> {
		const injectMethod = toTunnelHttpMethod(head.method);
		if (!injectMethod) {
			await this.sendBinaryErrorResponse(
				head.id,
				405,
				"MethodNotAllowed",
				`Неподдерживаемый HTTP-метод туннеля: ${head.method}`,
			);
			return;
		}

		const sanitizedHeaders = sanitizeTunnelHeaders(head.headers);
		const timeoutMs = this.config.requestTimeoutMs ?? 60_000;
		const timeoutSignal = AbortSignal.timeout(timeoutMs);
		const combinedSignal = AbortSignal.any([entry.controller.signal, timeoutSignal]);
		const localBase = this.resolveLocalHttpBaseUrl();

		try {
			if (localBase) {
				const targetUrl = new URL(head.url, localBase);
				const requester = targetUrl.protocol === "https:" ? https.request : http.request;
				const upstreamRes = await new Promise<http.IncomingMessage>((resolve, reject) => {
					const clientReq = requester(
						targetUrl,
						{
							method: injectMethod,
							headers: sanitizedHeaders,
							signal: combinedSignal,
						},
						(res) => resolve(res),
					);
					clientReq.on("error", reject);
					if (head.hasBody && injectMethod !== "GET") {
						entry.bodyStream.pipe(clientReq);
						entry.bodyStream.on("error", (streamErr) => {
							clientReq.destroy(streamErr);
						});
					} else {
						clientReq.end();
					}
				});

				const responseHeaders: Record<string, string> = {};
				for (const [key, val] of Object.entries(upstreamRes.headers)) {
					if (val !== undefined) {
						responseHeaders[key] = Array.isArray(val) ? val.join(", ") : val;
					}
				}
				await this.streamResponseFrames(
					head.id,
					upstreamRes.statusCode ?? 200,
					responseHeaders,
					upstreamRes,
					combinedSignal,
				);
				return;
			}

			if (this.app) {
				const res = await this.app.inject({
					method: injectMethod,
					url: head.url,
					headers: sanitizedHeaders,
					...(head.hasBody ? { payload: entry.bodyStream } : {}),
				});
				const responseHeaders: Record<string, string> = {};
				for (const [k, v] of Object.entries(res.headers)) {
					if (v !== undefined) {
						responseHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v);
					}
				}
				const raw = res.rawPayload;
				const bodyIterable =
					raw.byteLength > 0 ? Readable.from([raw]) : null;
				await this.streamResponseFrames(
					head.id,
					res.statusCode,
					responseHeaders,
					bodyIterable,
					combinedSignal,
				);
			}
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			await this.sendBinaryErrorResponse(
				head.id,
				502,
				"LocalExecutionError",
				`Ошибка обработки запроса локальным Fastify: ${errorMsg}`,
			);
		}
	}

	private async handleMessage(rawText: string): Promise<void> {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch (err: unknown) {
			this.log().debug({ err: safeLogError(err) }, "Ignoring malformed JSON message from cloud relay");
			return;
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return;
		}

		if ("type" in parsed && parsed.type === "PING") {
			this.sendMessage({ type: "PONG", timestamp: Date.now() });
			return;
		}

		if ("type" in parsed && parsed.type === "PONG") {
			this.missedPongs = 0;
			if ("timestamp" in parsed && typeof parsed.timestamp === "number") {
				setNetworkClockSkewMs(parsed.timestamp - Date.now());
			}
			return;
		}

		if (isTunnelRequestPayload(parsed)) {
			await this.processTunnelRequest(parsed);
		}
	}

	private async processTunnelRequest(req: TunnelRequestPayload): Promise<void> {
		if (req.clinicId !== this.config.clinicId) {
			this.sendMessage({
				type: "HTTP_RESPONSE",
				id: req.id,
				statusCode: 403,
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					error: "ForbiddenTunnelClinic",
					message: "Идентификатор клиники в запросе туннеля не совпадает с текущей клиникой.",
				}),
			});
			return;
		}

		if (!isRouteAllowedForTunnel(req.url)) {
			this.sendMessage({
				type: "HTTP_RESPONSE",
				id: req.id,
				statusCode: 403,
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					error: "ForbiddenTunnelRoute",
					message: "Доступ через туннель разрешен только к порталу зуботехнической лаборатории.",
				}),
			});
			return;
		}

		const sanitizedHeaders = sanitizeTunnelHeaders(req.headers ?? {});

		try {
			let statusCode = 500;
			let responseHeaders: Record<string, string> = { "content-type": "application/json" };
			let responseBody: string | null = null;
			let isBase64 = false;

			if (this.app) {
				const injectMethod = toTunnelHttpMethod(req.method);
				if (!injectMethod) {
					this.sendMessage({
						type: "HTTP_RESPONSE",
						id: req.id,
						statusCode: 405,
						headers: { "content-type": "application/json" },
						body: JSON.stringify({
							error: "MethodNotAllowed",
							message: `Неподдерживаемый HTTP-метод туннеля: ${req.method}`,
						}),
					});
					return;
				}
				const injectOptions: {
					method: TunnelHttpMethod;
					url: string;
					headers?: Record<string, string>;
					payload?: string | Buffer;
				} = {
					method: injectMethod,
					url: req.url,
					headers: sanitizedHeaders,
				};

				if (req.body) {
					injectOptions.payload = req.isBase64 ? Buffer.from(req.body, "base64") : req.body;
				}

				const res = await this.app.inject(injectOptions);
				statusCode = res.statusCode;

				for (const [k, v] of Object.entries(res.headers)) {
					if (v !== undefined) {
						responseHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v);
					}
				}

				const contentType = String(res.headers["content-type"] ?? "");
				if (
					contentType.includes("image/") ||
					contentType.includes("octet-stream") ||
					contentType.includes("model/") ||
					contentType.includes("application/pdf")
				) {
					responseBody = res.rawPayload.toString("base64");
					isBase64 = true;
				} else {
					responseBody = res.body;
				}
			} else {
				const defaultPort = process.env.API_PORT || process.env.PORT || "4100";
				const targetUrl = new URL(
					req.url,
					this.config.localBaseUrl || `http://127.0.0.1:${defaultPort}`,
				).toString();
				const timeoutSignal = AbortSignal.timeout(this.config.requestTimeoutMs ?? 30_000);
				const requestBody =
					req.body && req.method !== "GET" && req.method !== "HEAD"
						? req.isBase64
							? Buffer.from(req.body, "base64")
							: req.body
						: undefined;

				const res = await fetch(targetUrl, {
					method: req.method,
					headers: sanitizedHeaders,
					signal: timeoutSignal,
					...(requestBody !== undefined ? { body: requestBody } : {}),
				});
				statusCode = res.status;

				responseHeaders = {};
				res.headers.forEach((val, key) => {
					responseHeaders[key] = val;
				});

				const contentType = res.headers.get("content-type") || "";
				if (
					contentType.includes("image/") ||
					contentType.includes("octet-stream") ||
					contentType.includes("model/")
				) {
					const arrayBuffer = await res.arrayBuffer();
					responseBody = Buffer.from(arrayBuffer).toString("base64");
					isBase64 = true;
				} else {
					responseBody = await res.text();
				}
			}

			this.sendMessage({
				type: "HTTP_RESPONSE",
				id: req.id,
				statusCode,
				headers: responseHeaders,
				body: responseBody,
				isBase64,
			});
		} catch (err: unknown) {
			const errorMsg = err instanceof Error ? err.message : String(err);
			this.sendMessage({
				type: "HTTP_RESPONSE",
				id: req.id,
				statusCode: 502,
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					error: "LocalExecutionError",
					message: `Ошибка обработки запроса локальным Fastify: ${errorMsg}`,
				}),
			});
		}
	}
}

let activeClientInstance: CloudRelayClient | null = null;

export function getActiveCloudRelayClient(): CloudRelayClient | null {
	return activeClientInstance;
}

export function startCloudRelayClient(
	app?: FastifyInstance,
	configOverride?: Partial<CloudRelayConfig>,
): CloudRelayClient {
	if (activeClientInstance) {
		activeClientInstance.stop();
	}
	const baseConfig = loadCloudRelayConfigFromEnv();
	const config = { ...baseConfig, ...configOverride };
	activeClientInstance = new CloudRelayClient(config, app);
	activeClientInstance.start();
	return activeClientInstance;
}

export function stopCloudRelayClient(): void {
	if (activeClientInstance) {
		activeClientInstance.stop();
		activeClientInstance = null;
	}
}
