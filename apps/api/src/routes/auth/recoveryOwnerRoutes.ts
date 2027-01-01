/**
 * apps/api/src/routes/auth/recoveryOwnerRoutes.ts
 *
 * Восстановление владельца клиники (08W-B):
 * - POST /api/auth/owner/recovery-key/generate (owner-only, 12 слов BIP-39 SSOT)
 * - POST /api/auth/owner/recovery-key/reset (public, rate-limit 5/60мин, single-use)
 * - POST /api/auth/owner/local-physical-reset (strict loopback + HMAC dente-hw-agent)
 */

import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	definePublicRoute,
	defineStreamRoute,
} from "../../core/routeFactories.js";
import { onTenantTxCommit, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	authRecoveryTokens,
	organizations,
	users,
} from "../../db/schema.js";
import { revokeAllStaffSessionsForUser } from "../../security/staffSessionService.js";
import {
	generateMnemonic,
	validateMnemonic,
} from "../../services/cloudBackup/bip39AndKdf.js";
import { hashCredential, verifyCredential } from "../../utils/cryptoHelper.js";
import { timingSafeSecretEqual } from "../../utils/timingSafeSecretEqual.js";
import {
	consumeHourlyLimit,
	isStrictlyLoopbackRequest,
	LOCAL_RESET_CHALLENGE_TTL_MS,
	lookupActiveOwnerByIdentifier,
	normalizeBip39Phrase,
	ownerBip39ResetBodySchema,
	ownerLocalPhysicalResetBodySchema,
	PreTenantPolicyError,
	RECOVERY_BIP39_MAX_GLOBAL_ID_HOUR,
	RECOVERY_BIP39_MAX_PER_HOUR,
	RECOVERY_BIP39_MAX_PER_IP_HOUR,
	recoveryBip39RateMap,
	sha256Hex,
	signLocalPhysicalResetChallenge,
	usedLocalResetChallenges,
} from "./recoveryHelpers.js";
import { authFailureDelay, replyPreTenantPolicyFailure } from "./tokenHelpers.js";

export function registerOwnerRecoveryRoutes(app: FastifyInstance): void {
	// ─── 1. Owner-Only: Generate 12-Word BIP-39 Recovery Sheet (shown ONCE) ──────
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/auth/owner/recovery-key/generate",
		permission: {
			customCheck: (principal) => principal.role.toLowerCase() === "owner",
		},
		authOptions: {
			requireStaffToken: true,
			permissionDeniedCode: "Forbidden",
			permissionDeniedMessage:
				"Выпускать лист восстановления клиники может только владелец.",
		},
		handler: async ({ runWriteTx, principal, organizationId, reply }) => {
			if (principal.role.toLowerCase() !== "owner") {
				reply.code(403);
				return {
					error: "Forbidden",
					message:
						"Выпускать лист восстановления клиники может только владелец.",
				};
			}

			// REUSE-FIRST (8bs): canonical BIP-39 12-word generator from cloudBackup/bip39AndKdf.ts
			const mnemonic = generateMnemonic();
			const normalized = normalizeBip39Phrase(mnemonic);
			const keyHash = await hashCredential(normalized);
			const generatedAt = new Date();

			const clinicName = await runWriteTx(async (tx) => {
				const [updatedOrg] = await tx
					.update(organizations)
					.set({
						ownerRecoveryKeyHash: keyHash,
						ownerRecoveryKeyGeneratedAt: generatedAt,
						updatedAt: generatedAt,
					})
					.where(eq(organizations.id, organizationId))
					.returning({ name: organizations.name });

				if (!updatedOrg) {
					return null;
				}

				await tx.insert(auditEvents).values({
					organizationId,
					actorUserId: principal.userId,
					entityType: "organization",
					entityId: organizationId,
					action: "owner_recovery_key_generated",
					reason:
						"Владелец выпустил новый аварийный лист восстановления (12 слов).",
				});

				return updatedOrg.name;
			});

			if (clinicName === null) {
				reply.code(404);
				return {
					error: "OrganizationNotFound",
					message: "Организация не найдена.",
				};
			}

			return {
				ok: true,
				words: mnemonic.split(" "),
				mnemonic,
				generatedAt: generatedAt.toISOString(),
				clinicName,
			};
		},
	});

	// ─── 2. Public: Reset Owner Password using 12-Word BIP-39 Recovery Phrase ────
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/owner/recovery-key/reset",
		handler: async ({ request, reply }) => {
			const parsed = ownerBip39ResetBodySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Укажите логин владельца или клиники, все 12 слов с листа восстановления и новый пароль (от 8 символов).",
				});
			}

			const normalizedId = parsed.data.identifier.toLowerCase();
			const clientIp = (request.ip || "unknown").trim();

			const ipIdKey = `bip39-ip-id:${clientIp}:${normalizedId}`;
			const ipIdLimit = consumeHourlyLimit(
				recoveryBip39RateMap,
				ipIdKey,
				RECOVERY_BIP39_MAX_PER_HOUR,
			);
			const ipLimit = consumeHourlyLimit(
				recoveryBip39RateMap,
				`bip39-ip:${clientIp}`,
				RECOVERY_BIP39_MAX_PER_IP_HOUR,
			);
			const globalIdLimit = consumeHourlyLimit(
				recoveryBip39RateMap,
				`bip39-id:${normalizedId}`,
				RECOVERY_BIP39_MAX_GLOBAL_ID_HOUR,
			);
			if (!ipIdLimit.allowed || !ipLimit.allowed || !globalIdLimit.allowed) {
				const retryAfter = Math.max(
					ipIdLimit.retryAfterSeconds,
					ipLimit.retryAfterSeconds,
					globalIdLimit.retryAfterSeconds,
				);
				reply.header("Retry-After", String(retryAfter));
				return reply.code(429).send({
					error: "RateLimitExceeded",
					message:
						"Слишком много попыток восстановления по 12 словам. Повторите попытку через час.",
					retryAfter,
				});
			}

			const NEUTRAL_BIP39_FAILURE = {
				error: "InvalidRecoveryKey",
				message:
					"Фраза восстановления не подходит. Проверьте порядок и написание всех 12 слов.",
			} as const;

			const normalizedPhrase = normalizeBip39Phrase(parsed.data.recoveryPhrase);
			if (!validateMnemonic(normalizedPhrase)) {
				await authFailureDelay();
				return reply.code(401).send(NEUTRAL_BIP39_FAILURE);
			}

			let matched: Awaited<ReturnType<typeof lookupActiveOwnerByIdentifier>>;
			try {
				matched = await lookupActiveOwnerByIdentifier(parsed.data.identifier);
			} catch (err: unknown) {
				if (err instanceof PreTenantPolicyError) {
					return replyPreTenantPolicyFailure(request, reply, err.context);
				}
				throw err;
			}
			if (!matched || !matched.org.ownerRecoveryKeyHash) {
				await authFailureDelay();
				return reply.code(401).send(NEUTRAL_BIP39_FAILURE);
			}

			const keyMatches = await verifyCredential(
				normalizedPhrase,
				matched.org.ownerRecoveryKeyHash,
			);
			if (!keyMatches) {
				await authFailureDelay();
				return reply.code(401).send(NEUTRAL_BIP39_FAILURE);
			}

			recoveryBip39RateMap.delete(ipIdKey);

			const newPasswordHash = await hashCredential(parsed.data.newPassword);
			const phraseAuditHash = sha256Hex(normalizedPhrase);

			const txResult = await withTenantWriteCtx(matched.org.id, async (tx) => {
				const [lockedOrg] = await tx
					.select({
						id: organizations.id,
						ownerRecoveryKeyHash: organizations.ownerRecoveryKeyHash,
					})
					.from(organizations)
					.where(eq(organizations.id, matched.org.id))
					.orderBy(asc(organizations.id))
					.for("no key update");

				if (!lockedOrg?.ownerRecoveryKeyHash) {
					return "already_used" as const;
				}

				const now = new Date();
				await tx
					.update(organizations)
					.set({
						ownerRecoveryKeyHash: null,
						updatedAt: now,
					})
					.where(eq(organizations.id, matched.org.id));

				await tx
					.update(users)
					.set({
						passwordHash: newPasswordHash,
						mustChangePassword: false,
					})
					.where(
						and(
							eq(users.id, matched.owner.id),
							eq(users.organizationId, matched.org.id),
						),
					);

				await tx.insert(authRecoveryTokens).values({
					organizationId: matched.org.id,
					userId: matched.owner.id,
					tokenHash: phraseAuditHash,
					channel: "owner_bip39",
					expiresAt: now,
					usedAt: now,
					requestIp: clientIp,
				});

				await revokeAllStaffSessionsForUser({
					organizationId: matched.org.id,
					userId: matched.owner.id,
					reason: "owner_bip39_recovery_reset",
					actorUserId: matched.owner.id,
					tx,
				});

				await tx.insert(auditEvents).values({
					organizationId: matched.org.id,
					actorUserId: matched.owner.id,
					entityType: "user",
					entityId: matched.owner.id,
					action: "owner_recovery_key_reset",
					reason:
						"Пароль владельца восстановлен по 12-словному листу восстановления. Лист погашен.",
				});

				return "ok" as const;
			});

			if (txResult === "already_used") {
				return reply.code(409).send({
					error: "RecoveryKeyAlreadyUsed",
					message:
						"Этот лист восстановления уже использован. Выпустите новый после входа.",
				});
			}

			return reply.code(200).send({
				ok: true,
				requiresKeyReissue: true,
				message:
					"Пароль владельца обновлён, все прежние входы завершены. Распечатайте новый лист восстановления в настройках безопасности.",
			});
		},
	});

	// ─── 3. Local Physical Reset on Master PC (Strict Loopback + Electron hw-agent) ─
	definePublicRoute(app, {
		method: "POST",
		path: "/api/auth/owner/local-physical-reset",
		handler: async ({ request, reply }) => {
			if (!isStrictlyLoopbackRequest(request)) {
				return reply.code(403).send({
					error: "LoopbackOnlyForbidden",
					message:
						"Локальный сброс пароля владельца работает только непосредственно на главном компьютере клиники и недоступен по сети.",
				});
			}

			const parsed = ownerLocalPhysicalResetBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						"Проверьте логин владельца, новый пароль (от 8 символов) и подтверждение локального приложения.",
				});
			}

			const hwToken = process.env.DENTE_HW_AGENT_TOKEN?.trim() || "";
			if (!hwToken) {
				return reply.code(403).send({
					error: "HwAgentNotConfigured",
					message:
						"Локальный сброс доступен только при запущенном настольном приложении DENTE на главном компьютере.",
				});
			}

			const expectedSig = signLocalPhysicalResetChallenge(
				hwToken,
				parsed.data.identifier,
				parsed.data.hwAgentChallenge,
			);
			if (!timingSafeSecretEqual(parsed.data.hwAgentSignature, expectedSig)) {
				await authFailureDelay();
				return reply.code(403).send({
					error: "InvalidHwAgentSignature",
					message:
						"Не удалось подтвердить права администратора этого компьютера.",
				});
			}

			const challengeKey = sha256Hex(parsed.data.hwAgentChallenge);
			if (usedLocalResetChallenges.has(challengeKey)) {
				return reply.code(409).send({
					error: "ChallengeReplayed",
					message:
						"Это подтверждение уже использовано. Повторите сброс заново.",
				});
			}

			let matched: Awaited<ReturnType<typeof lookupActiveOwnerByIdentifier>>;
			try {
				matched = await lookupActiveOwnerByIdentifier(parsed.data.identifier);
			} catch (err: unknown) {
				if (err instanceof PreTenantPolicyError) {
					return replyPreTenantPolicyFailure(request, reply, err.context);
				}
				throw err;
			}
			if (!matched) {
				await authFailureDelay();
				return reply.code(404).send({
					error: "OwnerNotFound",
					message: "Учётная запись владельца с таким логином не найдена.",
				});
			}

			const newPasswordHash = await hashCredential(parsed.data.newPassword);
			const now = new Date();

			const txOutcome = await withTenantWriteCtx(matched.org.id, async (tx) => {
				await tx.execute(
					sql`SELECT pg_advisory_xact_lock(hashtextextended(${`local_physical_reset:${matched.org.id}:${challengeKey}`}, 0))`,
				);
				const [existingChallenge] = await tx
					.select({ id: authRecoveryTokens.id })
					.from(authRecoveryTokens)
					.where(
						and(
							eq(authRecoveryTokens.organizationId, matched.org.id),
							eq(authRecoveryTokens.tokenHash, challengeKey),
							eq(authRecoveryTokens.channel, "local_uac"),
						),
					)
					.limit(1);
				if (existingChallenge) {
					return "replayed" as const;
				}

				await tx
					.update(users)
					.set({
						passwordHash: newPasswordHash,
						mustChangePassword: false,
					})
					.where(
						and(
							eq(users.id, matched.owner.id),
							eq(users.organizationId, matched.org.id),
						),
					);

				await tx.insert(authRecoveryTokens).values({
					organizationId: matched.org.id,
					userId: matched.owner.id,
					tokenHash: challengeKey,
					channel: "local_uac",
					expiresAt: now,
					usedAt: now,
					requestIp: request.ip || null,
				});

				await revokeAllStaffSessionsForUser({
					organizationId: matched.org.id,
					userId: matched.owner.id,
					reason: "owner_local_physical_reset",
					actorUserId: matched.owner.id,
					tx,
				});

				await tx.insert(auditEvents).values({
					organizationId: matched.org.id,
					actorUserId: matched.owner.id,
					entityType: "user",
					entityId: matched.owner.id,
					action: "owner_local_physical_reset",
					reason:
						"Локальный физический сброс пароля владельца с подтверждением прав администратора компьютера.",
				});

				onTenantTxCommit(() => {
					usedLocalResetChallenges.set(
						challengeKey,
						true,
						LOCAL_RESET_CHALLENGE_TTL_MS,
					);
				});

				return "ok" as const;
			});

			if (txOutcome === "replayed") {
				return reply.code(409).send({
					error: "ChallengeReplayed",
					message:
						"Это подтверждение уже использовано. Повторите сброс заново.",
				});
			}

			return reply.code(200).send({
				ok: true,
				message:
					"Пароль владельца обновлён на этом компьютере. Все прежние входы завершены.",
			});
		},
	});
}
