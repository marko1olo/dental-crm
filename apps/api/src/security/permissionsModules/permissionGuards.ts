/**
 * permissionGuards.ts — Fastify middleware и гарды контроля полномочий на маршрутах.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/client.js";
import {
	runDetachedInTenantCtx,
	tenantAlsStorage,
	withSavepoint,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../../db/rls.js";
import { auditEvents } from "../../db/schema/system.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { unguardedBypassAllowed } from "../bypass.js";
import { getRequestIdentity } from "../identity.js";
import {
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "./permissionChecks.js";
import type { Permission } from "./permissionMatrix.js";

const permissionLogger = createApiLogger("permissionGuards");

export class RoleMatrixOverridesUnavailableError extends Error {
	readonly statusCode = 503;
	readonly code = "RoleMatrixOverridesUnavailable";

	constructor(message = "Не удалось загрузить матрицу прав доступа. Повторите запрос позже.", cause?: unknown) {
		super(message, cause !== undefined ? { cause } : undefined);
		this.name = "RoleMatrixOverridesUnavailableError";
	}
}

type RoleMatrixOverrides = Record<string, Record<string, string | boolean>>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toRoleMatrixOverrides(raw: unknown): RoleMatrixOverrides {
	if (!isPlainRecord(raw)) return {};
	const out: RoleMatrixOverrides = {};
	for (const [role, perms] of Object.entries(raw)) {
		if (!isPlainRecord(perms)) continue;
		const roleMap: Record<string, string | boolean> = {};
		for (const [perm, val] of Object.entries(perms)) {
			if (typeof val === "string" || typeof val === "boolean") {
				roleMap[perm] = val;
			}
		}
		out[role] = roleMap;
	}
	return out;
}

const ROLE_MATRIX_CACHE_TTL_MS = 60_000; // 60 секунд in-memory кэш
const roleMatrixCache = new BoundedTtlMap<string, RoleMatrixOverrides>({
	maxEntries: 500,
	ttlMs: ROLE_MATRIX_CACHE_TTL_MS,
});

/**
 * Сброс in-memory кэша матрицы прав (вызывается при PUT /api/settings/role-matrix).
 */
export function invalidateRoleMatrixCache(organizationId?: string): void {
	if (organizationId) {
		roleMatrixCache.delete(organizationId);
	} else {
		roleMatrixCache.clear();
	}
}

/**
 * Получение переопределений матрицы прав организации из БД с кэшированием на 60 сек.
 * Разделяет отсутствие переопределений (`{}` / `null` без организации) и сбой чтения БД:
 * при ошибке БД бросает `RoleMatrixOverridesUnavailableError` (503 fail-closed),
 * чтобы не откатываться молча к базовой `ROLE_PERMISSIONS` и не игнорировать явный отзыв права.
 */
export async function fetchRoleMatrixOverrides(
	orgIdOrTx: string | TenantDb,
	maybeOrgIdOrTx?: string | TenantDb,
): Promise<RoleMatrixOverrides | null> {
	let organizationId: string;
	let tx: TenantDb | undefined;

	if (typeof orgIdOrTx === "string") {
		organizationId = orgIdOrTx;
		tx = typeof maybeOrgIdOrTx === "object" ? maybeOrgIdOrTx : undefined;
	} else {
		tx = orgIdOrTx;
		organizationId = typeof maybeOrgIdOrTx === "string" ? maybeOrgIdOrTx : "";
	}

	if (!organizationId) return null;

	const cached = roleMatrixCache.get(organizationId);
	if (cached) {
		return cached;
	}

	try {
		const { organizations } = await import("../../db/schema.js");
		const { eq } = await import("drizzle-orm");

		const readOrgFlags = async (executor: TenantDb) =>
			executor
				.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

		const [org] = tx
			? await readOrgFlags(tx)
			: await withTenantReadCtx(organizationId, readOrgFlags);

		const flags = isPlainRecord(org?.workspaceFeatureFlags)
			? org.workspaceFeatureFlags
			: {};
		const overrides = toRoleMatrixOverrides(flags.roleMatrixOverrides);

		roleMatrixCache.set(organizationId, overrides);

		return overrides;
	} catch (err: unknown) {
		permissionLogger.warn(
			{ err: safeLogError(err), organizationId },
			"[fetchRoleMatrixOverrides] Failed to load role matrix overrides from DB (fail-closed 503)",
		);
		throw new RoleMatrixOverridesUnavailableError(
			"Не удалось загрузить матрицу прав доступа. Повторите запрос позже.",
			err,
		);
	}
}

/**
 * Синхронное чтение переопределений из кэша (если уже загружены).
 */
export function getCachedRoleMatrixOverrides(
	organizationId: string,
): RoleMatrixOverrides | null {
	return roleMatrixCache.get(organizationId) ?? null;
}

/**
 * Требует у запроса конкретное право. Возвращает организацию и сотрудника либо
 * null, отправив ответ клиенту.
 *
 * 401 — сотрудник не опознан (нет токена), 403 — опознан, но роль не даёт права.
 * Фиксирует аудит-событие попытки доступа (granted/denied) в audit_events.
 */
function isFastifyRequest(value: unknown): value is FastifyRequest {
	return (
		typeof value === "object" &&
		value !== null &&
		"headers" in value &&
		typeof value.headers === "object" &&
		value.headers !== null &&
		"method" in value &&
		typeof value.method === "string"
	);
}

function isFastifyReply(value: unknown): value is FastifyReply {
	return (
		typeof value === "object" &&
		value !== null &&
		"code" in value &&
		typeof value.code === "function" &&
		"send" in value &&
		typeof value.send === "function"
	);
}

export async function requirePermission(
	tx: TenantDb,
	request: FastifyRequest,
	reply: FastifyReply,
	permission: Permission,
): Promise<{ organizationId: string; userId: string; role: string } | null>;
export async function requirePermission(
	request: FastifyRequest,
	reply: FastifyReply,
	permission: Permission,
	tx?: TenantDb,
): Promise<{ organizationId: string; userId: string; role: string } | null>;
export async function requirePermission(
	first: TenantDb | FastifyRequest,
	second: FastifyRequest | FastifyReply,
	third: FastifyReply | Permission,
	fourth?: Permission | TenantDb,
): Promise<{ organizationId: string; userId: string; role: string } | null> {
	let tx: TenantDb | undefined;
	let request: FastifyRequest;
	let reply: FastifyReply;
	let permission: Permission;

	if (!isFastifyRequest(first)) {
		if (typeof fourth !== "string" || !isFastifyRequest(second) || !isFastifyReply(third)) {
			throw new TypeError("Invalid requirePermission(tx, request, reply, permission) arguments");
		}
		tx = first;
		request = second;
		reply = third;
		permission = fourth;
	} else {
		if (typeof third !== "string" || typeof fourth === "string") {
			throw new TypeError("Invalid requirePermission(request, reply, permission, tx?) arguments");
		}
		if (!isFastifyReply(second)) {
			throw new TypeError("Invalid FastifyReply passed to requirePermission");
		}
		request = first;
		reply = second;
		permission = third;
		tx = fourth;
	}

	const identity = getRequestIdentity(request);

	if (!identity.organizationId) {
		reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется авторизация рабочего кабинета клиники.",
		});
		return null;
	}
	if (!identity.verified) {
		reply.code(401).send({
			error: "UnverifiedOrganizationNotAllowed",
			message:
				"Для проверки прав доступа требуется подписанный токен рабочего кабинета.",
		});
		return null;
	}
	if (!identity.userId || !identity.role) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message:
				"Требуется вход сотрудника: действие выполняется от конкретного лица.",
		});
		return null;
	}

	const orgId = identity.organizationId;
	const actorUserId = identity.userId;
	const actorRole = identity.role;

	const overrides = await fetchRoleMatrixOverrides(orgId, tx);
	const clinicalContext = {
		clinicalRole: identity.clinicalRole ?? null,
		canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
		isMedicalWorker: identity.isMedicalWorker,
		specialties: identity.specialties ?? null,
	};
	const hasAccess = roleHasPermissionWithOverrides(
		actorRole,
		permission,
		overrides,
		clinicalContext,
	);

	// ACID Transactional Audit Logging в единую таблицу audit_events
	const writeAudit = async (executor: TenantDb) =>
		executor.insert(auditEvents).values({
			organizationId: orgId,
			actorUserId,
			entityType: "rbac_permission",
			entityId: permission,
			action: hasAccess ? "permission_granted" : "permission_denied",
			reason: hasAccess ? null : permissionRefusalMessage(actorRole, permission),
		});

	const alsStore = tenantAlsStorage.getStore();
	const isReadOnlyTx = Boolean(tx && alsStore?.mode === "read_only");
	try {
		if (tx) {
			if (isReadOnlyTx) {
				// Avoid 25006 / 25P02 inside READ ONLY transactions and avoid holding a second
				// pool connection while the read transaction is still open: defer onto next tick.
				setImmediate(() => {
					void runDetachedInTenantCtx(orgId, writeAudit).catch((deferredErr: unknown) => {
						request.log?.warn?.(
							{ err: safeLogError(deferredErr), permission },
							"Failed to write deferred rbac audit_event",
						);
					});
				});
			} else {
				await withSavepoint(tx, writeAudit);
			}
		} else {
			await withTenantWriteCtx(orgId, writeAudit);
		}
	} catch (auditErr: unknown) {
		request.log?.warn?.({ err: safeLogError(auditErr), permission }, "Failed to write rbac audit_event");
	}

	if (!hasAccess) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: identity.role,
			message: permissionRefusalMessage(identity.role, permission),
		});
		return null;
	}

	return {
		organizationId: identity.organizationId,
		userId: identity.userId,
		role: identity.role,
	};
}


/**
 * Строгий контроль полномочий (Fail-Closed Architecture).
 *
 * Защищает маршрут: если требуется право (permission), запрос ОБЯЗАН
 * содержать валидную организацию (401 AuthRequired) и опознанного сотрудника
 * с ролью (401 StaffAuthRequired). Если роль не даёт права — 403 PermissionDenied.
 *
 * Возвращает false, если ответ клиенту уже отправлен (доступ заблокирован).
 */
export function enforcePermissionWhenStaffKnown(
	request: FastifyRequest,
	reply: FastifyReply,
	permission: Permission,
): boolean {
	const identity = getRequestIdentity(request);

	if (!identity.organizationId) {
		reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется авторизация рабочего кабинета клиники.",
		});
		return false;
	}

	if (!identity.userId || !identity.role) {
		if (
			(permission.startsWith("patients.") || permission.startsWith("clinical.")) &&
			(unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS") ||
				unguardedBypassAllowed("DENTE_CLINICAL_ALLOW_UNGUARDED_READS"))
		) {
			return true;
		}
		reply.code(401).send({
			error: "StaffAuthRequired",
			message:
				"Требуется вход сотрудника: действие выполняется от конкретного лица.",
		});
		return false;
	}

	// Warm overrides cache off-thread so subsequent sync checks observe DB role overrides.
	// On cache miss, stay fail-closed (only owner bypasses overrides in roleHasPermissionWithOverrides).
	const cachedOverrides = getCachedRoleMatrixOverrides(identity.organizationId);
	if (!cachedOverrides) {
		void fetchRoleMatrixOverrides(identity.organizationId).catch((warmErr: unknown) => {
			permissionLogger.warn(
				{ err: safeLogError(warmErr), organizationId: identity.organizationId },
				"[enforcePermissionWhenStaffKnown] Background roleMatrixOverrides warm failed",
			);
		});
	}
	const clinicalContext = {
		clinicalRole: identity.clinicalRole ?? null,
		canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
		isMedicalWorker: identity.isMedicalWorker,
		specialties: identity.specialties ?? null,
	};
	const hasAccess = roleHasPermissionWithOverrides(
		identity.role,
		permission,
		cachedOverrides,
		clinicalContext,
	);

	if (!hasAccess) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission,
			role: identity.role,
			message: permissionRefusalMessage(identity.role, permission),
		});
		return false;
	}
	return true;
}
