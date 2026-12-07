/**
 * DCR1 — Binary 64 KiB streaming chunk protocol with Ed25519 frame signatures.
 * Zero Base64 encoding in RAM; supports backpressure over WebSocket + Node Streams.
 */

import { createHash, type KeyObject } from "node:crypto";
import path from "node:path";
import type { WebSocket } from "ws";
import { z } from "zod";
import {
	ED25519_SIGNATURE_BYTES,
	signBytesEd25519,
	verifyBytesEd25519,
} from "./ed25519Auth.js";

export const DCR1_MAGIC = Buffer.from("DCR1", "ascii");
export const DCR1_VERSION = 1;
export const RELAY_CHUNK_SIZE_BYTES = 64 * 1024;
export const RELAY_MAX_HEADER_PAYLOAD_BYTES = 256 * 1024;
export const RELAY_MAX_CHUNK_PAYLOAD_BYTES = 256 * 1024;
export const WS_BACKPRESSURE_HIGH_WATER_BYTES = 256 * 1024;
export const FRAME_FLAG_ED25519_SIGNED = 0x01;
const FIXED_PREFIX_BYTES = 18;
const SIGNING_PREFIX_BYTES = 16;

export const FrameType = {
	REQ_HEAD: 1,
	REQ_CHUNK: 2,
	REQ_END: 3,
	RES_HEAD: 4,
	RES_CHUNK: 5,
	RES_END: 6,
	STREAM_ABORT: 7,
} as const;

export type FrameTypeCode = (typeof FrameType)[keyof typeof FrameType];

export function isValidFrameType(code: number): code is FrameTypeCode {
	return code >= 1 && code <= 7;
}

export const streamRequestHeadSchema = z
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

export type StreamRequestHead = z.infer<typeof streamRequestHeadSchema>;

export const streamResponseHeadSchema = z
	.object({
		id: z.string().min(1).max(128),
		statusCode: z.number().int().min(100).max(599),
		headers: z.record(z.string()),
		hasBody: z.boolean(),
		ts: z.number().finite().optional(),
	})
	.strict();

export type StreamResponseHead = z.infer<typeof streamResponseHeadSchema>;

export const streamEndMetadataSchema = z
	.object({
		totalBytes: z.number().int().min(0),
		sha256: z.string().length(64),
	})
	.strict();

export type StreamEndMetadata = z.infer<typeof streamEndMetadataSchema>;

export const streamAbortMetadataSchema = z
	.object({
		code: z.string().min(1).max(64),
		message: z.string().min(1).max(1024),
	})
	.strict();

export type StreamAbortMetadata = z.infer<typeof streamAbortMetadataSchema>;

export interface DecodedBinaryFrame {
	readonly version: number;
	readonly frameType: FrameTypeCode;
	readonly flags: number;
	readonly streamId: string;
	readonly seq: number;
	readonly signature: Buffer;
	readonly payload: Buffer;
	readonly signedInput: Buffer;
}

export interface EncodeBinaryFrameInput {
	readonly frameType: FrameTypeCode;
	readonly streamId: string;
	readonly seq: number;
	readonly payload: Uint8Array;
	readonly privateKey?: KeyObject | string | undefined;
}

function buildSigningInput(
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

export function isDcr1BinaryBuffer(raw: Buffer): boolean {
	return (
		raw.byteLength >= FIXED_PREFIX_BYTES &&
		raw[0] === 0x44 &&
		raw[1] === 0x43 &&
		raw[2] === 0x52 &&
		raw[3] === 0x31
	);
}

export function encodeBinaryFrame(input: EncodeBinaryFrameInput): Buffer {
	const idBytes = Buffer.from(input.streamId, "utf8");
	if (idBytes.byteLength === 0 || idBytes.byteLength > 128) {
		throw new Error(`Invalid DCR1 streamId byte length: ${idBytes.byteLength}`);
	}

	let flags = 0;
	let signature: Uint8Array = new Uint8Array(0);
	if (input.privateKey !== undefined) {
		flags = FRAME_FLAG_ED25519_SIGNED;
		const signingInput = buildSigningInput(
			DCR1_VERSION,
			input.frameType,
			idBytes,
			input.seq,
			input.payload,
		);
		signature = signBytesEd25519(signingInput, input.privateKey);
	}

	const totalLen =
		FIXED_PREFIX_BYTES + idBytes.byteLength + signature.byteLength + input.payload.byteLength;
	const frame = Buffer.allocUnsafe(totalLen);
	DCR1_MAGIC.copy(frame, 0);
	frame[4] = DCR1_VERSION;
	frame[5] = input.frameType;
	frame[6] = flags;
	frame[7] = idBytes.byteLength;
	frame.writeUInt32BE(input.seq >>> 0, 8);
	frame.writeUInt32BE(input.payload.byteLength >>> 0, 12);
	frame.writeUInt16BE(signature.byteLength, 16);

	let offset = FIXED_PREFIX_BYTES;
	idBytes.copy(frame, offset);
	offset += idBytes.byteLength;
	if (signature.byteLength > 0) {
		Buffer.from(signature.buffer, signature.byteOffset, signature.byteLength).copy(frame, offset);
		offset += signature.byteLength;
	}
	if (input.payload.byteLength > 0) {
		Buffer.from(input.payload).copy(frame, offset);
	}
	return frame;
}

export function decodeBinaryFrame(
	raw: Buffer,
): { readonly ok: true; readonly frame: DecodedBinaryFrame } | { readonly ok: false; readonly reason: string } {
	if (!isDcr1BinaryBuffer(raw)) {
		return { ok: false, reason: "INVALID_DCR1_MAGIC" };
	}
	const version = raw[4] ?? 0;
	if (version !== DCR1_VERSION) {
		return { ok: false, reason: `UNSUPPORTED_DCR1_VERSION_${version}` };
	}
	const frameTypeRaw = raw[5] ?? 0;
	if (!isValidFrameType(frameTypeRaw)) {
		return { ok: false, reason: `INVALID_FRAME_TYPE_${frameTypeRaw}` };
	}
	const flags = raw[6] ?? 0;
	const idLen = raw[7] ?? 0;
	if (idLen === 0 || idLen > 128) {
		return { ok: false, reason: "INVALID_STREAM_ID_LENGTH" };
	}
	const seq = raw.readUInt32BE(8);
	const payloadLen = raw.readUInt32BE(12);
	const sigLen = raw.readUInt16BE(16);

	if (payloadLen > RELAY_MAX_CHUNK_PAYLOAD_BYTES) {
		return { ok: false, reason: "PAYLOAD_EXCEEDS_MAX_FRAME_SIZE" };
	}
	if (sigLen !== 0 && sigLen !== ED25519_SIGNATURE_BYTES) {
		return { ok: false, reason: "INVALID_SIGNATURE_LENGTH" };
	}

	const expectedTotal = FIXED_PREFIX_BYTES + idLen + sigLen + payloadLen;
	if (raw.byteLength !== expectedTotal) {
		return { ok: false, reason: "FRAME_LENGTH_MISMATCH" };
	}

	const idStart = FIXED_PREFIX_BYTES;
	const sigStart = idStart + idLen;
	const payloadStart = sigStart + sigLen;

	const idBytes = raw.subarray(idStart, sigStart);
	const streamId = idBytes.toString("utf8");
	const signature = raw.subarray(sigStart, payloadStart);
	const payload = raw.subarray(payloadStart, payloadStart + payloadLen);

	const signedInput = buildSigningInput(version, frameTypeRaw, idBytes, seq, payload);

	return {
		ok: true,
		frame: {
			version,
			frameType: frameTypeRaw,
			flags,
			streamId,
			seq,
			signature,
			payload,
			signedInput,
		},
	};
}

export function verifyDecodedBinaryFrame(
	frame: DecodedBinaryFrame,
	publicKey: KeyObject | string | undefined,
	requireSignature: boolean,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
	const isSigned = (frame.flags & FRAME_FLAG_ED25519_SIGNED) !== 0;
	if (!isSigned || frame.signature.byteLength === 0) {
		if (requireSignature) {
			return { ok: false, reason: "MISSING_ED25519_FRAME_SIGNATURE" };
		}
		return { ok: true };
	}
	if (!publicKey) {
		return { ok: false, reason: "MISSING_VERIFICATION_PUBLIC_KEY" };
	}
	const valid = verifyBytesEd25519(frame.signedInput, frame.signature, publicKey);
	if (!valid) {
		return { ok: false, reason: "INVALID_ED25519_FRAME_SIGNATURE" };
	}
	return { ok: true };
}

export async function sendWsBinaryWithBackpressure(
	ws: WebSocket,
	frame: Buffer,
	signal?: AbortSignal | undefined,
): Promise<void> {
	if (signal?.aborted) {
		throw new Error("Stream aborted before WebSocket send");
	}
	if (ws.readyState !== ws.OPEN) {
		throw new Error("WebSocket is not open for binary streaming");
	}

	const needsDrainWait = ws.bufferedAmount >= WS_BACKPRESSURE_HIGH_WATER_BYTES;
	await new Promise<void>((resolve, reject) => {
		let settled = false;
		const cleanup = (): void => {
			signal?.removeEventListener("abort", onAbort);
		};
		const onAbort = (): void => {
			if (settled) return;
			settled = true;
			cleanup();
			reject(new Error("WebSocket binary send aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });

		ws.send(frame, { binary: true }, (err) => {
			if (settled) return;
			settled = true;
			cleanup();
			if (err) {
				reject(err);
				return;
			}
			resolve();
		});

		if (!needsDrainWait && ws.bufferedAmount < WS_BACKPRESSURE_HIGH_WATER_BYTES) {
			// Still wait for ws.send callback on backpressure, or yield immediately if socket buffer is low
			// Wait: awaiting ws.send callback guarantees kernel write completion and prevents unbounded RAM queue.
		}
	});
}

export interface StreamFramesSendOptions {
	readonly ws: WebSocket;
	readonly streamId: string;
	readonly headFrameType: typeof FrameType.REQ_HEAD | typeof FrameType.RES_HEAD;
	readonly chunkFrameType: typeof FrameType.REQ_CHUNK | typeof FrameType.RES_CHUNK;
	readonly endFrameType: typeof FrameType.REQ_END | typeof FrameType.RES_END;
	readonly headPayload: Record<string, unknown>;
	readonly bodyChunks?: AsyncIterable<Uint8Array> | null | undefined;
	readonly privateKey?: KeyObject | string | undefined;
	readonly chunkSizeBytes?: number | undefined;
	readonly signal?: AbortSignal | undefined;
}

export async function streamPayloadsAsBinaryFrames(
	options: StreamFramesSendOptions,
): Promise<{ readonly totalBytes: number; readonly sha256: string }> {
	const chunkSize = Math.max(1024, Math.min(options.chunkSizeBytes ?? RELAY_CHUNK_SIZE_BYTES, RELAY_CHUNK_SIZE_BYTES));
	let seq = 0;

	const headBuf = Buffer.from(JSON.stringify(options.headPayload), "utf8");
	const headFrame = encodeBinaryFrame({
		frameType: options.headFrameType,
		streamId: options.streamId,
		seq: seq++,
		payload: headBuf,
		privateKey: options.privateKey,
	});
	await sendWsBinaryWithBackpressure(options.ws, headFrame, options.signal);

	const hasher = createHash("sha256");
	let totalBytes = 0;

	if (options.bodyChunks) {
		for await (const rawChunk of options.bodyChunks) {
			if (options.signal?.aborted) {
				throw new Error("Stream aborted while reading body chunks");
			}
			const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
			let offset = 0;
			while (offset < chunk.byteLength) {
				const sliceEnd = Math.min(offset + chunkSize, chunk.byteLength);
				const slice = chunk.subarray(offset, sliceEnd);
				hasher.update(slice);
				totalBytes += slice.byteLength;

				const chunkFrame = encodeBinaryFrame({
					frameType: options.chunkFrameType,
					streamId: options.streamId,
					seq: seq++,
					payload: slice,
					privateKey: options.privateKey,
				});
				await sendWsBinaryWithBackpressure(options.ws, chunkFrame, options.signal);
				offset = sliceEnd;
			}
		}
	}

	const sha256 = hasher.digest("hex");
	const endBuf = Buffer.from(JSON.stringify({ totalBytes, sha256 }), "utf8");
	const endFrame = encodeBinaryFrame({
		frameType: options.endFrameType,
		streamId: options.streamId,
		seq,
		payload: endBuf,
		privateKey: options.privateKey,
	});
	await sendWsBinaryWithBackpressure(options.ws, endFrame, options.signal);
	return { totalBytes, sha256 };
}

export const ALLOWED_RELAY_ROUTES: readonly { readonly path: string; readonly exact?: boolean }[] = [
	{ path: "/health", exact: true },
	{ path: "/api/health", exact: true },
	{ path: "/api/clinical/dental-lab/presets", exact: true },
	{ path: "/api/photo-bridge", exact: false },
	{ path: "/api/portal/lab-order", exact: false },
	{ path: "/api/lab/portal", exact: false },
	{ path: "/api/lab-exchange/partner", exact: false },
	{ path: "/api/portal/scans", exact: false },
	{ path: "/api/portal/direct-storage", exact: false },
	{ path: "/api/portal/appointments", exact: false },
	{ path: "/api/portal/documents", exact: false },
	{ path: "/api/portal/payments", exact: false },
	{ path: "/api/portal/profile", exact: false },
	{ path: "/api/portal/family", exact: false },
	{ path: "/api/portal/tax-certificates", exact: false },
	{ path: "/api/portal/push", exact: false },
	{ path: "/api/portal/push-subscriptions", exact: true },
	{ path: "/api/portal/get-app", exact: false },
	{ path: "/api/portal/ortho/checkins", exact: false },
	{ path: "/api/public/booking", exact: false },
	{ path: "/api/public-booking", exact: false },
	{ path: "/api/public/implant-passport", exact: false },
	{ path: "/api/public/consents", exact: false },
	{ path: "/api/public/portal", exact: false },
	{ path: "/api/public/budget", exact: false },
	{ path: "/api/public/budgets", exact: false },
	{ path: "/api/warranty", exact: false },
	{ path: "/api/installments", exact: false },
	{ path: "/api/p", exact: false },
	{ path: "/api/whatsapp/webhook", exact: false },
	{ path: "/api/telegram/webhook", exact: false },
	{ path: "/api/max/webhook", exact: false },
	{ path: "/api/vk/webhook", exact: false },
	{ path: "/api/sbp/webhook", exact: false },
	{ path: "/api/integrations/prodoctorov", exact: false },
	{ path: "/api/integrations/sberhealth", exact: false },
	{ path: "/api/integrations/napopravku", exact: false },
	{ path: "/api/integrations/yandex-maps", exact: false },
	{ path: "/api/demo", exact: false },
	{ path: "/api/checkout", exact: false },
	{ path: "/api/partner", exact: false },
	{ path: "/api/v1/webhooks", exact: false },
	{ path: "/api/webhooks/booking", exact: false },
	{ path: "/api/webhooks/telegram", exact: false },
	{ path: "/api/webhooks/max", exact: false },
	{ path: "/api/webhooks/vk", exact: false },
	{ path: "/api/webhooks/whatsapp", exact: false },
	{ path: "/api/webhooks/sbp", exact: false },
	{ path: "/api/webhooks/sber", exact: false },
];

export const RESTRICTED_STAFF_TUNNEL_PREFIXES: readonly string[] = [
	"/api/system",
	"/api/settings",
	"/api/fleet",
	"/api/accounting",
	"/api/analytics/fraud-audit",
];

const PORTAL_WHITELABEL_ROUTE_PATTERN =
	/^\/api\/portal\/[a-z][a-z0-9_-]{1,40}\/(manifest\.webmanifest|icon-(?:180|192|512)(?:-maskable)?\.png|favicon-32\.png|get-app|push\/(?:subscribe|unsubscribe)|ortho\/checkins)$/;

function normalizeRelayUrlPath(urlPath: string): string | null {
	if (!urlPath || typeof urlPath !== "string") return null;
	const rawPath = urlPath.split("?")[0] ?? "/";
	let decodedPath: string;
	try {
		decodedPath = decodeURIComponent(rawPath);
	} catch (err) {
		void err;
		return null;
	}
	if (decodedPath.includes("..")) {
		return null;
	}
	const normalized = path.posix.normalize(decodedPath);
	if (normalized.includes("..") || !normalized.startsWith("/")) {
		return null;
	}
	return normalized;
}

export function isRestrictedStaffTunnelRoute(urlPath: string): boolean {
	const normalized = normalizeRelayUrlPath(urlPath);
	if (!normalized) return false;
	return RESTRICTED_STAFF_TUNNEL_PREFIXES.some(
		(prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
	);
}

export function isRouteAllowedForRelay(urlPath: string): boolean {
	const normalized = normalizeRelayUrlPath(urlPath);
	if (!normalized) return false;
	if (isRestrictedStaffTunnelRoute(normalized)) {
		return false;
	}
	if (PORTAL_WHITELABEL_ROUTE_PATTERN.test(normalized)) {
		return true;
	}
	return ALLOWED_RELAY_ROUTES.some((allowed) =>
		allowed.exact
			? normalized === allowed.path
			: normalized === allowed.path || normalized.startsWith(`${allowed.path}/`),
	);
}

export interface RelayRouteAccessContext {
	readonly targetUrl: string;
	readonly remoteStaffAccessEnabled: boolean;
	readonly hasEd25519Identity: boolean;
	readonly hasStaffBearerAuth: boolean;
	readonly hasTwoFactorHeader: boolean;
}

export type RelayRouteAccessResult =
	| { readonly allowed: true }
	| {
			readonly allowed: false;
			readonly statusCode: 401 | 403;
			readonly error: string;
			readonly message: string;
	  };

export function evaluateRelayRouteAccess(
	ctx: RelayRouteAccessContext,
): RelayRouteAccessResult {
	const normalized = normalizeRelayUrlPath(ctx.targetUrl);
	if (!normalized) {
		return {
			allowed: false,
			statusCode: 403,
			error: "ForbiddenTunnelRoute",
			message: "Route is not permitted via cloud relay.",
		};
	}

	if (isRestrictedStaffTunnelRoute(normalized)) {
		if (!ctx.remoteStaffAccessEnabled || !ctx.hasEd25519Identity) {
			return {
				allowed: false,
				statusCode: 403,
				error: "ForbiddenRestrictedStaffRoute",
				message:
					"Restricted clinic management route is denied by default via cloud relay.",
			};
		}
		if (!ctx.hasStaffBearerAuth || !ctx.hasTwoFactorHeader) {
			return {
				allowed: false,
				statusCode: 401,
				error: "StaffTwoFactorRequired",
				message:
					"Restricted staff tunnel route requires Authorization Bearer token and 2FA verification.",
			};
		}
		return { allowed: true };
	}

	if (!isRouteAllowedForRelay(normalized)) {
		return {
			allowed: false,
			statusCode: 403,
			error: "ForbiddenTunnelRoute",
			message: "Route is not permitted via cloud relay.",
		};
	}

	return { allowed: true };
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
	"x-forwarded-host",
	"x-forwarded-proto",
	"forwarded",
	"x-real-ip",
]);

export function sanitizeRelayHeaders(
	headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
	const sanitized: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		if (v === undefined) continue;
		const lower = k.toLowerCase();
		if (BLOCKED_TUNNEL_HEADERS.has(lower)) continue;
		sanitized[lower] = Array.isArray(v) ? v.join(", ") : v;
	}
	return sanitized;
}
