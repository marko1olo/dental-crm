import type { FastifyRequest } from "fastify";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";
import { headerValue } from "./identityModules/tokenSignerAndVerifier.js";
import { CLINIC_TOKEN_HEADER } from "./identityModules/identityTypes.js";
import { verifyTokenWithKeyRing } from "./keyRing.js";
import { looksLikeDemoToken } from "./identityModules/tokenSignerAndVerifier.js";

export interface ClinicBridgeAuthConfig {
	readonly secretEnvVar: string;
	readonly secretHeaderName: string;
	readonly allowedScopes: readonly string[];
	readonly allowNodeIdClaim?: boolean | undefined;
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
 *   2. Otherwise, fail closed unless the verified signed clinic token belongs to `organizationId`
 *      and carries a non-empty `pairedDevice` claim (or an allowed `tokenScope`, or `nodeId` when
 *      explicitly enabled for PBX/mesh bridges). Bare kiosk tokens (`{ organizationId }`) are rejected.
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
	} catch {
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

	const hasPairedDevice = hasNonEmptyStringClaim(payload, "pairedDevice");
	const hasNodeId =
		config.allowNodeIdClaim === true && hasNonEmptyStringClaim(payload, "nodeId");
	const tokenScope = Reflect.get(payload, "tokenScope");
	const hasAllowedScope =
		typeof tokenScope === "string" && config.allowedScopes.includes(tokenScope.trim());

	if (hasPairedDevice || hasNodeId || hasAllowedScope) {
		return { ok: true };
	}

	return {
		ok: false,
		statusCode: 401,
		error: config.claimErrorCode,
		message: config.claimErrorMessage,
	};
}
