import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { listActiveOrganizationIds } from "../db/tenantIterator.js";
import { isStrictlyLoopbackRequest } from "../routes/auth/recoveryHelpers.js";
import { timingSafeSecretEqual } from "../utils/timingSafeSecretEqual.js";

/**
 * Minimal fail-closed loopback machine auth for Desktop backup daemon
 * (`DENTE_VAULT_SERVICE_TOKEN` -> scope `internal_backup_vault`).
 *
 * Never grants `owner` privileges across the API and never accepts
 * `x-organization-id` / `x-dente-organization-id` to pick or switch tenants.
 */

export const VAULT_SERVICE_TOKEN_ENV = "DENTE_VAULT_SERVICE_TOKEN";
export const VAULT_ORGANIZATION_ID_ENV = "DENTE_VAULT_ORGANIZATION_ID";
export const VAULT_LOOPBACK_SCOPE = "internal_backup_vault";
export const MIN_VAULT_SERVICE_TOKEN_LENGTH = 24;

const ALLOWED_VAULT_PERMISSIONS: ReadonlySet<string> = new Set([
	"settings.read",
	"settings.write",
]);

function readBearerToken(request: FastifyRequest): string | null {
	const raw = request.headers.authorization;
	if (typeof raw !== "string") return null;
	const match = raw.match(/^Bearer\s+(.+)$/i);
	const token = match?.[1]?.trim() ?? "";
	return token.length > 0 ? token : null;
}

function readCandidateOrgHeaders(request: FastifyRequest): {
	readonly invalid: boolean;
	readonly values: readonly string[];
} {
	const values: string[] = [];
	for (const headerName of ["x-organization-id", "x-dente-organization-id"] as const) {
		const raw = request.headers[headerName];
		if (raw === undefined) continue;
		if (Array.isArray(raw)) {
			return { invalid: true, values: [] };
		}
		const trimmed = raw.trim();
		if (trimmed.length > 0) {
			values.push(trimmed);
		}
	}
	return { invalid: false, values };
}

export function isVaultServiceTokenMatch(request: FastifyRequest): boolean {
	const configured = process.env[VAULT_SERVICE_TOKEN_ENV]?.trim() ?? "";
	if (configured.length < MIN_VAULT_SERVICE_TOKEN_LENGTH) {
		return false;
	}
	const provided = readBearerToken(request);
	if (!provided) return false;
	return timingSafeSecretEqual(provided, configured);
}

export type VaultLoopbackResolution =
	| {
			readonly matched: false;
	  }
	| {
			readonly matched: true;
			readonly ok: true;
			readonly organizationId: string;
			readonly scope: typeof VAULT_LOOPBACK_SCOPE;
	  }
	| {
			readonly matched: true;
			readonly ok: false;
			readonly statusCode: 403 | 409 | 503;
			readonly error: string;
			readonly message: string;
	  };

export function isAllowedVaultLoopbackPermission(
	permission: string | { readonly anyOf: readonly string[] } | { readonly customCheck: unknown },
): boolean {
	return typeof permission === "string" && ALLOWED_VAULT_PERMISSIONS.has(permission);
}

/**
 * Checks whether the request presents the configured `DENTE_VAULT_SERVICE_TOKEN`.
 * - Returns `{ matched: false }` when the header does not carry the configured vault token
 *   (so regular staff/clinic auth proceeds untouched).
 * - When the token matches, strictly enforces loopback-only socket (no proxy headers)
 *   and pins tenant strictly to `DENTE_VAULT_ORGANIZATION_ID` or the sole active organization.
 */
export async function resolveInternalBackupVaultLoopback(
	request: FastifyRequest,
): Promise<VaultLoopbackResolution> {
	if (!isVaultServiceTokenMatch(request)) {
		return { matched: false };
	}

	if (!isStrictlyLoopbackRequest(request)) {
		return {
			matched: true,
			ok: false,
			statusCode: 403,
			error: "VAULT_LOOPBACK_ONLY",
			message:
				"Системный токен резервного копирования принимается только с локального компьютера (loopback).",
		};
	}

	const headerCheck = readCandidateOrgHeaders(request);
	if (headerCheck.invalid) {
		return {
			matched: true,
			ok: false,
			statusCode: 403,
			error: "VAULT_ORG_HEADER_INVALID",
			message: "Недопустимый заголовок организации для локальной службы резервного копирования.",
		};
	}

	let resolvedOrgId: string;
	const pinnedRaw = process.env[VAULT_ORGANIZATION_ID_ENV]?.trim() ?? "";
	if (pinnedRaw) {
		const parsed = z.string().uuid().safeParse(pinnedRaw);
		if (!parsed.success) {
			return {
				matched: true,
				ok: false,
				statusCode: 503,
				error: "VAULT_ORG_MISCONFIGURED",
				message: "Некорректный идентификатор организации в настройке локальной службы резервного копирования.",
			};
		}
		resolvedOrgId = parsed.data;
	} else {
		const activeIds = await listActiveOrganizationIds(2);
		const singleOrgId = activeIds.length === 1 ? activeIds[0] : undefined;
		if (singleOrgId) {
			resolvedOrgId = singleOrgId;
		} else if (activeIds.length === 0) {
			return {
				matched: true,
				ok: false,
				statusCode: 503,
				error: "NO_ACTIVE_ORGANIZATION",
				message: "Нет активной организации для локального резервного копирования.",
			};
		} else {
			return {
				matched: true,
				ok: false,
				statusCode: 409,
				error: "VAULT_ORG_AMBIGUOUS",
				message:
					"Найдено несколько активных организаций — задайте DENTE_VAULT_ORGANIZATION_ID для локального резервного копирования.",
			};
		}
	}

	for (const headerOrg of headerCheck.values) {
		if (headerOrg !== resolvedOrgId) {
			return {
				matched: true,
				ok: false,
				statusCode: 403,
				error: "VAULT_ORG_MISMATCH",
				message: "Заголовок организации не совпадает с привязанной клиникой локальной службы резервного копирования.",
			};
		}
	}

	return {
		matched: true,
		ok: true,
		organizationId: resolvedOrgId,
		scope: VAULT_LOOPBACK_SCOPE,
	};
}

export async function rejectIfVaultResolutionFailed(
	reply: FastifyReply,
	res: Extract<VaultLoopbackResolution, { readonly matched: true; readonly ok: false }>,
): Promise<void> {
	await reply.code(res.statusCode).send({
		error: res.error,
		message: res.message,
	});
}
