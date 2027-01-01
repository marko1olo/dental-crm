/**
 * identity.ts — единая точка определения "кто прислал запрос".
 *
 * Организация и личность сотрудника определяются ТОЛЬКО из подписанного токена.
 * Непроверенная организация из dev-заголовка действует только на чтение в dev-режиме.
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import { apiLogger, safeLogError } from "../observability/logger.js";
import { verifyTokenWithKeyRing } from "./keyRing.js";
import { isDevelopmentDemoClinicToken } from "./bypass.js";
import {
	ADMIN_ROLES,
	CLINIC_ADMIN_ROLES,
	CLINIC_TOKEN_HEADER,
	CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
	CROSS_TENANT_TOKEN_MISMATCH_REJECTION,
	EMPTY_IDENTITY,
	ORGANIZATION_HEADER,
	OWNER_ADMIN_ROLES,
	STAFF_TOKEN_HEADER,
	UNVERIFIED_MUTATION_REJECTION,
	type ClinicSession,
	type IdentityRejection,
	type RequestIdentity,
	type StaffMemberContext,
	type StaffRole,
} from "./identityModules/identityTypes.js";
import {
	devHeaderOrgAllowed,
	headerValue,
	identityRejectionOf,
	looksLikeDemoToken,
	resolveDemoTokenIdentity,
	setIdentityRejection,
	unverifiedOrganizationUsable,
} from "./identityModules/tokenSignerAndVerifier.js";

export {
	ADMIN_ROLES,
	CLINIC_ADMIN_ROLES,
	CLINIC_TOKEN_HEADER,
	CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
	CROSS_TENANT_TOKEN_MISMATCH_REJECTION,
	EMPTY_IDENTITY,
	identityRejectionOf,
	ORGANIZATION_HEADER,
	OWNER_ADMIN_ROLES,
	STAFF_TOKEN_HEADER,
	UNVERIFIED_MUTATION_REJECTION,
	type ClinicSession,
	type IdentityRejection,
	type RequestIdentity,
	type StaffMemberContext,
	type StaffRole,
};

declare module "fastify" {
	interface FastifyRequest {
		__denteIdentity?: RequestIdentity;
		user?: { id: string; role?: string; organizationId?: string; [key: string]: unknown };
	}
}

interface ResolvedIdentityResult {
	identity: RequestIdentity;
	crossTenantMismatch: boolean;
}

function resolveIdentityWithStatus(
	clinicToken?: string | null,
	staffToken?: string | null,
): ResolvedIdentityResult {
	let identity: RequestIdentity = { ...EMPTY_IDENTITY };

	const clinicLooksDemo = looksLikeDemoToken(clinicToken);
	const staffLooksDemo = looksLikeDemoToken(staffToken);
	if (clinicLooksDemo || staffLooksDemo) {
		const nonDemoToken =
			clinicLooksDemo && staffToken && !staffLooksDemo
				? staffToken
				: staffLooksDemo && clinicToken && !clinicLooksDemo
					? clinicToken
					: null;
		if (nonDemoToken) {
			apiLogger.warn(
				"[identity] Mixed real and demo tokens rejected (fail-closed CrossTenantTokenMismatch)",
			);
			return { identity: { ...EMPTY_IDENTITY }, crossTenantMismatch: true };
		}
	}

	const demoIdentity = resolveDemoTokenIdentity(
		clinicToken ?? null,
		staffToken ?? null,
	);
	if (demoIdentity) {
		identity = { ...identity, ...demoIdentity };
		return { identity, crossTenantMismatch: false };
	}

	let clinicPayload: Record<string, unknown> | null = null;
	let staffPayload: Record<string, unknown> | null = null;
	try {
		clinicPayload = clinicToken ? verifyTokenWithKeyRing(clinicToken) : null;
		staffPayload = staffToken ? verifyTokenWithKeyRing(staffToken) : null;
	} catch (err) {
		// Секрет не настроен или невалидный KeyRing в production — токены не принимаем вовсе.
		apiLogger.debug(
			{ err: safeLogError(err) },
			"[identity] Token verification failed during KeyRing resolution",
		);
		return { identity, crossTenantMismatch: false };
	}

	const clinicOrg =
		clinicPayload &&
		typeof clinicPayload.organizationId === "string" &&
		clinicPayload.organizationId.trim()
			? clinicPayload.organizationId.trim()
			: null;
	const staffOrg =
		staffPayload &&
		typeof staffPayload.organizationId === "string" &&
		staffPayload.organizationId.trim()
			? staffPayload.organizationId.trim()
			: null;

	// Fail-closed: пара валидных токенов от разных организаций никогда не деградирует до clinic_token.
	if (clinicOrg && staffOrg && clinicOrg !== staffOrg) {
		apiLogger.warn(
			{ clinicOrg, staffOrg },
			"[identity] Cross-tenant token pair rejected (clinicToken and staffToken belong to different organizations)",
		);
		return { identity: { ...EMPTY_IDENTITY }, crossTenantMismatch: true };
	}

	if (clinicPayload && clinicOrg) {
		identity.organizationId = clinicOrg;
		identity.verified = true;
		if (!identity.role && typeof clinicPayload.role === "string") {
			identity.role = clinicPayload.role;
		}
	}

	if (staffPayload && typeof staffPayload.userId === "string") {
		if (!identity.organizationId && staffOrg) {
			identity.organizationId = staffOrg;
			identity.verified = true;
		}
		identity.userId = staffPayload.userId;
		identity.role =
			typeof staffPayload.role === "string" ? staffPayload.role : null;
		identity.fullName =
			typeof staffPayload.fullName === "string" ? staffPayload.fullName : null;
		identity.sessionId =
			typeof staffPayload.sessionId === "string"
				? staffPayload.sessionId
				: null;
		if (typeof staffPayload.clinicalRole === "string") {
			identity.clinicalRole = staffPayload.clinicalRole;
		}
		if (typeof staffPayload.canSignMedicalRecords === "boolean") {
			identity.canSignMedicalRecords = staffPayload.canSignMedicalRecords;
		}
		if (typeof staffPayload.isMedicalWorker === "boolean") {
			identity.isMedicalWorker = staffPayload.isMedicalWorker;
		}
		if (Array.isArray(staffPayload.specialties)) {
			identity.specialties = staffPayload.specialties.filter(
				(item): item is string => typeof item === "string",
			);
		}
	}

	return { identity, crossTenantMismatch: false };
}

/**
 * Разбирает токены клиники и сотрудника без привязки к объекту HTTP-запроса.
 * Используется в HTTP-хэндлерах и полнодуплексных WebSocket-соединениях.
 */
export function resolveIdentityFromTokens(
	clinicToken?: string | null,
	staffToken?: string | null,
): RequestIdentity {
	return resolveIdentityWithStatus(clinicToken, staffToken).identity;
}

/**
 * Разбирает токены запроса. Результат кэшируется на объекте request,
 * чтобы не пересчитывать HMAC на каждой проверке внутри одного запроса.
 */
export function getRequestIdentity(request: FastifyRequest): RequestIdentity {
	const cached = request.__denteIdentity;
	if (cached) return cached;

	let clinicToken = headerValue(request, CLINIC_TOKEN_HEADER);
	let staffToken = headerValue(request, STAFF_TOKEN_HEADER);

	const authHeader = headerValue(request, "authorization");
	const bearer =
		authHeader && authHeader.toLowerCase().startsWith("bearer ")
			? authHeader.slice(7).trim() || null
			: null;

	if (bearer) {
		const bearerLooksDemo = looksLikeDemoToken(bearer);
		const clinicMismatch =
			Boolean(clinicToken) && bearerLooksDemo !== looksLikeDemoToken(clinicToken);
		const staffMismatch =
			Boolean(staffToken) && bearerLooksDemo !== looksLikeDemoToken(staffToken);
		if (clinicMismatch || staffMismatch) {
			setIdentityRejection(request, CROSS_TENANT_TOKEN_MISMATCH_REJECTION);
			request.log?.warn?.(
				`[security] Пара токенов для ${request.method} ${request.url} отклонена: ` +
					"смешение реального и демонстрационного токена запрещено.",
			);
			request.__denteIdentity = { ...EMPTY_IDENTITY };
			return request.__denteIdentity;
		}
		if (!clinicToken) clinicToken = bearer;
		if (!staffToken) staffToken = bearer;
	}

	const resolved = resolveIdentityWithStatus(clinicToken, staffToken);
	let identity = resolved.identity;

	if (resolved.crossTenantMismatch) {
		setIdentityRejection(request, CROSS_TENANT_TOKEN_MISMATCH_REJECTION);
		request.log?.warn?.(
			`[security] Пара токенов для ${request.method} ${request.url} отклонена: ` +
				"сессия сотрудника относится к другой организации.",
		);
		request.__denteIdentity = identity;
		return identity;
	}

	if (!identity.organizationId && devHeaderOrgAllowed()) {
		const headerOrg = headerValue(request, ORGANIZATION_HEADER);
		if (headerOrg) {
			identity.organizationId = headerOrg;
			identity.verified = false;
		}
	}

	// Пост-условие: метка verified проверяется здесь для всех потребителей.
	if (
		identity.organizationId &&
		!identity.verified &&
		!unverifiedOrganizationUsable(request)
	) {
		identity = { ...identity, organizationId: null };
		setIdentityRejection(request, UNVERIFIED_MUTATION_REJECTION);
		request.log?.warn?.(
			`[security] Заголовок ${ORGANIZATION_HEADER} отклонён для ${request.method} ${request.url}: ` +
				"непроверенная организация не может изменять данные на работающем сервере.",
		);
	}

	request.__denteIdentity = identity;

	// Совместимость: код, читающий request.user, продолжает работать.
	if (identity.organizationId) {
		const normalizedRole = identity.role?.trim().toLowerCase();
		const isDefaultClinicalSigner =
			normalizedRole === "doctor" ||
			(normalizedRole === "owner" && identity.isMedicalWorker !== false);
		request.user = {
			organizationId: identity.organizationId,
			id: identity.userId ?? "",
			...(identity.role ? { role: identity.role } : {}),
			fullName: identity.fullName,
			canSignMedicalRecords:
				identity.canSignMedicalRecords ?? isDefaultClinicalSigner,
			...(typeof identity.isMedicalWorker === "boolean"
				? { isMedicalWorker: identity.isMedicalWorker }
				: {}),
			canManageMoney:
				identity.role === "owner" || identity.role === "administrator",
		};
	}
	return identity;
}

/**
 * Возвращает organizationId запроса или отправляет 401 и возвращает null.
 */
export function requireOrganizationId(
	request: FastifyRequest,
	reply: FastifyReply,
): string | null {
	const identity = getRequestIdentity(request);
	if (!identity.organizationId) {
		if (identityRejectionOf(request) === CROSS_TENANT_TOKEN_MISMATCH_REJECTION) {
			reply.code(403).send({
				error: "CrossTenantTokenMismatch",
				message: CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
			});
			return null;
		}
		if (identityRejectionOf(request) === UNVERIFIED_MUTATION_REJECTION) {
			reply.code(401).send({
				error: "UnverifiedOrganizationCannotMutate",
				message:
					`Заголовок ${ORGANIZATION_HEADER} определяет клинику только для чтения и только в локальной разработке. ` +
					"Для изменения данных нужен подписанный токен рабочего кабинета.",
			});
			return null;
		}
		reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется авторизация рабочего кабинета клиники.",
		});
		return null;
	}
	return identity.organizationId;
}

const UUID_FORMAT_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasTrustedBypassForSessionCheck(request: FastifyRequest): boolean {
	return isDevelopmentDemoClinicToken(headerValue(request, CLINIC_TOKEN_HEADER));
}

type StaffSessionRecordStatus = "none" | "active" | "revoked" | "expired";

export type StaffSessionFailureReason =
	| "missing_organization"
	| "missing_user"
	| "inactive_user"
	| "revoked"
	| "expired"
	| "superseded"
	| "invalid_scope";

export type StaffSessionCheckResult =
	| { readonly active: true }
	| { readonly active: false; readonly reason: StaffSessionFailureReason };

interface CachedStaffSessionState {
	found: boolean;
	organizationExists: boolean | null;
	currentSessionId: string | null;
	isActive: boolean;
	sessionRecordStatus: StaffSessionRecordStatus;
}

const STAFF_SESSION_CACHE_TTL_MS = 30_000;
const STAFF_SESSION_CACHE_MAX_ENTRIES = 5_000;

const staffSessionCache = new BoundedTtlMap<string, CachedStaffSessionState>({
	maxEntries: STAFF_SESSION_CACHE_MAX_ENTRIES,
	ttlMs: STAFF_SESSION_CACHE_TTL_MS,
});

function staffSessionCacheKey(
	organizationId: string | null,
	userId: string,
	sessionId: string | null,
	tokenHash: string | null,
): string {
	return `${organizationId ?? "__global__"}:${userId}:${sessionId ?? "__nosid__"}:${tokenHash ?? "__nohash__"}`;
}

/**
 * Немедленно сбрасывает 30s TTL-кэш активной сессии при логине, логауте,
 * принудительном отзыве, деактивации сотрудника или смене пароля/PIN.
 */
export function invalidateStaffSessionCache(
	userId?: string | null,
	organizationId?: string | null,
): void {
	if (!userId && !organizationId) {
		staffSessionCache.clear();
		return;
	}
	if (userId) {
		const userSegment = `:${userId}:`;
		const legacySuffix = `:${userId}`;
		for (const key of Array.from(staffSessionCache.keys())) {
			if (key.includes(userSegment) || key.endsWith(legacySuffix)) {
				staffSessionCache.delete(key);
			}
		}
		return;
	}
	if (organizationId) {
		const prefix = `${organizationId}:`;
		for (const key of Array.from(staffSessionCache.keys())) {
			if (key.startsWith(prefix)) {
				staffSessionCache.delete(key);
			}
		}
	}
}

export function getStaffSessionCacheStatsForTest(): { size: number } {
	return { size: staffSessionCache.size };
}

async function extractStaffTokenHash(
	request: FastifyRequest,
	rawStaffTokenOverride?: string | null,
): Promise<string | null> {
	let rawStaffToken =
		typeof rawStaffTokenOverride === "string" && rawStaffTokenOverride.trim()
			? rawStaffTokenOverride.trim()
			: headerValue(request, STAFF_TOKEN_HEADER);
	if (!rawStaffToken) {
		const authHeader = headerValue(request, "authorization");
		if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
			rawStaffToken = authHeader.slice(7).trim();
		}
	}
	if (!rawStaffToken) return null;
	const { createHash } = await import("node:crypto");
	return createHash("sha256").update(rawStaffToken, "utf8").digest("hex");
}

async function fetchStaffSessionState(
	organizationId: string | null,
	userId: string,
	hasValidUuidOrg: boolean,
	sessionId: string | null,
	tokenHash: string | null,
): Promise<CachedStaffSessionState> {
	const cacheKey = staffSessionCacheKey(
		organizationId && hasValidUuidOrg ? organizationId : null,
		userId,
		sessionId,
		tokenHash,
	);
	const cached = staffSessionCache.get(cacheKey);
	if (cached) {
		return cached;
	}

	const { withTenantReadCtx } = await import("../db/rls.js");
	const { withCrossTenantInfra } = await import("./publicTokenResolver.js");
	const { organizations, staffSessions, users } = await import("../db/schema.js");
	const { and, desc, eq, or } = await import("drizzle-orm");

	const resolveInTx = async (tx: import("../db/rls.js").TenantDb): Promise<CachedStaffSessionState> => {
		const [user] = await tx
			.select({
				currentSessionId: users.currentSessionId,
				isActive: users.isActive,
			})
			.from(users)
			.where(
				organizationId && hasValidUuidOrg
					? and(eq(users.id, userId), eq(users.organizationId, organizationId))
					: eq(users.id, userId),
			)
			.limit(1);

		let organizationExists: boolean | null = null;
		if (!user && organizationId && hasValidUuidOrg) {
			const [orgRow] = await tx
				.select({ id: organizations.id })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);
			organizationExists = Boolean(orgRow);
		}

		let sessionRecordStatus: StaffSessionRecordStatus = "none";
		if (user && (tokenHash || sessionId)) {
			const matchConds = [
				...(tokenHash ? [eq(staffSessions.tokenHash, tokenHash)] : []),
				...(sessionId ? [eq(staffSessions.sessionKey, sessionId)] : []),
			];
			const [sessionRow] = await tx
				.select({
					revokedAt: staffSessions.revokedAt,
					expiresAt: staffSessions.expiresAt,
				})
				.from(staffSessions)
				.where(
					organizationId && hasValidUuidOrg
						? and(
								eq(staffSessions.organizationId, organizationId),
								eq(staffSessions.userId, userId),
								or(...matchConds),
							)
						: and(eq(staffSessions.userId, userId), or(...matchConds)),
				)
				.orderBy(desc(staffSessions.createdAt))
				.limit(1);

			if (sessionRow) {
				if (sessionRow.revokedAt !== null) {
					sessionRecordStatus = "revoked";
				} else if (sessionRow.expiresAt.getTime() <= Date.now()) {
					sessionRecordStatus = "expired";
				} else {
					sessionRecordStatus = "active";
				}
			}
		}

		return {
			found: Boolean(user),
			organizationExists,
			currentSessionId: user?.currentSessionId ?? null,
			isActive: user?.isActive ?? false,
			sessionRecordStatus,
		};
	};

	const state =
		organizationId && hasValidUuidOrg
			? await withTenantReadCtx(organizationId, resolveInTx)
			: await withCrossTenantInfra(resolveInTx);

	staffSessionCache.set(cacheKey, state);
	return state;
}

const INVALID_SESSION_MESSAGES: Readonly<Record<StaffSessionFailureReason, string>> = {
	missing_organization: "Клиника не найдена. Войдите в рабочий кабинет заново.",
	missing_user: "Сотрудник не найден в этой клинике. Войдите заново.",
	inactive_user: "Учётная запись сотрудника отключена. Обратитесь к руководителю клиники.",
	revoked: "Сессия завершена. Войдите заново.",
	expired: "Срок действия сессии истёк. Войдите заново.",
	invalid_scope: "Сессия не привязана к действующей клинике. Войдите заново.",
	superseded: "Выполнен вход с другого устройства. Текущая сессия завершена.",
};

function sendInvalidSession(
	reply: FastifyReply,
	reason: StaffSessionFailureReason = "superseded",
): false {
	reply.code(401).send({
		error: "invalid_session",
		message: INVALID_SESSION_MESSAGES[reason],
	});
	return false;
}

export async function checkStaffSessionStatus(
	request: FastifyRequest,
	organizationId: string | null,
	userId: string,
	sessionId: string | null,
	rawStaffTokenOverride?: string | null,
): Promise<StaffSessionCheckResult> {
	const hasValidUuidUser = UUID_FORMAT_RE.test(userId);
	const hasValidUuidOrg = organizationId
		? UUID_FORMAT_RE.test(organizationId)
		: false;

	const tokenHash = hasValidUuidUser
		? await extractStaffTokenHash(request, rawStaffTokenOverride)
		: null;

	if (sessionId) {
		if (!hasValidUuidUser || (organizationId && !hasValidUuidOrg)) {
			return { active: false, reason: "invalid_scope" };
		}
		const state = await fetchStaffSessionState(
			organizationId,
			userId,
			hasValidUuidOrg,
			sessionId,
			tokenHash,
		);
		if (!state.found) {
			return {
				active: false,
				reason: state.organizationExists === false ? "missing_organization" : "missing_user",
			};
		}
		if (!state.isActive) {
			return { active: false, reason: "inactive_user" };
		}
		if (state.sessionRecordStatus === "revoked") {
			return { active: false, reason: "revoked" };
		}
		if (state.sessionRecordStatus === "expired") {
			return { active: false, reason: "expired" };
		}
		// 08W-B Multi-Device SSOT: if a live (non-revoked, non-expired) row exists in
		// `staff_sessions`, allow concurrent devices (PC + phone/tablet) without requiring
		// single-slot `users.currentSessionId === sessionId`.
		if (state.sessionRecordStatus === "active") {
			return { active: true };
		}
		// Legacy / fixture fallback when no `staff_sessions` row exists for this token:
		if (!state.currentSessionId || state.currentSessionId !== sessionId) {
			return { active: false, reason: "superseded" };
		}
		return { active: true };
	}

	if (hasTrustedBypassForSessionCheck(request) || !hasValidUuidUser) {
		return { active: true };
	}

	const state = await fetchStaffSessionState(
		organizationId,
		userId,
		hasValidUuidOrg,
		null,
		tokenHash,
	);
	if (state.sessionRecordStatus === "revoked") {
		return { active: false, reason: "revoked" };
	}
	if (state.sessionRecordStatus === "expired") {
		return { active: false, reason: "expired" };
	}
	if (!state.found) {
		return {
			active: false,
			reason: state.organizationExists === false ? "missing_organization" : "missing_user",
		};
	}
	if (!state.isActive) {
		return { active: false, reason: "inactive_user" };
	}
	if (Boolean(state.currentSessionId)) {
		return { active: false, reason: "superseded" };
	}
	return { active: true };
}

export async function isStaffSessionActive(
	request: FastifyRequest,
	organizationId: string | null,
	userId: string,
	sessionId: string | null,
	rawStaffTokenOverride?: string | null,
): Promise<boolean> {
	const status = await checkStaffSessionStatus(
		request,
		organizationId,
		userId,
		sessionId,
		rawStaffTokenOverride,
	);
	return status.active;
}

/**
 * Проверяет актуальность сессии сотрудника в БД (`users` + `staff_sessions` с 30s TTL-кэшем BoundedTtlMap
 * и немедленной инвалидацией при logout/отзыве).
 * Отклоняет отозванные/истёкшие `staff_sessions`, несовпадающий sessionId, неактивных сотрудников,
 * а также старые токены без sessionId, если в БД у пользователя уже зафиксирована активная сессия.
 */
export async function verifyActiveStaffSession(
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string | null,
	userId: string,
	sessionId: string | null,
): Promise<boolean> {
	const status = await checkStaffSessionStatus(
		request,
		organizationId,
		userId,
		sessionId,
	);
	if (!status.active) {
		return sendInvalidSession(reply, status.reason);
	}
	return true;
}

/**
 * Требует авторизованного сотрудника (не только токен кабинета).
 * Возвращает null и отправляет 401/403 при неудаче.
 */
export async function requireStaffIdentity(
	request: FastifyRequest,
	reply: FastifyReply,
	allowedRoles?: readonly StaffRole[],
): Promise<RequestIdentity | null> {
	const identity = getRequestIdentity(request);
	if (!identity.organizationId || !identity.userId) {
		if (identityRejectionOf(request) === CROSS_TENANT_TOKEN_MISMATCH_REJECTION) {
			reply.code(403).send({
				error: "CrossTenantTokenMismatch",
				message: CROSS_TENANT_TOKEN_MISMATCH_MESSAGE,
			});
			return null;
		}
		if (identityRejectionOf(request) === UNVERIFIED_MUTATION_REJECTION) {
			reply.code(401).send({
				error: "UnverifiedOrganizationCannotMutate",
				message:
					`Заголовок ${ORGANIZATION_HEADER} определяет клинику только для чтения и только в локальной разработке. ` +
					"Для изменения данных нужен подписанный токен рабочего кабинета.",
			});
			return null;
		}
		reply.code(401).send({
			error: "AuthRequired",
			message: "Требуется вход сотрудника.",
		});
		return null;
	}
	if (!identity.verified) {
		reply.code(401).send({
			error: "UnverifiedOrganizationCannotMutate",
			message:
				`Заголовок ${ORGANIZATION_HEADER} не подтверждён подписанным токеном клиники.`,
		});
		return null;
	}
	if (allowedRoles && allowedRoles.length > 0) {
		const role = (identity.role ?? "").toLowerCase();
		if (!allowedRoles.some((allowed) => allowed.toLowerCase() === role)) {
			reply.code(403).send({
				error: "Forbidden",
				message: "Недостаточно прав для этой операции.",
			});
			return null;
		}
	}
	const sessionOk = await verifyActiveStaffSession(
		request,
		reply,
		identity.organizationId,
		identity.userId,
		identity.sessionId,
	);
	if (!sessionOk) {
		return null;
	}
	return identity;
}
