/**
 * @file apps/cloud-relay/src/services/licenseAuthGuard.ts
 * @description Ed25519 clinic authentication, BoundedTtlMap nonce anti-replay,
 * and MINE-24 CMOS clock-skew validation for Sealed AI Gateway endpoints.
 */

import { createHash, randomUUID, type KeyObject } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { BoundedTtlMap } from "../boundedTtlMap.js";
import { parseEd25519PublicKey, signBytesEd25519, verifyBytesEd25519 } from "../ed25519Auth.js";

export type ClinicLicensePlanTier = "demo" | "solo" | "clinic_pro" | "enterprise";
export type ClinicDataResidencyPolicy = "standard" | "rf_only";

export interface RegisteredAiGatewayLicense {
	readonly licenseId: string;
	readonly publicKeyPem: string;
	readonly planTier: ClinicLicensePlanTier;
	readonly dataResidency: ClinicDataResidencyPolicy;
	readonly dailyCapMicroUsd?: number | undefined;
	readonly rpmLimit?: number | undefined;
	readonly tpmLimit?: number | undefined;
	readonly active?: boolean | undefined;
}

export interface LicenseAuthGuardConfig {
	readonly licenses?: readonly RegisteredAiGatewayLicense[] | undefined;
	readonly maxClockSkewSec?: number | undefined;
	readonly nonceTtlMs?: number | undefined;
	readonly maxNonceEntries?: number | undefined;
	readonly nowFn?: (() => number) | undefined;
}

export type LicenseAuthVerificationResult =
	| {
			readonly ok: true;
			readonly license: RegisteredAiGatewayLicense;
			readonly nonce: string;
			readonly clientTimestampSec: number;
			readonly serverNowIso: string;
	  }
	| {
			readonly ok: false;
			readonly statusCode: 401 | 403;
			readonly code:
				| "MISSING_AUTH_HEADERS"
				| "LICENSE_UNKNOWN"
				| "CLOCK_SKEW_EXCEEDED"
				| "NONCE_REPLAYED"
				| "INVALID_SIGNATURE";
			readonly message: string;
			readonly serverNowIso: string;
			readonly maxSkewSec: number;
	  };

export const DEFAULT_MAX_CLOCK_SKEW_SEC = 300;
export const DEFAULT_NONCE_TTL_MS = 600_000;
export const DEFAULT_MAX_NONCE_ENTRIES = 100_000;

export function buildAiGatewaySigningString(input: {
	readonly method: string;
	readonly path: string;
	readonly timestampSec: string | number;
	readonly nonce: string;
	readonly bodyBuffer: Uint8Array;
}): string {
	const bodySha256Hex = createHash("sha256").update(input.bodyBuffer).digest("hex");
	return `${input.method.toUpperCase()}\n${input.path}\n${String(input.timestampSec)}\n${input.nonce}\n${bodySha256Hex}`;
}

export function signAiGatewayHttpRequest(input: {
	readonly licenseId: string;
	readonly privateKeyPem: string | KeyObject;
	readonly method: string;
	readonly path: string;
	readonly bodyBuffer: Uint8Array;
	readonly timestampSec?: number | undefined;
	readonly nonce?: string | undefined;
	readonly dataResidency?: ClinicDataResidencyPolicy | undefined;
}): Record<string, string> {
	const timestampSec =
		typeof input.timestampSec === "number"
			? Math.trunc(input.timestampSec)
			: Math.floor(Date.now() / 1000);
	const nonce = input.nonce ?? randomUUID();
	const canonical = buildAiGatewaySigningString({
		method: input.method,
		path: input.path,
		timestampSec,
		nonce,
		bodyBuffer: input.bodyBuffer,
	});
	const signatureBase64 = signBytesEd25519(
		Buffer.from(canonical, "utf8"),
		input.privateKeyPem,
	).toString("base64");

	const headers: Record<string, string> = {
		"x-dente-license-id": input.licenseId,
		"x-dente-timestamp": String(timestampSec),
		"x-dente-nonce": nonce,
		"x-dente-signature": signatureBase64,
	};
	if (input.dataResidency) {
		headers["x-dente-data-residency"] = input.dataResidency;
	}
	return headers;
}

function readSingleHeader(headers: IncomingHttpHeaders, key: string): string | null {
	const raw = headers[key.toLowerCase()];
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		return trimmed.length > 0 ? trimmed : null;
	}
	if (Array.isArray(raw) && typeof raw[0] === "string") {
		const trimmed = raw[0].trim();
		return trimmed.length > 0 ? trimmed : null;
	}
	return null;
}

export class LicenseAuthGuard {
	private readonly licenses = new Map<
		string,
		{ readonly record: RegisteredAiGatewayLicense; readonly keyObj: KeyObject }
	>();
	private readonly seenNonces: BoundedTtlMap<string, true>;
	private readonly maxClockSkewSec: number;
	private readonly nowFn: () => number;

	constructor(config: LicenseAuthGuardConfig = {}) {
		this.maxClockSkewSec = Math.max(10, config.maxClockSkewSec ?? DEFAULT_MAX_CLOCK_SKEW_SEC);
		this.nowFn = config.nowFn ?? Date.now;
		this.seenNonces = new BoundedTtlMap<string, true>({
			maxEntries: config.maxNonceEntries ?? DEFAULT_MAX_NONCE_ENTRIES,
			ttlMs: config.nonceTtlMs ?? DEFAULT_NONCE_TTL_MS,
		});

		if (config.licenses) {
			for (const license of config.licenses) {
				this.registerLicense(license);
			}
		}
	}

	public registerLicense(license: RegisteredAiGatewayLicense): void {
		const keyObj = parseEd25519PublicKey(license.publicKeyPem);
		this.licenses.set(license.licenseId, { record: license, keyObj });
	}

	public getLicense(licenseId: string): RegisteredAiGatewayLicense | undefined {
		return this.licenses.get(licenseId)?.record;
	}

	public getNonceCacheSize(): number {
		return this.seenNonces.size;
	}

	public verifyRequest(input: {
		readonly method: string;
		readonly path: string;
		readonly headers: IncomingHttpHeaders;
		readonly bodyBuffer: Uint8Array;
	}): LicenseAuthVerificationResult {
		const nowMs = this.nowFn();
		const serverNowIso = new Date(nowMs).toISOString();
		const serverNowSec = Math.floor(nowMs / 1000);

		const licenseId = readSingleHeader(input.headers, "x-dente-license-id");
		const timestampRaw = readSingleHeader(input.headers, "x-dente-timestamp");
		const nonce = readSingleHeader(input.headers, "x-dente-nonce");
		const signatureRaw = readSingleHeader(input.headers, "x-dente-signature");

		if (!licenseId || !timestampRaw || !nonce || !signatureRaw) {
			return {
				ok: false,
				statusCode: 401,
				code: "MISSING_AUTH_HEADERS",
				message:
					"Missing required Ed25519 authentication headers (X-Dente-License-Id, X-Dente-Timestamp, X-Dente-Nonce, X-Dente-Signature).",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		const registered = this.licenses.get(licenseId);
		if (!registered || registered.record.active === false) {
			return {
				ok: false,
				statusCode: 401,
				code: "LICENSE_UNKNOWN",
				message: "Unknown or inactive clinic license.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		if (!/^\d{9,13}$/.test(timestampRaw)) {
			return {
				ok: false,
				statusCode: 401,
				code: "CLOCK_SKEW_EXCEEDED",
				message: "Invalid client timestamp format; calibrate using X-Dente-Server-Time.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		const parsedTs = Number.parseInt(timestampRaw, 10);
		// Accept unix seconds (10 digits) as canonical per W04 contract
		const clientTsSec = timestampRaw.length >= 13 ? Math.floor(parsedTs / 1000) : parsedTs;
		if (!Number.isFinite(clientTsSec) || Math.abs(serverNowSec - clientTsSec) > this.maxClockSkewSec) {
			return {
				ok: false,
				statusCode: 401,
				code: "CLOCK_SKEW_EXCEEDED",
				message: `Client clock skew exceeds +/-${this.maxClockSkewSec}s; recalibrate using serverNowIso.`,
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		if (nonce.length < 8 || nonce.length > 128) {
			return {
				ok: false,
				statusCode: 401,
				code: "INVALID_SIGNATURE",
				message: "Malformed X-Dente-Nonce header.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		const nonceCacheKey = `${licenseId}:${nonce}`;
		if (this.seenNonces.has(nonceCacheKey)) {
			return {
				ok: false,
				statusCode: 401,
				code: "NONCE_REPLAYED",
				message: "Request nonce has already been used within the replay window.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		const canonical = buildAiGatewaySigningString({
			method: input.method,
			path: input.path,
			timestampSec: timestampRaw,
			nonce,
			bodyBuffer: input.bodyBuffer,
		});

		const sigBuf =
			signatureRaw.includes("-") || signatureRaw.includes("_")
				? Buffer.from(signatureRaw, "base64url")
				: Buffer.from(signatureRaw, "base64");

		const verified = verifyBytesEd25519(
			Buffer.from(canonical, "utf8"),
			sigBuf,
			registered.keyObj,
		);
		if (!verified) {
			return {
				ok: false,
				statusCode: 401,
				code: "INVALID_SIGNATURE",
				message: "Ed25519 request signature verification failed.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		this.seenNonces.set(nonceCacheKey, true);
		return {
			ok: true,
			license: registered.record,
			nonce,
			clientTimestampSec: clientTsSec,
			serverNowIso,
		};
	}
}
