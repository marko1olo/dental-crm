/**
 * apps/api/src/security/staffSessionService.ts
 *
 * Единый SSOT жизненного цикла сессий персонала (`staff_sessions` + `users.current_session_id` +
 * кэш `BoundedTtlMap` + разрыв WebSocket через `wsBroker.disconnectUser`).
 */

import crypto from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import {
	onTenantTxCommit,
	type TenantDb,
	withSavepoint,
	withTenantReadCtx,
	withTenantWriteCtx,
} from "../db/rls.js";
import { auditEvents, staffSessions, users } from "../db/schema.js";
import { revokePushSubscriptionsForStaffUser } from "../services/whitelabel/webPushService.js";
import { createApiLogger, safeLogError } from "../observability/logger.js";
import { wsBroker } from "../services/websocketBroker.js";
import { readClinicSecurityPolicyInTx } from "./clinicSecurityPolicy.js";
import { invalidateStaffSessionCache } from "./identity.js";
import { signTokenWithKeyRing } from "./keyRing.js";

const logger = createApiLogger("staffSessionService");
const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_STAFF_SESSION_TTL_SECONDS = 60 * 60 * 12;

export function hashSessionToken(token: string): string {
	return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function readRequestMeta(request?: FastifyRequest): {
	deviceLabel: string | null;
	ipAddress: string | null;
	userAgent: string | null;
} {
	if (!request) {
		return { deviceLabel: null, ipAddress: null, userAgent: null };
	}
	const rawUa = request.headers["user-agent"];
	const userAgent =
		typeof rawUa === "string" && rawUa.trim() ? rawUa.trim().slice(0, 320) : null;
	const rawDevice = request.headers["x-dente-device-label"];
	const deviceLabel =
		typeof rawDevice === "string" && rawDevice.trim()
			? rawDevice.trim().slice(0, 120)
			: null;
	const ipAddress =
		typeof request.ip === "string" && request.ip.trim()
			? request.ip.trim().slice(0, 64)
			: null;
	return { deviceLabel, ipAddress, userAgent };
}

export interface IssueStaffSessionInput {
	organizationId: string;
	user: {
		id: string;
		fullName: string;
		role: string;
		canSignMedicalRecords?: boolean | null | undefined;
		isMedicalWorker?: boolean | null | undefined;
		specialties?: unknown;
	};
	ttlSeconds?: number | undefined;
	sessionId?: string | undefined;
	request?: FastifyRequest | undefined;
	tx?: TenantDb | undefined;
	updateUserCurrentSession?: boolean | undefined;
}

export interface IssuedStaffSession {
	staffToken: string;
	sessionId: string;
	keyId: string;
	tokenHash: string;
	expiresAt: Date;
}

/**
 * Выпускает подписанный токен через KeyRing и регистрирует сессию в `staff_sessions`
 * (+ обновляет `users.currentSessionId`, сбрасывает 30s TTL-кэш).
 */
export async function issueStaffSession(
	input: IssueStaffSessionInput,
): Promise<IssuedStaffSession> {
	const sessionId = input.sessionId ?? crypto.randomUUID();
	const meta = readRequestMeta(input.request);

	const run = async (tx: TenantDb): Promise<IssuedStaffSession> => {
		const now = new Date();
		const policySnapshot = UUID_PATTERN.test(input.organizationId)
			? await readClinicSecurityPolicyInTx(tx, input.organizationId)
			: null;
		const effectiveTtlSeconds =
			input.ttlSeconds ??
			(policySnapshot
				? policySnapshot.policy.sessionTtlHours * 3600
				: DEFAULT_STAFF_SESSION_TTL_SECONDS);
		const maxConcurrentDevices =
			policySnapshot?.policy.maxConcurrentDevices ?? 5;
		const expiresAt = new Date(now.getTime() + effectiveTtlSeconds * 1000);

		const payload: Record<string, unknown> = {
			userId: input.user.id,
			fullName: input.user.fullName,
			role: input.user.role,
			organizationId: input.organizationId,
			sessionId,
		};
		if (typeof input.user.canSignMedicalRecords === "boolean") {
			payload.canSignMedicalRecords = input.user.canSignMedicalRecords;
		}
		if (typeof input.user.isMedicalWorker === "boolean") {
			payload.isMedicalWorker = input.user.isMedicalWorker;
		}
		if (Array.isArray(input.user.specialties)) {
			payload.specialties = input.user.specialties;
		}

		const { token, keyId } = signTokenWithKeyRing(payload, effectiveTtlSeconds);
		const tokenHash = hashSessionToken(token);

		if (
			input.updateUserCurrentSession !== false &&
			UUID_PATTERN.test(input.user.id)
		) {
			await tx
				.update(users)
				.set({ currentSessionId: sessionId })
				.where(
					and(
						eq(users.id, input.user.id),
						eq(users.organizationId, input.organizationId),
					),
				);
		}
		if (UUID_PATTERN.test(input.user.id)) {
			// Serialize concurrent logins for the same (orgId, userId) so maxConcurrentDevices
			// cannot be bypassed when 0 active rows exist yet (two parallel first logins).
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.organizationId}:staff_sessions:${input.user.id}`}, 0))`,
			);
			// Enforce maxConcurrentDevices atomically in the same TX with LRU eviction (lastSeenAt ASC)
			const activeRows = await tx
				.select({
					id: staffSessions.id,
					sessionKey: staffSessions.sessionKey,
				})
				.from(staffSessions)
				.where(
					and(
						eq(staffSessions.organizationId, input.organizationId),
						eq(staffSessions.userId, input.user.id),
						isNull(staffSessions.revokedAt),
						gt(staffSessions.expiresAt, now),
						ne(staffSessions.sessionKey, sessionId),
					),
				)
				.orderBy(
					asc(staffSessions.lastSeenAt),
					asc(staffSessions.createdAt),
					asc(staffSessions.id),
				)
				.for("update");

			const allowedExisting = Math.max(0, maxConcurrentDevices - 1);
			if (activeRows.length > allowedExisting) {
				const excessCount = activeRows.length - allowedExisting;
				const idsToEvict = activeRows
					.slice(0, excessCount)
					.map((row) => row.id);
				if (idsToEvict.length > 0) {
					await tx
						.update(staffSessions)
						.set({
							revokedAt: now,
							revokedReason: "max_concurrent_devices_evicted",
						})
						.where(
							and(
								eq(staffSessions.organizationId, input.organizationId),
								inArray(staffSessions.id, idsToEvict),
							),
						);
				}
			}

			await tx
				.insert(staffSessions)
				.values({
					organizationId: input.organizationId,
					userId: input.user.id,
					sessionKey: sessionId,
					tokenHash,
					keyId,
					deviceLabel: meta.deviceLabel,
					ipAddress: meta.ipAddress,
					userAgent: meta.userAgent,
					expiresAt,
					lastSeenAt: now,
				})
				.onConflictDoUpdate({
					target: [staffSessions.organizationId, staffSessions.tokenHash],
					set: {
						sessionKey: sessionId,
						keyId,
						expiresAt,
						revokedAt: null,
						revokedReason: null,
						lastSeenAt: now,
					},
				});
		}

		return {
			staffToken: token,
			sessionId,
			keyId,
			tokenHash,
			expiresAt,
		};
	};

	if (input.tx) {
		const issued = await run(input.tx);
		onTenantTxCommit(() => {
			invalidateStaffSessionCache(input.user.id, input.organizationId);
		});
		return issued;
	}
	const issued = await withTenantWriteCtx(input.organizationId, run);
	invalidateStaffSessionCache(input.user.id, input.organizationId);
	return issued;
}

export interface RevokeSessionInput {
	organizationId: string;
	userId: string;
	token?: string | null | undefined;
	sessionId?: string | null | undefined;
	reason: string;
	tx?: TenantDb | undefined;
	writeAudit?: boolean | undefined;
}

/**
 * Мгновенный отзыв конкретной сессии (logout): помечает строку в `staff_sessions` как `revoked_at`,
 * очищает `users.currentSessionId` при совпадении, сбрасывает 30s TTL-кэш и рвёт активный WS.
 */
export async function revokeStaffSession(
	input: RevokeSessionInput,
): Promise<{ revokedCount: number; wsDisconnected: number }> {
	const now = new Date();
	const tokenHash = input.token ? hashSessionToken(input.token) : null;

	const run = async (tx: TenantDb): Promise<number> => {
		let updatedCount = 0;

		if (UUID_PATTERN.test(input.userId)) {
			const matchConditions = [
				...(tokenHash ? [eq(staffSessions.tokenHash, tokenHash)] : []),
				...(input.sessionId ? [eq(staffSessions.sessionKey, input.sessionId)] : []),
			];

			if (matchConditions.length > 0) {
				const updated = await tx
					.update(staffSessions)
					.set({ revokedAt: now, revokedReason: input.reason })
					.where(
						and(
							eq(staffSessions.organizationId, input.organizationId),
							eq(staffSessions.userId, input.userId),
							isNull(staffSessions.revokedAt),
							or(...matchConditions),
						),
					)
					.returning({ id: staffSessions.id });
				updatedCount = updated.length;
			}

			// Если сессия пришла от старого токена/фикстуры без строки в staff_sessions,
			// фиксируем отозванный след по tokenHash, чтобы повторное предъявление того же токена
			// было заблокировано даже после очистки users.currentSessionId.
			if (updatedCount === 0 && tokenHash) {
				await tx
					.insert(staffSessions)
					.values({
						organizationId: input.organizationId,
						userId: input.userId,
						sessionKey: input.sessionId ?? `revoked:${crypto.randomUUID()}`,
						tokenHash,
						expiresAt: new Date(now.getTime() + DEFAULT_STAFF_SESSION_TTL_SECONDS * 1000),
						revokedAt: now,
						revokedReason: input.reason,
					})
					.onConflictDoUpdate({
						target: [staffSessions.organizationId, staffSessions.tokenHash],
						set: {
							revokedAt: now,
							revokedReason: input.reason,
						},
					});
				updatedCount = 1;
			}

			if (input.sessionId) {
				await tx
					.update(users)
					.set({ currentSessionId: null })
					.where(
						and(
							eq(users.id, input.userId),
							eq(users.organizationId, input.organizationId),
							eq(users.currentSessionId, input.sessionId),
						),
					);
			} else {
				await tx
					.update(users)
					.set({ currentSessionId: null })
					.where(
						and(
							eq(users.id, input.userId),
							eq(users.organizationId, input.organizationId),
						),
					);
			}

			if (input.writeAudit !== false) {
				await tx.insert(auditEvents).values({
					organizationId: input.organizationId,
					actorUserId: input.userId,
					entityType: "user",
					entityId: input.userId,
					action: "staff_session_revoked",
					reason: `Сессия завершена (${input.reason}).`,
				});
			}

			await revokePushSubscriptionsForStaffUser({
				tx,
				organizationId: input.organizationId,
				userId: input.userId,
				reason: `staff_logout:${input.reason}`,
			});
		}

		return updatedCount;
	};

	let revokedCount = 0;
	let wsDisconnected = 0;
	if (input.tx) {
		revokedCount = await run(input.tx);
		// Post-commit invalidation eliminates the READ COMMITTED race where a concurrent
		// request refills staffSessionCache before the outer transaction commits.
		onTenantTxCommit(() => {
			invalidateStaffSessionCache(input.userId, input.organizationId);
			wsBroker.disconnectUser(input.organizationId, input.userId, input.reason);
		});
	} else {
		revokedCount = await withTenantWriteCtx(input.organizationId, run);
		invalidateStaffSessionCache(input.userId, input.organizationId);
		wsDisconnected = wsBroker.disconnectUser(
			input.organizationId,
			input.userId,
			input.reason,
		);
	}

	return { revokedCount, wsDisconnected };
}

export interface RevokeAllSessionsInput {
	organizationId: string;
	userId: string;
	reason: string;
	exceptSessionId?: string | null | undefined;
	tx?: TenantDb | undefined;
	actorUserId?: string | null | undefined;
}

/**
 * Принудительный отзыв всех активных сессий сотрудника (смена пароля, PIN, роли, деактивация).
 * Ставит уникальный маркер `revoked-<uuid>` в `users.currentSessionId`, чтобы даже старые токены
 * без строки в `staff_sessions` немедленно получали 401.
 */
export async function revokeAllStaffSessionsForUser(
	input: RevokeAllSessionsInput,
): Promise<{ revokedCount: number; wsDisconnected: number }> {
	const now = new Date();

	const run = async (tx: TenantDb): Promise<number> => {
		if (!UUID_PATTERN.test(input.userId)) return 0;

		const whereConditions = [
			eq(staffSessions.organizationId, input.organizationId),
			eq(staffSessions.userId, input.userId),
			isNull(staffSessions.revokedAt),
		];
		if (input.exceptSessionId) {
			whereConditions.push(ne(staffSessions.sessionKey, input.exceptSessionId));
		}

		const updated = await tx
			.update(staffSessions)
			.set({ revokedAt: now, revokedReason: input.reason })
			.where(and(...whereConditions))
			.returning({ id: staffSessions.id });

		const nextSessionMarker = input.exceptSessionId
			? input.exceptSessionId
			: `revoked-${crypto.randomUUID()}`;

		await tx
			.update(users)
			.set({ currentSessionId: nextSessionMarker })
			.where(
				and(
					eq(users.id, input.userId),
					eq(users.organizationId, input.organizationId),
				),
			);

		await revokePushSubscriptionsForStaffUser({
			tx,
			organizationId: input.organizationId,
			userId: input.userId,
			reason: `staff_all_sessions_revoked:${input.reason}`,
		});

		try {
			await withSavepoint(tx, async (sp) => {
				await sp.insert(auditEvents).values({
					organizationId: input.organizationId,
					actorUserId: input.actorUserId ?? input.userId,
					entityType: "user",
					entityId: input.userId,
					action: "staff_sessions_revoked_all",
					reason: `Отозваны все активные сессии сотрудника (${input.reason}).`,
				});
			});
		} catch (auditErr) {
			logger.warn(
				{ err: safeLogError(auditErr), organizationId: input.organizationId, userId: input.userId },
				"Failed to record bulk session revocation audit",
			);
		}

		return updated.length;
	};

	let revokedCount = 0;
	let wsDisconnected = 0;
	if (input.tx) {
		revokedCount = await run(input.tx);
		onTenantTxCommit(() => {
			invalidateStaffSessionCache(input.userId, input.organizationId);
			if (!input.exceptSessionId) {
				wsBroker.disconnectUser(input.organizationId, input.userId, input.reason);
			}
		});
	} else {
		revokedCount = await withTenantWriteCtx(input.organizationId, run);
		invalidateStaffSessionCache(input.userId, input.organizationId);
		wsDisconnected = input.exceptSessionId
			? 0
			: wsBroker.disconnectUser(input.organizationId, input.userId, input.reason);
	}

	return { revokedCount, wsDisconnected };
}

export interface StaffSessionPublicView {
	id: string;
	sessionKey: string;
	keyId: string | null;
	deviceLabel: string | null;
	ipAddress: string | null;
	userAgent: string | null;
	expiresAt: string;
	revokedAt: string | null;
	revokedReason: string | null;
	lastSeenAt: string;
	createdAt: string;
}

export async function listStaffSessionsForUser(
	organizationId: string,
	userId: string,
	tx?: TenantDb,
): Promise<StaffSessionPublicView[]> {
	const run = async (dbTx: TenantDb) => {
		const rows = await dbTx
			.select({
				id: staffSessions.id,
				sessionKey: staffSessions.sessionKey,
				keyId: staffSessions.keyId,
				deviceLabel: staffSessions.deviceLabel,
				ipAddress: staffSessions.ipAddress,
				userAgent: staffSessions.userAgent,
				expiresAt: staffSessions.expiresAt,
				revokedAt: staffSessions.revokedAt,
				revokedReason: staffSessions.revokedReason,
				lastSeenAt: staffSessions.lastSeenAt,
				createdAt: staffSessions.createdAt,
			})
			.from(staffSessions)
			.where(
				and(
					eq(staffSessions.organizationId, organizationId),
					eq(staffSessions.userId, userId),
				),
			)
			.orderBy(desc(staffSessions.createdAt))
			.limit(25);

		return rows.map((row) => ({
			id: row.id,
			sessionKey: row.sessionKey,
			keyId: row.keyId,
			deviceLabel: row.deviceLabel,
			ipAddress: row.ipAddress,
			userAgent: row.userAgent,
			expiresAt: row.expiresAt.toISOString(),
			revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
			revokedReason: row.revokedReason,
			lastSeenAt: row.lastSeenAt.toISOString(),
			createdAt: row.createdAt.toISOString(),
		}));
	};

	return tx ? run(tx) : withTenantReadCtx(organizationId, run);
}

/**
 * Экстренный сброс всех активных сессий клиники (владелец: «Выйти на всех устройствах клиники»).
 */
export async function revokeAllClinicSessionsInOrg(input: {
	organizationId: string;
	actorUserId?: string | null | undefined;
	reason: string;
	exceptSessionId?: string | null | undefined;
	tx?: TenantDb | undefined;
}): Promise<{ revokedCount: number; affectedUsersCount: number }> {
	const now = new Date();
	const run = async (
		tx: TenantDb,
	): Promise<{
		revokedCount: number;
		affectedUserIds: string[];
	}> => {
		const sessionConds = [
			eq(staffSessions.organizationId, input.organizationId),
			isNull(staffSessions.revokedAt),
		];
		if (input.exceptSessionId) {
			sessionConds.push(ne(staffSessions.sessionKey, input.exceptSessionId));
		}

		const revokedRows = await tx
			.update(staffSessions)
			.set({
				revokedAt: now,
				revokedReason: input.reason,
			})
			.where(and(...sessionConds))
			.returning({ id: staffSessions.id, userId: staffSessions.userId });

		const userConds = [eq(users.organizationId, input.organizationId)];
		if (input.exceptSessionId) {
			userConds.push(
				or(
					isNull(users.currentSessionId),
					ne(users.currentSessionId, input.exceptSessionId),
				) ?? ne(users.currentSessionId, input.exceptSessionId),
			);
		}
		const updatedUsers = await tx
			.update(users)
			.set({
				currentSessionId: sql`'revoked-' || gen_random_uuid()::text`,
			})
			.where(and(...userConds))
			.returning({ id: users.id });

		const affectedSet = new Set<string>();
		for (const row of revokedRows) affectedSet.add(row.userId);
		for (const row of updatedUsers) affectedSet.add(row.id);

		try {
			await withSavepoint(tx, async (sp) => {
				await sp.insert(auditEvents).values({
					organizationId: input.organizationId,
					actorUserId: input.actorUserId ?? null,
					entityType: "organization",
					entityId: input.organizationId,
					action: "clinic_sessions_revoked_all",
					reason: `Экстренное завершение сессий всех сотрудников клиники (${input.reason}).`,
				});
			});
		} catch (auditErr) {
			logger.warn(
				{
					err: safeLogError(auditErr),
					organizationId: input.organizationId,
				},
				"Failed to record clinic-wide session revocation audit",
			);
		}

		return {
			revokedCount: revokedRows.length,
			affectedUserIds: Array.from(affectedSet),
		};
	};

	const notifyAfterCommit = (affectedUserIds: string[]): void => {
		invalidateStaffSessionCache(null, input.organizationId);
		for (const uid of affectedUserIds) {
			if (input.exceptSessionId && uid === input.actorUserId) continue;
			wsBroker.disconnectUser(input.organizationId, uid, input.reason);
		}
	};

	if (input.tx) {
		const res = await run(input.tx);
		onTenantTxCommit(() => {
			notifyAfterCommit(res.affectedUserIds);
		});
		return {
			revokedCount: res.revokedCount,
			affectedUsersCount: res.affectedUserIds.length,
		};
	}

	const res = await withTenantWriteCtx(input.organizationId, run);
	notifyAfterCommit(res.affectedUserIds);
	return {
		revokedCount: res.revokedCount,
		affectedUsersCount: res.affectedUserIds.length,
	};
}
