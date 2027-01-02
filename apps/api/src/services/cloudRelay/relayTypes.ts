import type { Hash } from "node:crypto";
import type { PassThrough } from "node:stream";
import { z } from "zod";

export const RELAY_CHUNK_SIZE_BYTES = 64 * 1024;
export const WS_HIGH_WATER_BYTES = 256 * 1024;
export const DCR1_MAGIC = Buffer.from("DCR1", "ascii");
export const DCR1_VERSION = 1;
export const FIXED_PREFIX_BYTES = 18;
export const SIGNING_PREFIX_BYTES = 16;
export const ED25519_SIGNATURE_BYTES = 64;
export const FRAME_FLAG_ED25519_SIGNED = 0x01;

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

export interface CloudRelayConfig {
	readonly enabled: boolean;
	readonly relayUrl: string;
	readonly authToken: string;
	readonly clinicId: string;
	readonly appVersion?: string | undefined;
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

export type TunnelHttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface InboundBinaryStream {
	readonly streamId: string;
	readonly bodyStream: PassThrough;
	readonly controller: AbortController;
	expectedSeq: number;
	bytesReceived: number;
	readonly bodyHasher: Hash;
	completed: boolean;
	integrityFailed?: boolean | undefined;
}

export interface RelayLogLike {
	debug: (obj: unknown, msg: string) => void;
	warn: (obj: unknown, msg: string) => void;
}

export const dcr1HeadSchema = z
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

export const dcr1EndSchema = z
	.object({
		totalBytes: z.number().int().min(0),
		sha256: z.string().length(64),
	})
	.strict();

export function toTunnelHttpMethod(method: string): TunnelHttpMethod | null {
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

export function isTunnelRequestPayload(msg: object): msg is TunnelRequestPayload {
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
