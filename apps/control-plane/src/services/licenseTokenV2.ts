/**
 * Ed25519 Offline-Verifiable LicenseTokenV2 (`DENTE2.<payloadB64>.<sigB64>`).
 * Supports key rotation via `kid` + KeyRing, humane 14-day grace period (MINE-22),
 * signed `monthlyAiTokenQuota`, and 323-FZ / 8e guarantee that clinical reads,
 * printing, fiscal cashbox, and DENTETB2 exports are NEVER locked on expiry.
 */

import {
	createPrivateKey,
	createPublicKey,
	sign,
	verify,
	type KeyObject,
} from "node:crypto";
import { z } from "zod";
import {
	createControlPlaneLogger,
	LicenseFeatureFlagSchema,
	SaasPlanCodeSchema,
	type ControlPlaneLogger,
	type Ed25519SaasLicenseClaims,
	type Ed25519SaasLicenseClaimsV1,
	type Ed25519SaasLicenseClaimsV2,
	type LicenseFeatureFlag,
	type SaasPlanCode,
} from "../types/controlPlaneTypes.js";

export const LICENSE_GRACE_PERIOD_DAYS = 14;
export const DEFAULT_LICENSE_KEY_ID = "dente-cp-ed25519-v1";
const ED25519_SIGNATURE_BYTES = 64;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface PlanEntitlements {
	readonly features: readonly LicenseFeatureFlag[];
	readonly monthlyAiTokenQuota: number;
}

const PLAN_ENTITLEMENTS: Readonly<Record<SaasPlanCode, PlanEntitlements>> = {
	solo: {
		features: ["ai_cloud"],
		monthlyAiTokenQuota: 1_000_000,
	},
	clinic: {
		features: ["ai_cloud", "revenue_autopilot", "whitelabel_pwa"],
		monthlyAiTokenQuota: 5_000_000,
	},
	network: {
		features: ["ai_cloud", "revenue_autopilot", "multi_branch", "whitelabel_pwa"],
		monthlyAiTokenQuota: 25_000_000,
	},
};

export function getPlanEntitlements(planCode: SaasPlanCode): PlanEntitlements {
	const entry = PLAN_ENTITLEMENTS[planCode];
	return {
		features: [...entry.features],
		monthlyAiTokenQuota: entry.monthlyAiTokenQuota,
	};
}

export function computeGraceUntilIso(
	expiresAtIso: string,
	graceDays = LICENSE_GRACE_PERIOD_DAYS,
): string {
	const expiresMs = Date.parse(expiresAtIso);
	if (!Number.isFinite(expiresMs)) {
		throw new Error(`Invalid expiresAt ISO timestamp: ${expiresAtIso}`);
	}
	return new Date(expiresMs + graceDays * MS_PER_DAY).toISOString();
}

const licenseClaimsV1Schema = z.object({
	tenantId: z.string().min(1),
	orderId: z.string().min(1),
	clinicName: z.string().min(1),
	inn: z.string().min(1),
	planCode: SaasPlanCodeSchema,
	chairsLimit: z.number().int().min(1),
	issuedAt: z.string().datetime(),
	expiresAt: z.string().datetime(),
}).strict();

const licenseClaimsV2Schema = z.object({
	schemaVersion: z.literal(2),
	kid: z.string().min(1).max(64),
	tenantId: z.string().min(1),
	orderId: z.string().min(1),
	clinicName: z.string().min(1),
	inn: z.string().min(1),
	planCode: SaasPlanCodeSchema,
	chairsLimit: z.number().int().min(1),
	issuedAt: z.string().datetime(),
	expiresAt: z.string().datetime(),
	graceUntil: z.string().datetime(),
	features: z.array(LicenseFeatureFlagSchema),
	monthlyAiTokenQuota: z.number().int().nonnegative(),
}).strict();

export type Ed25519PublicKeySource =
	| string
	| KeyObject
	| Readonly<Record<string, string | KeyObject>>;

function toPrivateKeyObject(privateKey: string | KeyObject): KeyObject {
	return typeof privateKey === "string"
		? createPrivateKey({ key: privateKey, format: "pem" })
		: privateKey;
}

function toPublicKeyObject(publicKey: string | KeyObject): KeyObject {
	return typeof publicKey === "string"
		? createPublicKey({ key: publicKey, format: "pem" })
		: publicKey;
}

function isKeyObject(value: unknown): value is KeyObject {
	return typeof value === "object" && value !== null && "asymmetricKeyType" in value;
}

function resolvePublicKeyForKid(
	source: Ed25519PublicKeySource,
	kid: string | undefined,
): KeyObject | null {
	if (!kid || !kid.trim()) {
		return null;
	}
	if (typeof source === "string" || isKeyObject(source)) {
		return toPublicKeyObject(source);
	}
	if (!Object.prototype.hasOwnProperty.call(source, kid)) {
		return null;
	}
	const candidate = source[kid];
	if (!candidate) {
		return null;
	}
	return toPublicKeyObject(candidate);
}

function verifyEd25519Signature(
	payloadBytes: Uint8Array,
	sigBytes: Uint8Array,
	publicKey: KeyObject,
	logger: ControlPlaneLogger,
): boolean {
	if (sigBytes.byteLength !== ED25519_SIGNATURE_BYTES) {
		return false;
	}
	try {
		return verify(null, payloadBytes, publicKey, sigBytes);
	} catch (err) {
		logger.warn(
			{ err: err instanceof Error ? err.message : String(err) },
			"Ed25519 signature verification failed",
		);
		return false;
	}
}

export function issueLicenseTokenV2(
	claims: Ed25519SaasLicenseClaimsV2,
	privateKey: string | KeyObject,
): string {
	const validated = licenseClaimsV2Schema.parse(claims);
	const payloadB64 = Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
	const sig = sign(null, Buffer.from(payloadB64, "utf8"), toPrivateKeyObject(privateKey));
	return `DENTE2.${payloadB64}.${sig.toString("base64url")}`;
}

export function issueLicenseTokenV1Legacy(
	claims: Ed25519SaasLicenseClaimsV1,
	privateKey: string | KeyObject,
): string {
	const validated = licenseClaimsV1Schema.parse(claims);
	const payloadB64 = Buffer.from(JSON.stringify(validated), "utf8").toString("base64url");
	const sig = sign(null, Buffer.from(payloadB64, "utf8"), toPrivateKeyObject(privateKey));
	return `DENTE1.${payloadB64}.${sig.toString("base64url")}`;
}

export type LicenseLifecycleStatus = "active" | "grace" | "expired";

export type VerifyLicenseTokenV2Result =
	| {
			readonly ok: true;
			readonly claims: Ed25519SaasLicenseClaimsV2;
			readonly status: LicenseLifecycleStatus;
			readonly cloudAiAllowed: boolean;
			/** 323-FZ / Mandate 8e invariant: clinical reads, printing, cashbox & DENTETB2 export are NEVER blocked. */
			readonly readExportAlwaysAllowed: true;
	  }
	| {
			readonly ok: false;
			readonly reason:
				| "MALFORMED_TOKEN"
				| "UNKNOWN_KEY_ID"
				| "INVALID_SIGNATURE"
				| "INVALID_CLAIMS";
	  };

export function verifyLicenseTokenV2(
	token: string,
	publicKeyOrKeyRing: Ed25519PublicKeySource,
	options?: {
		readonly now?: Date | undefined;
		readonly logger?: ControlPlaneLogger | undefined;
	},
): VerifyLicenseTokenV2Result {
	const logger = options?.logger ?? createControlPlaneLogger(true);
	const parts = token.split(".");
	if (parts.length !== 3 || parts[0] !== "DENTE2") {
		return { ok: false, reason: "MALFORMED_TOKEN" };
	}
	const payloadB64 = parts[1];
	const sigB64 = parts[2];
	if (!payloadB64 || !sigB64 || !/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
		return { ok: false, reason: "MALFORMED_TOKEN" };
	}

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
	} catch (err) {
		logger.warn(
			{ err: err instanceof Error ? err.message : String(err) },
			"Failed to decode LicenseTokenV2 JSON payload",
		);
		return { ok: false, reason: "INVALID_CLAIMS" };
	}

	const parsedClaims = licenseClaimsV2Schema.safeParse(parsedJson);
	if (!parsedClaims.success) {
		return { ok: false, reason: "INVALID_CLAIMS" };
	}

	const pubKey = resolvePublicKeyForKid(publicKeyOrKeyRing, parsedClaims.data.kid);
	if (!pubKey) {
		return { ok: false, reason: "UNKNOWN_KEY_ID" };
	}

	const sigValid = verifyEd25519Signature(
		Buffer.from(payloadB64, "utf8"),
		Buffer.from(sigB64, "base64url"),
		pubKey,
		logger,
	);
	if (!sigValid) {
		return { ok: false, reason: "INVALID_SIGNATURE" };
	}

	const nowMs = (options?.now ?? new Date()).getTime();
	const issuedMs = Date.parse(parsedClaims.data.issuedAt);
	const expiresMs = Date.parse(parsedClaims.data.expiresAt);
	const graceMs = Date.parse(parsedClaims.data.graceUntil);
	if (
		!Number.isFinite(issuedMs) ||
		!Number.isFinite(expiresMs) ||
		!Number.isFinite(graceMs) ||
		issuedMs > expiresMs ||
		expiresMs > graceMs
	) {
		return { ok: false, reason: "INVALID_CLAIMS" };
	}
	let status: LicenseLifecycleStatus;
	if (nowMs <= expiresMs) {
		status = "active";
	} else if (nowMs <= graceMs) {
		status = "grace";
	} else {
		status = "expired";
	}

	return {
		ok: true,
		claims: parsedClaims.data,
		status,
		cloudAiAllowed: status !== "expired" && parsedClaims.data.features.includes("ai_cloud"),
		readExportAlwaysAllowed: true,
	};
}

/**
 * Verifies both `DENTE2.` (preferred) and legacy `DENTE1.` tokens offline.
 */
export function verifyEd25519SaasLicenseAny(
	token: string,
	publicKeyOrKeyRing: Ed25519PublicKeySource,
	options?: {
		readonly now?: Date | undefined;
		readonly logger?: ControlPlaneLogger | undefined;
		/** Defaults to false to preserve 323-FZ / Mandate 8e clinical read & export access after expiry. */
		readonly rejectExpired?: boolean | undefined;
	},
): Ed25519SaasLicenseClaims | null {
	if (token.startsWith("DENTE2.")) {
		const res = verifyLicenseTokenV2(token, publicKeyOrKeyRing, options);
		if (!res.ok) return null;
		if (options?.rejectExpired === true && res.status === "expired") return null;
		return res.claims;
	}
	if (!token.startsWith("DENTE1.")) {
		return null;
	}
	const logger = options?.logger ?? createControlPlaneLogger(true);
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	const payloadB64 = parts[1];
	const sigB64 = parts[2];
	if (!payloadB64 || !sigB64 || !/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
		return null;
	}
	if (typeof publicKeyOrKeyRing !== "string" && !isKeyObject(publicKeyOrKeyRing)) {
		return null;
	}
	const sigValid = verifyEd25519Signature(
		Buffer.from(payloadB64, "utf8"),
		Buffer.from(sigB64, "base64url"),
		toPublicKeyObject(publicKeyOrKeyRing),
		logger,
	);
	if (!sigValid) return null;

	try {
		const raw: unknown = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
		const parsed = licenseClaimsV1Schema.safeParse(raw);
		if (!parsed.success) return null;
		const issuedMs = Date.parse(parsed.data.issuedAt);
		const expiresMs = Date.parse(parsed.data.expiresAt);
		if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || issuedMs > expiresMs) {
			return null;
		}
		if (options?.rejectExpired === true) {
			const nowMs = (options.now ?? new Date()).getTime();
			if (nowMs > expiresMs) return null;
		}
		return parsed.data;
	} catch (err) {
		logger.warn(
			{ err: err instanceof Error ? err.message : String(err) },
			"Failed to parse legacy DENTE1 license claims",
		);
		return null;
	}
}
