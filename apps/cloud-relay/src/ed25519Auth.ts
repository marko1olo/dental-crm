/**
 * Native Node.js crypto Ed25519 authentication and envelope/frame signing.
 * Zero external cryptography dependencies; runs natively in RF contour Node 22+.
 */

import {
	createPrivateKey,
	createPublicKey,
	generateKeyPairSync,
	randomBytes,
	sign,
	timingSafeEqual,
	verify,
	type KeyObject,
} from "node:crypto";
import { BoundedTtlMap } from "./boundedTtlMap.js";

export interface Ed25519KeyPairPem {
	readonly publicKeyPem: string;
	readonly privateKeyPem: string;
}

export interface Ed25519HelloAuthProof {
	readonly clinicId: string;
	readonly keyId: string;
	readonly timestampMs: number;
	readonly nonce: string;
	readonly signatureBase64Url: string;
}

export interface VerifyHandshakeInput {
	readonly clinicId: string;
	readonly keyId?: string | undefined;
	readonly timestampMs: number;
	readonly nonce: string;
	readonly signatureBase64Url: string;
	readonly publicKeyPem: string;
	readonly maxClockSkewMs?: number | undefined;
	readonly seenNonces?: BoundedTtlMap<string, true> | undefined;
}

export const ED25519_SIGNATURE_BYTES = 64;
const DEFAULT_CLOCK_SKEW_MS = 5 * 60 * 1000;

export function generateEd25519KeyPair(): Ed25519KeyPairPem {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return {
		publicKeyPem: String(publicKey),
		privateKeyPem: String(privateKey),
	};
}

export function parseEd25519PublicKey(pem: string): KeyObject {
	return createPublicKey({ key: pem, format: "pem" });
}

export function parseEd25519PrivateKey(pem: string): KeyObject {
	return createPrivateKey({ key: pem, format: "pem" });
}

export function signBytesEd25519(payload: Uint8Array, privateKey: KeyObject | string): Buffer {
	const keyObj = typeof privateKey === "string" ? parseEd25519PrivateKey(privateKey) : privateKey;
	return sign(null, payload, keyObj);
}

export function verifyBytesEd25519(
	payload: Uint8Array,
	signature: Uint8Array,
	publicKey: KeyObject | string,
	onCryptoError?: (err: unknown) => void,
): boolean {
	if (signature.byteLength !== ED25519_SIGNATURE_BYTES) {
		return false;
	}
	try {
		const keyObj = typeof publicKey === "string" ? parseEd25519PublicKey(publicKey) : publicKey;
		return verify(null, payload, keyObj, signature);
	} catch (err) {
		onCryptoError?.(err);
		return false;
	}
}

export function buildHandshakeMessage(
	clinicId: string,
	keyId: string,
	timestampMs: number,
	nonce: string,
): Buffer {
	return Buffer.from(`DCR1:EDGE_HELLO:${clinicId}:${keyId}:${timestampMs}:${nonce}`, "utf8");
}

export function createHandshakeProof(
	clinicId: string,
	privateKeyPem: string,
	keyId = "default",
	nowMs = Date.now(),
): Ed25519HelloAuthProof {
	const nonce = randomBytes(16).toString("hex");
	const msg = buildHandshakeMessage(clinicId, keyId, nowMs, nonce);
	const sig = signBytesEd25519(msg, privateKeyPem);
	return {
		clinicId,
		keyId,
		timestampMs: nowMs,
		nonce,
		signatureBase64Url: sig.toString("base64url"),
	};
}

export function verifyHandshakeProof(
	input: VerifyHandshakeInput,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
	const maxSkew = input.maxClockSkewMs ?? DEFAULT_CLOCK_SKEW_MS;
	const now = Date.now();
	if (!Number.isFinite(input.timestampMs) || Math.abs(now - input.timestampMs) > maxSkew) {
		return { ok: false, reason: "HANDSHAKE_TIMESTAMP_EXPIRED" };
	}
	if (!input.nonce || input.nonce.length < 8 || input.nonce.length > 128) {
		return { ok: false, reason: "INVALID_HANDSHAKE_NONCE" };
	}

	const nonceCacheKey = `${input.clinicId}:${input.nonce}`;
	if (input.seenNonces?.has(nonceCacheKey)) {
		return { ok: false, reason: "HANDSHAKE_REPLAY_DETECTED" };
	}

	if (!/^[A-Za-z0-9_-]+$/.test(input.signatureBase64Url)) {
		return { ok: false, reason: "MALFORMED_SIGNATURE" };
	}
	const sigBuf = Buffer.from(input.signatureBase64Url, "base64url");

	const keyId = input.keyId ?? "default";
	const msg = buildHandshakeMessage(input.clinicId, keyId, input.timestampMs, input.nonce);
	let cryptoErrMessage: string | null = null;
	const verified = verifyBytesEd25519(msg, sigBuf, input.publicKeyPem, (err) => {
		cryptoErrMessage = err instanceof Error ? err.message : String(err);
	});
	if (!verified) {
		return { ok: false, reason: cryptoErrMessage ? `INVALID_ED25519_SIGNATURE:${cryptoErrMessage}` : "INVALID_ED25519_SIGNATURE" };
	}

	input.seenNonces?.set(nonceCacheKey, true);
	return { ok: true };
}

export function verifyBearerTokenTimingSafe(presented: string | undefined, expected: string | undefined): boolean {
	if (!presented || !expected) return false;
	const left = Buffer.from(presented, "utf8");
	const right = Buffer.from(expected, "utf8");
	if (left.byteLength !== right.byteLength) return false;
	return timingSafeEqual(left, right);
}
