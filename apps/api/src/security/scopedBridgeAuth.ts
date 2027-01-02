import type { FastifyRequest } from "fastify";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";
import { headerValue } from "./identityModules/tokenSignerAndVerifier.js";
import { CLINIC_TOKEN_HEADER } from "./identityModules/identityTypes.js";
import { verifyTokenWithKeyRing } from "./keyRing.js";
import { looksLikeDemoToken } from "./identityModules/tokenSignerAndVerifier.js";

const logger = createApiLogger("scopedBridgeAuth");

export interface ClinicBridgeAuthConfig {
	readonly secretEnvVar: string;
	readonly secretHeaderName: string;
	readonly allowedScopes: readonly string[];
	readonly allowPairedDeviceClaim?: boolean | undefined;
	readonly allowNodeIdClaim?: boolean | undefined;
	readonly denyPairedRoleForNodeId?: boolean | undefined;
	readonly secretErrorCode: string;
	readonly secretErrorMessage: string;
	readonly claimErrorCode: string;
	readonly claimErrorMessage: string;
}

export type ClinicBridgeAuthResult =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly statusCode: 401;
			readonly error: string;
			readonly message: string;
	  };

function extractClinicToken(request: FastifyRequest): string | null {
	const explicit = headerValue(request, CLINIC_TOKEN_HEADER);
	if (explicit) return explicit;
	const authHeader = headerValue(request, "authorization");
	if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
		return authHeader.slice(7).trim() || null;
	}
	return null;
}

function hasNonEmptyStringClaim(
	payload: Record<string, unknown>,
	key: string,
): boolean {
	const value = Reflect.get(payload, key);
	return typeof value === "string" && value.trim().length > 0;
}

/**
 * Hardens `allowClinicTokenWithoutStaff: true` machine/device bridge routes.
 *
 * - `staff_token` / `admin_secret` requests pass through (already RBAC-checked by `routeFactories`).
 * - `clinic_token` requests:
 *   1. If `config.secretEnvVar` is configured, fail closed unless `config.secretHeaderName` matches
 *      via constant-time comparison.
 *   2. Reject non-clinic tokens (`role`, `kind`, `type`, or `userId` claims mismatch).
 *   3. Reject explicit `tokenScope` values outside `config.allowedScopes` (even if `pairedDevice` or `nodeId` exists).
 *   4. Otherwise allow only when `tokenScope` matches `config.allowedScopes`, OR (when enabled)
 *      `pairedDevice` is non-empty (`allowPairedDeviceClaim !== false`), OR `nodeId` is non-empty
 *      (`allowNodeIdClaim === true` and not an auto-joined user tablet carrying `pairedRole` unless opted out).
 */
export function verifyClinicBridgeAccess(
	request: FastifyRequest,
	principal: {
		readonly authMode: string;
		readonly organizationId: string;
	},
	config: ClinicBridgeAuthConfig,
): ClinicBridgeAuthResult {
	if (principal.authMode !== "clinic_token") {
		return { ok: true };
	}

	const configuredSecret = process.env[config.secretEnvVar]?.trim();
	if (configuredSecret && configuredSecret.length > 0) {
		const providedSecret = headerValue(request, config.secretHeaderName);
		if (!timingSafeSecretEqual(providedSecret, configuredSecret)) {
			return {
				ok: false,
				statusCode: 401,
				error: config.secretErrorCode,
				message: config.secretErrorMessage,
			};
		}
		return { ok: true };
	}

	const rawToken = extractClinicToken(request);
	if (!rawToken || looksLikeDemoToken(rawToken)) {
		return {
			ok: false,
			statusCode: 401,
			error: config.claimErrorCode,
			message: config.claimErrorMessage,
		};
	}

	let payload: Record<string, unknown> | null = null;
	try {
		payload = verifyTokenWithKeyRing(rawToken);
	} catch (err: unknown) {
		const meta = { err: safeLogError(err) };
		if (request.log?.debug) {
			request.log.debug(meta, "[scopedBridgeAuth] Failed to verify clinic bridge token");
		} else {
			logger.debug(meta, "[scopedBridgeAuth] Failed to verify clinic bridge token");
		}
		payload = null;
	}
	if (!payload) {
		return {
			ok: false,
			statusCode: 401,
			error: config.claimErrorCode,
			message: config.claimErrorMessage,
		};
	}

	const tokenOrgId = Reflect.get(payload, "organizationId");
	if (typeof tokenOrgId !== "string" || tokenOrgId.trim() !== principal.organizationId) {
		return {
			ok: false,
			statusCode: 401,
			error: config.claimErrorCode,
			message: config.claimErrorMessage,
		};
	}

	const tokenRole = Reflect.get(payload, "role");
	const tokenKind = Reflect.get(payload, "kind");
	const tokenType = Reflect.get(payload, "type");
	const tokenUserId = Reflect.get(payload, "userId");
	if (
		(tokenRole !== undefined && (typeof tokenRole !== "string" || tokenRole.trim() !== "clinic")) ||
		(tokenKind !== undefined && (typeof tokenKind !== "string" || tokenKind.trim() !== "clinic")) ||
		(tokenType !== undefined && (typeof tokenType !== "string" || tokenType.trim() !== "clinic")) ||
		tokenUserId !== undefined
	) {
		return {
			ok: false,
			statusCode: 401,
			error: config.claimErrorCode,
			message: config.claimErrorMessage,
		};
	}

	const hasExplicitScope =
		Object.prototype.hasOwnProperty.call(payload, "tokenScope") &&
		Reflect.get(payload, "tokenScope") !== undefined;
	const tokenScope = Reflect.get(payload, "tokenScope");
	const hasAllowedScope =
		typeof tokenScope === "string" && config.allowedScopes.includes(tokenScope.trim());
	if (hasExplicitScope && !hasAllowedScope) {
		return {
			ok: false,
			statusCode: 401,
			error: config.claimErrorCode,
			message: config.claimErrorMessage,
		};
	}

	const hasPairedDevice =
		config.allowPairedDeviceClaim !== false && hasNonEmptyStringClaim(payload, "pairedDevice");
	const hasPairedRole = hasNonEmptyStringClaim(payload, "pairedRole");
	const hasNodeId =
		config.allowNodeIdClaim === true &&
		hasNonEmptyStringClaim(payload, "nodeId") &&
		(config.denyPairedRoleForNodeId === false || !hasPairedRole);

	if (hasAllowedScope || hasPairedDevice || hasNodeId) {
		return { ok: true };
	}

	return {
		ok: false,
		statusCode: 401,
		error: config.claimErrorCode,
		message: config.claimErrorMessage,
	};
}
