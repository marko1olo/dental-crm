/**
 * apps/api/src/security/staffSessionService.ts
 *
 * Единый SSOT жизненного цикла сессий персонала (`staff_sessions` + `users.current_session_id` +
 * кэш `BoundedTtlMap` + разрыв WebSocket через `wsBroker.disconnectUser`).
 */

import crypto from "node:crypto";
import { and, desc, eq, isNull, ne, or } from "drizzle-orm";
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
	const ttlSeconds = input.ttlSeconds ?? DEFAULT_STAFF_SESSION_TTL_SECONDS;
	const sessionId = input.sessionId ?? crypto.randomUUID();
	const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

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

	const { token, keyId } = signTokenWithKeyRing(payload, ttlSeconds);
	const tokenHash = hashSessionToken(token);
	const meta = readRequestMeta(input.request);

	const persist = async (tx: TenantDb): Promise<void> => {
		if (input.updateUserCurrentSession !== false && UUID_PATTERN.test(input.user.id)) {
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
				})
				.onConflictDoUpdate({
					target: [staffSessions.organizationId, staffSessions.tokenHash],
					set: {
						sessionKey: sessionId,
						keyId,
						expiresAt,
						revokedAt: null,
						revokedReason: null,
						lastSeenAt: new Date(),
					},
				});
		}
	};

	if (input.tx) {
		await persist(input.tx);
		onTenantTxCommit(() => {
			invalidateStaffSessionCache(input.user.id, input.organizationId);
		});
	} else {
		await withTenantWriteCtx(input.organizationId, persist);
		invalidateStaffSessionCache(input.user.id, input.organizationId);
	}

	return {
		staffToken: token,
		sessionId,
		keyId,
		tokenHash,
		expiresAt,
	};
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
