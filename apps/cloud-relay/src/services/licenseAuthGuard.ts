/**
 * @file apps/cloud-relay/src/services/licenseAuthGuard.ts
 * @description Ed25519 clinic authentication, short-lived DGT1 session tokens,
 * device binding, persistent revocation list, BoundedTtlMap nonce anti-replay,
 * and clock-skew validation for Sealed AI Gateway endpoints.
 */

import { createHash, randomUUID, type KeyObject } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import { z } from "zod";
import { BoundedTtlMap } from "../boundedTtlMap.js";
import { parseEd25519PublicKey, signBytesEd25519, verifyBytesEd25519 } from "../ed25519Auth.js";
import type { RevocationEntry, RevocationKind, UsagePersistenceStore } from "./usagePersistence.js";

export type ClinicLicensePlanTier = "demo" | "solo" | "clinic_pro" | "enterprise";
export type ClinicDataResidencyPolicy = "standard" | "rf_only";

export interface RegisteredAiGatewayLicense {
	readonly licenseId: string;
	readonly orgId?: string | undefined;
	readonly publicKeyPem: string;
	readonly planTier: ClinicLicensePlanTier;
	readonly dataResidency: ClinicDataResidencyPolicy;
	readonly dailyCapMicroUsd?: number | undefined;
	readonly monthlyCapMicroUsd?: number | undefined;
	readonly rpmLimit?: number | undefined;
	readonly tpmLimit?: number | undefined;
	readonly rpmLimitPerDevice?: number | undefined;
	readonly tpmLimitPerDevice?: number | undefined;
	readonly allowedDeviceIds?: readonly string[] | undefined;
	readonly active?: boolean | undefined;
}

export interface GatewaySessionTokenClaims {
	readonly sub: string;
	readonly orgId: string;
	readonly licenseId: string;
	readonly deviceId: string;
	readonly planTier: ClinicLicensePlanTier;
	readonly dataResidency: ClinicDataResidencyPolicy;
	readonly iat: number;
	readonly exp: number;
	readonly jti: string;
	readonly kid?: string | undefined;
	readonly dailyCapMicroUsd?: number | undefined;
	readonly monthlyCapMicroUsd?: number | undefined;
	readonly rpmLimit?: number | undefined;
	readonly tpmLimit?: number | undefined;
}

export interface LicenseAuthGuardConfig {
	readonly licenses?: readonly RegisteredAiGatewayLicense[] | undefined;
	readonly sessionTokenPublicKeys?: Readonly<Record<string, string>> | undefined;
	readonly persistence?: UsagePersistenceStore | undefined;
	readonly maxClockSkewSec?: number | undefined;
	readonly nonceTtlMs?: number | undefined;
	readonly maxNonceEntries?: number | undefined;
	readonly maxSessionTokenTtlSec?: number | undefined;
	readonly nowFn?: (() => number) | undefined;
}

export type LicenseAuthErrorCode =
	| "MISSING_AUTH_HEADERS"
	| "LICENSE_UNKNOWN"
	| "CLOCK_SKEW_EXCEEDED"
	| "NONCE_REPLAYED"
	| "INVALID_SIGNATURE"
	| "TOKEN_EXPIRED"
	| "TOKEN_REVOKED"
	| "DEVICE_REVOKED"
	| "DEVICE_NOT_ALLOWED"
	| "ORG_MISMATCH";

export type LicenseAuthVerificationResult =
	| {
			readonly ok: true;
			readonly authMode: "ed25519_headers" | "dgt1_token";
			readonly license: RegisteredAiGatewayLicense;
			readonly orgId: string;
			readonly deviceId: string;
			readonly nonce: string;
			readonly jti?: string | undefined;
			readonly clientTimestampSec: number;
			readonly serverNowIso: string;
	  }
	| {
			readonly ok: false;
			readonly statusCode: 401 | 403;
			readonly code: LicenseAuthErrorCode;
			readonly message: string;
			readonly serverNowIso: string;
			readonly maxSkewSec: number;
	  };

export const DEFAULT_MAX_CLOCK_SKEW_SEC = 300;
export const DEFAULT_NONCE_TTL_MS = 600_000;
export const DEFAULT_MAX_NONCE_ENTRIES = 100_000;
export const DEFAULT_MAX_SESSION_TOKEN_TTL_SEC = 24 * 60 * 60;
export const DGT1_TOKEN_PREFIX = "DGT1.";

const dgt1ClaimsSchema = z
	.object({
		sub: z.string().min(1).max(128),
		orgId: z.string().min(1).max(128),
		licenseId: z.string().min(1).max(128),
		deviceId: z.string().min(1).max(128),
		planTier: z.enum(["demo", "solo", "clinic_pro", "enterprise"]),
		dataResidency: z.enum(["standard", "rf_only"]),
		iat: z.number().int().positive(),
		exp: z.number().int().positive(),
		jti: z.string().min(8).max(128),
		kid: z.string().min(1).max(64).optional(),
		dailyCapMicroUsd: z.number().int().positive().optional(),
		monthlyCapMicroUsd: z.number().int().positive().optional(),
		rpmLimit: z.number().int().positive().optional(),
		tpmLimit: z.number().int().positive().optional(),
	})
	.strict();

export function buildAiGatewaySigningString(input: {
	readonly method: string;
	readonly path: string;
	readonly timestampSec: string | number;
	readonly nonce: string;
	readonly deviceId?: string | undefined;
	readonly bodyBuffer: Uint8Array;
}): string {
	const bodySha256Hex = createHash("sha256").update(input.bodyBuffer).digest("hex");
	if (input.deviceId && input.deviceId.trim().length > 0) {
		return `${input.method.toUpperCase()}\n${input.path}\n${String(input.timestampSec)}\n${input.nonce}\n${input.deviceId.trim()}\n${bodySha256Hex}`;
	}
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
	readonly deviceId?: string | undefined;
	readonly orgId?: string | undefined;
	readonly dataResidency?: ClinicDataResidencyPolicy | undefined;
}): Record<string, string> {
	const timestampSec =
		typeof input.timestampSec === "number"
			? Math.trunc(input.timestampSec)
			: Math.floor(Date.now() / 1000);
	const nonce = input.nonce ?? randomUUID();
	const deviceId = input.deviceId?.trim() || undefined;
	const canonical = buildAiGatewaySigningString({
		method: input.method,
		path: input.path,
		timestampSec,
		nonce,
		deviceId,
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
	if (deviceId) {
		headers["x-dente-device-id"] = deviceId;
	}
	if (input.orgId?.trim()) {
		headers["x-dente-org-id"] = input.orgId.trim();
	}
	if (input.dataResidency) {
		headers["x-dente-data-residency"] = input.dataResidency;
	}
	return headers;
}

export function signGatewaySessionToken(input: {
	readonly claims: Omit<GatewaySessionTokenClaims, "iat" | "exp" | "jti"> & {
		readonly iat?: number | undefined;
		readonly exp?: number | undefined;
		readonly jti?: string | undefined;
	};
	readonly privateKeyPem: string | KeyObject;
	readonly ttlSec?: number | undefined;
}): string {
	const iat = input.claims.iat ?? Math.floor(Date.now() / 1000);
	const ttlSec = Math.min(
		DEFAULT_MAX_SESSION_TOKEN_TTL_SEC,
		Math.max(60, Math.trunc(input.ttlSec ?? 3600)),
	);
	const fullClaims: GatewaySessionTokenClaims = {
		sub: input.claims.sub,
		orgId: input.claims.orgId,
		licenseId: input.claims.licenseId,
		deviceId: input.claims.deviceId,
		planTier: input.claims.planTier,
		dataResidency: input.claims.dataResidency,
		iat,
		exp: input.claims.exp ?? iat + ttlSec,
		jti: input.claims.jti ?? randomUUID(),
		...(input.claims.kid ? { kid: input.claims.kid } : {}),
		...(input.claims.dailyCapMicroUsd !== undefined ? { dailyCapMicroUsd: input.claims.dailyCapMicroUsd } : {}),
		...(input.claims.monthlyCapMicroUsd !== undefined ? { monthlyCapMicroUsd: input.claims.monthlyCapMicroUsd } : {}),
		...(input.claims.rpmLimit !== undefined ? { rpmLimit: input.claims.rpmLimit } : {}),
		...(input.claims.tpmLimit !== undefined ? { tpmLimit: input.claims.tpmLimit } : {}),
	};
	const payloadB64 = Buffer.from(JSON.stringify(fullClaims), "utf8").toString("base64url");
	const signingBytes = Buffer.from(`${DGT1_TOKEN_PREFIX}${payloadB64}`, "utf8");
	const sigB64 = signBytesEd25519(signingBytes, input.privateKeyPem).toString("base64url");
	return `${DGT1_TOKEN_PREFIX}${payloadB64}.${sigB64}`;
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
	private readonly sessionTokenKeyRing = new Map<string, KeyObject>();
	private readonly inMemoryRevocations = new BoundedTtlMap<string, RevocationEntry>({
		maxEntries: 25_000,
	});
	private readonly persistence: UsagePersistenceStore | undefined;
	private readonly seenNonces: BoundedTtlMap<string, true>;
	private readonly inFlightNonces: BoundedTtlMap<string, true>;
	private readonly maxClockSkewSec: number;
	private readonly maxSessionTokenTtlSec: number;
	private readonly nowFn: () => number;

	constructor(config: LicenseAuthGuardConfig = {}) {
		this.maxClockSkewSec = Math.max(10, config.maxClockSkewSec ?? DEFAULT_MAX_CLOCK_SKEW_SEC);
		this.maxSessionTokenTtlSec = Math.max(
			60,
			Math.min(DEFAULT_MAX_SESSION_TOKEN_TTL_SEC, config.maxSessionTokenTtlSec ?? DEFAULT_MAX_SESSION_TOKEN_TTL_SEC),
		);
		this.nowFn = config.nowFn ?? Date.now;
		this.persistence = config.persistence;
		this.seenNonces = new BoundedTtlMap<string, true>({
			maxEntries: config.maxNonceEntries ?? DEFAULT_MAX_NONCE_ENTRIES,
			ttlMs: config.nonceTtlMs ?? DEFAULT_NONCE_TTL_MS,
		});
		this.inFlightNonces = new BoundedTtlMap<string, true>({
			maxEntries: config.maxNonceEntries ?? DEFAULT_MAX_NONCE_ENTRIES,
			ttlMs: 30_000,
		});

		if (config.licenses) {
			for (const license of config.licenses) {
				this.registerLicense(license);
			}
		}
		if (config.sessionTokenPublicKeys) {
			for (const [kid, pem] of Object.entries(config.sessionTokenPublicKeys)) {
				this.registerSessionTokenPublicKey(kid, pem);
			}
		}
	}

	public registerLicense(license: RegisteredAiGatewayLicense): void {
		const keyObj = parseEd25519PublicKey(license.publicKeyPem);
		this.licenses.set(license.licenseId, { record: license, keyObj });
	}

	public registerSessionTokenPublicKey(kid: string, publicKeyPem: string): void {
		const keyObj = parseEd25519PublicKey(publicKeyPem);
		this.sessionTokenKeyRing.set(kid, keyObj);
	}

	public getLicense(licenseId: string): RegisteredAiGatewayLicense | undefined {
		return this.licenses.get(licenseId)?.record;
	}

	public getLicenseCount(): number {
		return this.licenses.size;
	}

	public getNonceCacheSize(): number {
		return this.seenNonces.size;
	}

	public releaseInFlightNonce(nonceKey: string | undefined): void {
		if (!nonceKey) return;
		this.inFlightNonces.delete(nonceKey);
	}

	public revoke(input: {
		readonly kind: RevocationKind;
		readonly value: string;
		readonly reason?: string | undefined;
		readonly ttlMs?: number | undefined;
	}): RevocationEntry {
		const nowMs = this.nowFn();
		if (this.persistence) {
			const persisted = this.persistence.addRevocation(input);
			this.inMemoryRevocations.set(`${persisted.kind}:${persisted.value}`, persisted, input.ttlMs);
			return persisted;
		}
		const entry: RevocationEntry = {
			kind: input.kind,
			value: input.value.trim(),
			reason: (input.reason ?? "revoked").slice(0, 256),
			revokedAtIso: new Date(nowMs).toISOString(),
			expiresAtMs:
				typeof input.ttlMs === "number" && input.ttlMs > 0 ? nowMs + Math.trunc(input.ttlMs) : null,
		};
		this.inMemoryRevocations.set(`${entry.kind}:${entry.value}`, entry, input.ttlMs);
		return entry;
	}

	public unrevoke(kind: RevocationKind, value: string): boolean {
		const key = `${kind}:${value.trim()}`;
		const memRemoved = this.inMemoryRevocations.delete(key);
		const dbRemoved = this.persistence ? this.persistence.removeRevocation(kind, value) : false;
		return memRemoved || dbRemoved;
	}

	public isRevoked(kind: RevocationKind, value: string | undefined | null): boolean {
		if (!value) return false;
		const trimmed = value.trim();
		if (!trimmed) return false;
		if (this.persistence?.isRevoked(kind, trimmed)) {
			return true;
		}
		return this.inMemoryRevocations.has(`${kind}:${trimmed}`);
	}

	public listRevocations(): readonly RevocationEntry[] {
		if (this.persistence) {
			return this.persistence.listRevocations();
		}
		return this.inMemoryRevocations.values();
	}

	public verifyBearerDgt1Token(rawToken: string): LicenseAuthVerificationResult {
		const nowMs = this.nowFn();
		const serverNowIso = new Date(nowMs).toISOString();
		const serverNowSec = Math.floor(nowMs / 1000);

		const fail = (
			statusCode: 401 | 403,
			code: LicenseAuthErrorCode,
			message: string,
		): LicenseAuthVerificationResult => ({
			ok: false,
			statusCode,
			code,
			message,
			serverNowIso,
			maxSkewSec: this.maxClockSkewSec,
		});

		if (!rawToken.startsWith(DGT1_TOKEN_PREFIX)) {
			return fail(401, "INVALID_SIGNATURE", "Unsupported gateway session token format.");
		}
		const rest = rawToken.slice(DGT1_TOKEN_PREFIX.length);
		const dotIdx = rest.indexOf(".");
		if (dotIdx <= 0 || dotIdx === rest.length - 1 || rest.indexOf(".", dotIdx + 1) !== -1) {
			return fail(401, "INVALID_SIGNATURE", "Malformed DGT1 session token.");
		}
		const payloadB64 = rest.slice(0, dotIdx);
		const sigB64 = rest.slice(dotIdx + 1);
		if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
			return fail(401, "INVALID_SIGNATURE", "Malformed base64url encoding in DGT1 token.");
		}

		let parsedClaimsRaw: unknown;
		try {
			parsedClaimsRaw = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
		} catch {
			return fail(401, "INVALID_SIGNATURE", "Invalid JSON payload in DGT1 token.");
		}

		const parsed = dgt1ClaimsSchema.safeParse(parsedClaimsRaw);
		if (!parsed.success) {
			return fail(401, "INVALID_SIGNATURE", "DGT1 token claims failed validation.");
		}
		const claims = parsed.data;

		const candidateKeys: KeyObject[] = [];
		if (claims.kid) {
			const kidKey = this.sessionTokenKeyRing.get(claims.kid);
			if (kidKey) candidateKeys.push(kidKey);
		} else {
			for (const keyObj of this.sessionTokenKeyRing.values()) {
				candidateKeys.push(keyObj);
			}
		}
		const registeredLicense = this.licenses.get(claims.licenseId);
		if (candidateKeys.length === 0) {
			return fail(401, "LICENSE_UNKNOWN", "No trusted signing key found for DGT1 token.");
		}

		const signingBytes = Buffer.from(`${DGT1_TOKEN_PREFIX}${payloadB64}`, "utf8");
		const sigBuf = Buffer.from(sigB64, "base64url");
		const sigValid = candidateKeys.some((keyObj) => verifyBytesEd25519(signingBytes, sigBuf, keyObj));
		if (!sigValid) {
			return fail(401, "INVALID_SIGNATURE", "DGT1 session token signature verification failed.");
		}

		if (claims.exp - claims.iat > this.maxSessionTokenTtlSec || claims.exp <= claims.iat) {
			return fail(401, "TOKEN_EXPIRED", "DGT1 token lifetime exceeds allowed maximum.");
		}
		if (claims.iat - this.maxClockSkewSec > serverNowSec) {
			return fail(401, "CLOCK_SKEW_EXCEEDED", "DGT1 token issued in the future beyond clock skew tolerance.");
		}
		if (claims.exp < serverNowSec) {
			return fail(401, "TOKEN_EXPIRED", "DGT1 session token has expired.");
		}

		if (this.isRevoked("jti", claims.jti)) {
			return fail(403, "TOKEN_REVOKED", "DGT1 session token has been revoked.");
		}
		if (this.isRevoked("license", claims.licenseId)) {
			return fail(403, "TOKEN_REVOKED", "Clinic license has been revoked.");
		}
		if (this.isRevoked("device", claims.deviceId)) {
			return fail(403, "DEVICE_REVOKED", "Device has been revoked.");
		}

		if (registeredLicense && registeredLicense.record.active === false) {
			return fail(403, "TOKEN_REVOKED", "Clinic license is inactive.");
		}
		if (
			registeredLicense?.record.orgId &&
			claims.orgId !== registeredLicense.record.orgId
		) {
			return fail(403, "ORG_MISMATCH", "DGT1 token organization does not match registered license.");
		}
		const normalizedClaimDeviceId = claims.deviceId.trim();
		if (
			registeredLicense?.record.allowedDeviceIds &&
			registeredLicense.record.allowedDeviceIds.length > 0 &&
			(!normalizedClaimDeviceId ||
				!registeredLicense.record.allowedDeviceIds.includes(normalizedClaimDeviceId))
		) {
			return fail(403, "DEVICE_NOT_ALLOWED", "Device is not authorized for this license.");
		}

		const resolvedOrgId = registeredLicense?.record.orgId ?? claims.orgId;
		const license: RegisteredAiGatewayLicense = registeredLicense
			? {
					...registeredLicense.record,
					orgId: resolvedOrgId,
					dataResidency:
						registeredLicense.record.dataResidency === "rf_only" || claims.dataResidency === "rf_only"
							? "rf_only"
							: "standard",
			  }
			: {
					licenseId: claims.licenseId,
					orgId: resolvedOrgId,
					publicKeyPem: "",
					planTier: claims.planTier,
					dataResidency: claims.dataResidency,
					dailyCapMicroUsd: claims.dailyCapMicroUsd,
					monthlyCapMicroUsd: claims.monthlyCapMicroUsd,
					rpmLimit: claims.rpmLimit,
					tpmLimit: claims.tpmLimit,
					active: true,
			  };

		return {
			ok: true,
			authMode: "dgt1_token",
			license,
			orgId: resolvedOrgId,
			deviceId: normalizedClaimDeviceId,
			nonce: claims.jti,
			jti: claims.jti,
			clientTimestampSec: claims.iat,
			serverNowIso,
		};
	}

	public verifyRequestPreBody(headers: IncomingHttpHeaders):
		| { readonly ok: true; readonly authMode: "dgt1_token"; readonly verified: Extract<LicenseAuthVerificationResult, { readonly ok: true }> }
		| { readonly ok: true; readonly authMode: "ed25519_headers"; readonly inFlightNonceKey: string }
		| Extract<LicenseAuthVerificationResult, { readonly ok: false }> {
		const authHeader = readSingleHeader(headers, "authorization");
		if (authHeader && authHeader.startsWith("Bearer ")) {
			const token = authHeader.slice(7).trim();
			if (token.startsWith(DGT1_TOKEN_PREFIX)) {
				const res = this.verifyBearerDgt1Token(token);
				if (!res.ok) return res;
				return { ok: true, authMode: "dgt1_token", verified: res };
			}
		}

		const nowMs = this.nowFn();
		const serverNowIso = new Date(nowMs).toISOString();
		const serverNowSec = Math.floor(nowMs / 1000);

		const licenseId = readSingleHeader(headers, "x-dente-license-id");
		const timestampRaw = readSingleHeader(headers, "x-dente-timestamp");
		const nonce = readSingleHeader(headers, "x-dente-nonce");
		const signatureRaw = readSingleHeader(headers, "x-dente-signature");
		const deviceId = readSingleHeader(headers, "x-dente-device-id") ?? undefined;

		if (!licenseId || !timestampRaw || !nonce || !signatureRaw) {
			return {
				ok: false,
				statusCode: 401,
				code: "MISSING_AUTH_HEADERS",
				message:
					"Missing required gateway authentication (Bearer DGT1 token or Ed25519 signature headers).",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		if (this.isRevoked("license", licenseId)) {
			return {
				ok: false,
				statusCode: 403,
				code: "TOKEN_REVOKED",
				message: "Clinic license has been revoked.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}
		if (this.isRevoked("device", deviceId ?? "default")) {
			return {
				ok: false,
				statusCode: 403,
				code: "DEVICE_REVOKED",
				message: "Device has been revoked.",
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

		if (
			registered.record.allowedDeviceIds &&
			registered.record.allowedDeviceIds.length > 0 &&
			(!deviceId || !registered.record.allowedDeviceIds.includes(deviceId))
		) {
			return {
				ok: false,
				statusCode: 403,
				code: "DEVICE_NOT_ALLOWED",
				message: "Device is not authorized for this license.",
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
		if (this.seenNonces.has(nonceCacheKey) || this.inFlightNonces.has(nonceCacheKey)) {
			return {
				ok: false,
				statusCode: 401,
				code: "NONCE_REPLAYED",
				message: "Request nonce has already been used within the replay window.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		// Atomically reserve nonce BEFORE async body read to close concurrent TOCTOU replay.
		// Callers MUST release inFlightNonceKey in a finally block after verifyRequest finishes.
		this.inFlightNonces.set(nonceCacheKey, true);
		return { ok: true, authMode: "ed25519_headers", inFlightNonceKey: nonceCacheKey };
	}

	public verifyRequest(input: {
		readonly method: string;
		readonly path: string;
		readonly headers: IncomingHttpHeaders;
		readonly bodyBuffer: Uint8Array;
		readonly reservedInFlightNonceKey?: string | undefined;
	}): LicenseAuthVerificationResult {
		const authHeader = readSingleHeader(input.headers, "authorization");
		if (authHeader && authHeader.startsWith("Bearer ")) {
			const token = authHeader.slice(7).trim();
			if (token.startsWith(DGT1_TOKEN_PREFIX)) {
				return this.verifyBearerDgt1Token(token);
			}
		}

		const nowMs = this.nowFn();
		const serverNowIso = new Date(nowMs).toISOString();
		const serverNowSec = Math.floor(nowMs / 1000);

		const licenseId = readSingleHeader(input.headers, "x-dente-license-id");
		const timestampRaw = readSingleHeader(input.headers, "x-dente-timestamp");
		const nonce = readSingleHeader(input.headers, "x-dente-nonce");
		const signatureRaw = readSingleHeader(input.headers, "x-dente-signature");
		const deviceId = readSingleHeader(input.headers, "x-dente-device-id") ?? undefined;

		if (!licenseId || !timestampRaw || !nonce || !signatureRaw) {
			return {
				ok: false,
				statusCode: 401,
				code: "MISSING_AUTH_HEADERS",
				message:
					"Missing required gateway authentication (Bearer DGT1 token or Ed25519 signature headers).",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}

		if (this.isRevoked("license", licenseId)) {
			return {
				ok: false,
				statusCode: 403,
				code: "TOKEN_REVOKED",
				message: "Clinic license has been revoked.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}
		if (this.isRevoked("device", deviceId ?? "default")) {
			return {
				ok: false,
				statusCode: 403,
				code: "DEVICE_REVOKED",
				message: "Device has been revoked.",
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

		if (
			registered.record.allowedDeviceIds &&
			registered.record.allowedDeviceIds.length > 0 &&
			(!deviceId || !registered.record.allowedDeviceIds.includes(deviceId))
		) {
			return {
				ok: false,
				statusCode: 403,
				code: "DEVICE_NOT_ALLOWED",
				message: "Device is not authorized for this license.",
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
		const isSelfReserved = input.reservedInFlightNonceKey === nonceCacheKey;
		if (
			this.seenNonces.has(nonceCacheKey) ||
			(!isSelfReserved && this.inFlightNonces.has(nonceCacheKey))
		) {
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
			deviceId,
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

		this.inFlightNonces.delete(nonceCacheKey);
		this.seenNonces.set(nonceCacheKey, true);
		return {
			ok: true,
			authMode: "ed25519_headers",
			license: registered.record,
			orgId: registered.record.orgId ?? licenseId,
			deviceId: deviceId ?? "default",
			nonce,
			clientTimestampSec: clientTsSec,
			serverNowIso,
		};
	}

	public verifyWsAuthFrame(
		frame: unknown,
		path: string,
	): LicenseAuthVerificationResult {
		const nowMs = this.nowFn();
		const serverNowIso = new Date(nowMs).toISOString();
		if (!frame || typeof frame !== "object") {
			return {
				ok: false,
				statusCode: 401,
				code: "MISSING_AUTH_HEADERS",
				message: "Invalid live audio auth frame.",
				serverNowIso,
				maxSkewSec: this.maxClockSkewSec,
			};
		}
		const token = Reflect.get(frame, "token");
		if (typeof token === "string" && token.trim().startsWith(DGT1_TOKEN_PREFIX)) {
			return this.verifyBearerDgt1Token(token.trim());
		}
		const headers: IncomingHttpHeaders = {};
		const licenseId = Reflect.get(frame, "licenseId");
		const timestamp = Reflect.get(frame, "timestamp");
		const nonce = Reflect.get(frame, "nonce");
		const signature = Reflect.get(frame, "signature");
		const deviceId = Reflect.get(frame, "deviceId");
		if (typeof licenseId === "string") headers["x-dente-license-id"] = licenseId;
		if (typeof timestamp === "string" || typeof timestamp === "number") {
			headers["x-dente-timestamp"] = String(timestamp);
		}
		if (typeof nonce === "string") headers["x-dente-nonce"] = nonce;
		if (typeof signature === "string") headers["x-dente-signature"] = signature;
		if (typeof deviceId === "string") headers["x-dente-device-id"] = deviceId;
		return this.verifyRequest({
			method: "GET",
			path,
			headers,
			bodyBuffer: Buffer.alloc(0),
		});
	}
}
