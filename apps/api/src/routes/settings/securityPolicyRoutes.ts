/**
 * apps/api/src/routes/settings/securityPolicyRoutes.ts
 *
 * Управление политикой безопасности клиники (4 тумблера 08W-B):
 * - GET /api/settings/security-policy
 * - PATCH /api/settings/security-policy
 * - POST /api/settings/security-policy/revoke-all-sessions (owner-only экстренный сброс сессий клиники)
 */

import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { withSavepoint } from "../../db/rls.js";
import { organizations } from "../../db/schema.js";
import {
	normalizeClinicSecurityPolicy,
	readClinicSecurityPolicyInTx,
	updateClinicSecurityPolicyBodySchema,
} from "../../security/clinicSecurityPolicy.js";
import { revokeAllClinicSessionsInOrg } from "../../security/staffSessionService.js";

const revokeAllClinicSessionsBodySchema = z
	.object({
		keepCurrent: z.boolean().optional(),
	})
	.strict();

export function registerSecurityPolicyRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/security-policy",
		permission: {
			anyOf: ["settings.read", "clinical.read", "schedule.read"],
		},
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ tx, principal, organizationId }) => {
			const snapshot = await readClinicSecurityPolicyInTx(tx, organizationId);
			return {
				ok: true,
				policy: snapshot.policy,
				clinicMode: snapshot.clinicMode,
				hasOwnerRecoveryKey: snapshot.hasOwnerRecoveryKey,
				ownerRecoveryKeyGeneratedAt: snapshot.ownerRecoveryKeyGeneratedAt,
				isOwner: principal.role.toLowerCase() === "owner",
			};
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/settings/security-policy",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
		},
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId, request, reply }) => {
			const parsed = updateClinicSecurityPolicyBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message:
						"Проверьте параметры безопасности: автоблокировка (0, 5, 15 или 30 мин), срок сессии (12 ч, 7 или 30 дней) и число устройств (от 1 до 5).",
				};
			}

			const current = await readClinicSecurityPolicyInTx(tx, organizationId);
			const nextPolicy = normalizeClinicSecurityPolicy(
				{
					...current.policy,
					...(parsed.data.autoLockMinutes !== undefined
						? { autoLockMinutes: parsed.data.autoLockMinutes }
						: {}),
					...(parsed.data.sessionTtlHours !== undefined
						? { sessionTtlHours: parsed.data.sessionTtlHours }
						: {}),
					...(parsed.data.maxConcurrentDevices !== undefined
						? { maxConcurrentDevices: parsed.data.maxConcurrentDevices }
						: {}),
				},
				current.clinicMode,
			);

			await tx
				.update(organizations)
				.set({
					securityPolicy: nextPolicy,
					updatedAt: new Date(),
				})
				.where(eq(organizations.id, organizationId));

			try {
				await withSavepoint(tx, (spTx) =>
					recordAuditEventInDb(
						organizationId,
						{
							entityType: "organization",
							entityId: organizationId,
							action: "clinic_security_policy_updated",
							actorUserId: principal.userId,
							reason: `Обновлена политика безопасности: автоблокировка ${nextPolicy.autoLockMinutes} мин, сессия ${nextPolicy.sessionTtlHours} ч, устройств до ${nextPolicy.maxConcurrentDevices}.`,
						},
						spTx,
					),
				);
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr, organizationId },
					"Не удалось записать аудит политики безопасности",
				);
			}

			return {
				ok: true,
				policy: nextPolicy,
				clinicMode: current.clinicMode,
				hasOwnerRecoveryKey: current.hasOwnerRecoveryKey,
				ownerRecoveryKeyGeneratedAt: current.ownerRecoveryKeyGeneratedAt,
				isOwner: principal.role.toLowerCase() === "owner",
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/security-policy/revoke-all-sessions",
		permission: {
			customCheck: (principal) => principal.role.toLowerCase() === "owner",
		},
		authOptions: {
			requireStaffToken: true,
			permissionDeniedCode: "Forbidden",
			permissionDeniedMessage:
				"Завершать сессии всех сотрудников клиники может только владелец.",
		},
		idempotency: "optional_header",
		bodySchema: revokeAllClinicSessionsBodySchema,
		handler: async ({ tx, principal, organizationId, body }) => {
			const keepCurrent = body.keepCurrent !== false;
			const result = await revokeAllClinicSessionsInOrg({
				organizationId,
				actorUserId: principal.userId,
				reason: "clinic_emergency_revoke_all",
				...(keepCurrent && principal.sessionId
					? { exceptSessionId: principal.sessionId }
					: {}),
				tx,
			});

			return {
				ok: true,
				revokedCount: result.revokedCount,
				affectedUsersCount: result.affectedUsersCount,
				message:
					result.revokedCount > 0
						? `Завершены входы на устройствах клиники (${result.revokedCount}).`
						: "Других активных входов в клинике не найдено.",
			};
		},
	});
}
