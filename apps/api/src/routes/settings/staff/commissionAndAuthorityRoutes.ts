import {
	PERMISSION_DEFINITIONS,
	staffAuthorityStateSchema,
	staffRoleSchema,
	updateStaffAuthorityGrantsSchema,
} from "@dental/shared";
import { and, asc, desc, eq, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import { recordAuditWithMetaInTx } from "../../../db/auditQuery.js";
import { onTenantTxCommit } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import {
	listDoctorCommissionRatesInDb,
	setDoctorCommissionRateInDb,
} from "../../../db/settingsQuery.js";
import { grantStaffAuthorityInDb } from "../../../db/staffAuthorityQuery.js";
import {
	getRequestIdentity,
	invalidateStaffSessionCache,
} from "../../../security/identity.js";
import {
	BACKEND_TO_GRANULAR_PERMISSIONS_MAP,
	fetchRoleMatrixOverrides,
	invalidateRoleMatrixCache,
	PERMISSIONS,
	type Permission,
	requirePermission,
	roleHasPermission,
	roleHasPermissionWithOverrides,
} from "../../../security/permissions.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import {
	extractRouteParam,
	parseSettingsPayload,
	requireSettingsMutationAccess,
	settingsDomainMessage,
	staffAuthorityMutationRejection,
	staffMutationRejection,
} from "../helpers.js";
import {
	doctorCommissionNotFoundMessage,
	doctorCommissionRejectedMessage,
	doctorCommissionRouteValidationMessage,
	doctorCommissionValidationMessage,
	staffAuthorityEmptyUpdateMessage,
	staffAuthorityRouteValidationMessage,
	staffAuthoritySelfMessage,
	staffAuthorityUnverifiedMessage,
	staffAuthorityValidationMessage,
	updateDoctorCommissionSchema,
} from "../types.js";

const ALLOWED_ROLE_MATRIX_PERMISSION_KEYS: ReadonlySet<string> = new Set([
	...PERMISSIONS,
	...PERMISSION_DEFINITIONS.map((def) => def.key),
]);

const NON_EXECUTIVE_ROLES_NO_PNL: ReadonlySet<string> = new Set([
	"admin",
	"administrator",
	"system_admin",
	"registrar",
	"curator",
	"senior_admin",
	"assistant",
	"senior_nurse",
	"call_center_operator",
	"network_callcenter",
	"marketer",
	"dental_technician",
	"lab_technician",
]);

const PNL_SENSITIVE_KEYS: ReadonlySet<string> = new Set([
	"analytics.pnl",
	"analytics.fraud_audit",
	"finance.reports_pnl",
]);

const OWNER_ONLY_GRANT_KEYS: ReadonlySet<string> = new Set([
	"analytics.pnl",
	"analytics.fraud_audit",
	"finance.reports_pnl",
	"system.it_admin",
	"system.secrets.read",
	"system.secrets.write",
]);

const GRANULAR_TO_BACKEND_PERMISSIONS_MAP: ReadonlyMap<string, readonly Permission[]> = (() => {
	const map = new Map<string, Permission[]>();
	for (const [backendPerm, granularList] of Object.entries(BACKEND_TO_GRANULAR_PERMISSIONS_MAP)) {
		const matched = PERMISSIONS.find((p) => p === backendPerm);
		if (!matched) continue;
		for (const gKey of granularList) {
			const existing = map.get(gKey) ?? [];
			existing.push(matched);
			map.set(gKey, existing);
		}
	}
	return map;
})();

function isGrantedAccessValue(value: string | boolean): boolean {
	return value !== "none" && value !== false;
}

function validateRoleMatrixEscalation(
	actorRole: string | null | undefined,
	matrix: Record<string, Record<string, string | boolean>>,
): string | null {
	const normalizedActor = (actorRole ?? "").trim().toLowerCase();
	const isOwner = normalizedActor === "owner";

	for (const [targetRole, perms] of Object.entries(matrix)) {
		const normalizedTarget = targetRole.trim().toLowerCase();
		for (const [permKey, permValue] of Object.entries(perms)) {
			if (!isGrantedAccessValue(permValue)) continue;
			if (NON_EXECUTIVE_ROLES_NO_PNL.has(normalizedTarget) && PNL_SENSITIVE_KEYS.has(permKey)) {
				return `Роль «${targetRole}» не может получать доступ к финансовой аналитике (${permKey}).`;
			}
			if (!isOwner) {
				if (OWNER_ONLY_GRANT_KEYS.has(permKey)) {
					return `Только владелец клиники может выдавать право «${permKey}».`;
				}
				const directBackend = PERMISSIONS.find((p) => p === permKey);
				const requiredBackend = directBackend
					? [directBackend]
					: (GRANULAR_TO_BACKEND_PERMISSIONS_MAP.get(permKey) ?? []);
				for (const reqPerm of requiredBackend) {
					if (!roleHasPermission(normalizedActor, reqPerm)) {
						return `Нельзя выдать право «${permKey}», превышающее полномочия вашей роли.`;
					}
				}
			}
		}
	}
	return null;
}

const roleMatrixBodySchema = z
	.object({
		matrix: z.record(
			staffRoleSchema,
			z.record(
				z.string().refine((key) => ALLOWED_ROLE_MATRIX_PERMISSION_KEYS.has(key), {
					message: "Неизвестный ключ права доступа",
				}),
				z.union([z.enum(["none", "read", "own", "full"]), z.boolean()]),
			),
		),
	})
	.strict();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readFeatureFlagsRecord(raw: unknown): Record<string, unknown> {
	return isPlainRecord(raw) ? raw : {};
}

function readRoleMatrixOverrides(
	raw: unknown,
): Record<string, Record<string, string | boolean>> {
	const flags = readFeatureFlagsRecord(raw);
	const overrides = flags.roleMatrixOverrides;
	if (!isPlainRecord(overrides)) return {};
	const parsed: Record<string, Record<string, string | boolean>> = {};
	for (const [role, perms] of Object.entries(overrides)) {
		if (!isPlainRecord(perms)) continue;
		const roleMap: Record<string, string | boolean> = {};
		for (const [permKey, permVal] of Object.entries(perms)) {
			if (typeof permVal === "string" || typeof permVal === "boolean") {
				roleMap[permKey] = permVal;
			}
		}
		parsed[role] = roleMap;
	}
	return parsed;
}

export function registerStaffCommissionAndAuthorityRoutes(app: FastifyInstance): void {
	const staffSettingsAuth = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	} as const;
	const staffWritePermission = {
		customCheck: async (
			_principal: unknown,
			request: FastifyRequest,
			reply: FastifyReply,
		) => Boolean(await requireSettingsMutationAccess(request, reply)),
	} as const;
	const ownerOnlyMatrixPermission = {
		customCheck: async (
			_principal: unknown,
			request: FastifyRequest,
			reply: FastifyReply,
		) =>
			Boolean(
				await requireSettingsMutationAccess(request, reply, {
					requireOwner: true,
				}),
			),
	} as const;

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/staff/commissions",
		permission: { anyOf: ["settings.read", "payroll.read"] },
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ tx, organizationId }) => {
			const commissions = await listDoctorCommissionRatesInDb(organizationId, tx);
			return { commissions };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId/commission",
		permission: staffWritePermission,
		authOptions: staffSettingsAuth,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			const message = settingsDomainMessage(error);
			if (message.includes("DENTAL_STATE_PERSISTENCE")) {
				await reply.code(503).send({
					error: "DoctorCommissionStorageUnavailable",
					reason: "state_persistence_off",
					message,
				});
				return true;
			}
			reply.log.error({ err: error }, "[настройки] ставка врача не сохранена");
			await reply.send(
				staffMutationRejection(
					reply,
					error,
					doctorCommissionNotFoundMessage,
					doctorCommissionRejectedMessage,
					"DoctorCommission",
				),
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const commissionStaffIdParam = extractRouteParam(request.params, "staffId");
			if (!commissionStaffIdParam || !isValidUuid(commissionStaffIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: doctorCommissionRouteValidationMessage,
				};
			}
			const staffId = commissionStaffIdParam;
			const input = parseSettingsPayload(updateDoctorCommissionSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: doctorCommissionValidationMessage,
				};
			}
			await tx
				.select({ id: schema.users.id })
				.from(schema.users)
				.where(
					and(
						eq(schema.users.id, staffId),
						eq(schema.users.organizationId, orgId),
					),
				)
				.orderBy(asc(schema.users.id))
				.for("no key update")
				.limit(1);

			const [prevRow] = await tx
				.select({
					commissionPct: schema.doctorCommissions.commissionPct,
					commissionPercent: schema.doctorCommissions.commissionPercent,
					materialCostDeductionPct:
						schema.doctorCommissions.materialCostDeductionPct,
					labCostDeductionPct: schema.doctorCommissions.labCostDeductionPct,
				})
				.from(schema.doctorCommissions)
				.where(
					and(
						eq(schema.doctorCommissions.organizationId, orgId),
						or(
							eq(schema.doctorCommissions.userId, staffId),
							eq(schema.doctorCommissions.doctorId, staffId),
						),
						eq(schema.doctorCommissions.isActive, true),
					),
				)
				.orderBy(
					desc(schema.doctorCommissions.effectiveFrom),
					desc(schema.doctorCommissions.createdAt),
				)
				.limit(1);

			const prevCommissionPct =
				prevRow?.commissionPct?.trim() ||
				prevRow?.commissionPercent?.trim() ||
				null;
			const oldState = prevRow
				? {
						commissionPct: prevCommissionPct,
						materialCostDeductionPct: prevRow.materialCostDeductionPct ?? "0",
						labCostDeductionPct: prevRow.labCostDeductionPct ?? "0",
					}
				: null;

			const rate = await setDoctorCommissionRateInDb(
				orgId,
				staffId,
				input.commissionPct,
				{
					materialCostDeductionPct: input.materialCostDeductionPct,
					labCostDeductionPct: input.labCostDeductionPct,
				},
				tx,
			);
			const newState = {
				commissionPct: rate.commissionPct,
				materialCostDeductionPct: rate.materialCostDeductionPct,
				labCostDeductionPct: rate.labCostDeductionPct,
			};
			const diffReason = oldState
				? `${oldState.commissionPct ?? "не задана"}% → ${newState.commissionPct}% (материалы: ${oldState.materialCostDeductionPct}% → ${newState.materialCostDeductionPct}%, ЗТЛ: ${oldState.labCostDeductionPct}% → ${newState.labCostDeductionPct}%)`
				: `не задана → ${newState.commissionPct}% (материалы: ${newState.materialCostDeductionPct}%, ЗТЛ: ${newState.labCostDeductionPct}%)`;

			try {
				await recordAuditWithMetaInTx(tx, orgId, {
					entityType: "doctor_commission",
					entityId: staffId,
					action: "STAFF_COMMISSION_UPDATED",
					actorUserId: principal.userId ?? null,
					reason: diffReason,
					ipAddress: request.ip ?? null,
					meta: {
						oldState,
						newState,
					},
				});
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит комиссии врача",
				);
			}
			return rate;
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId/authority",
		permission: "settings.write",
		authOptions: staffSettingsAuth,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			await reply.send(staffAuthorityMutationRejection(reply, error));
			return true;
		},
		handler: async ({ tx, request, reply }) => {
			if (!getRequestIdentity(request).verified) {
				reply.code(401);
				return {
					error: "VerifiedOrganizationRequired",
					message: staffAuthorityUnverifiedMessage,
				};
			}

			const granter = await requirePermission(tx, request, reply, "settings.write");
			if (!granter) return;

			const authorityStaffIdParam = extractRouteParam(request.params, "staffId");
			if (!authorityStaffIdParam || !isValidUuid(authorityStaffIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: staffAuthorityRouteValidationMessage,
				};
			}
			if (authorityStaffIdParam === granter.userId) {
				reply.code(403);
				return {
					error: "StaffAuthoritySelfGrantRejected",
					reason: "self_grant",
					message: staffAuthoritySelfMessage,
				};
			}
			const input = parseSettingsPayload(updateStaffAuthorityGrantsSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffAuthorityValidationMessage,
				};
			}
			if (Object.keys(input).length === 0) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffAuthorityEmptyUpdateMessage,
				};
			}
			if (granter.role.toLowerCase().trim() !== "owner") {
				const overrides = await fetchRoleMatrixOverrides(granter.organizationId, tx);
				const [granterRow] = await tx
					.select({
						canSignMedicalRecords: schema.users.canSignMedicalRecords,
						canManageMoney: schema.users.canManageMoney,
						canManageImports: schema.users.canManageImports,
						isMedicalWorker: schema.users.isMedicalWorker,
						specialties: schema.users.specialties,
					})
					.from(schema.users)
					.where(
						and(
							eq(schema.users.id, granter.userId),
							eq(schema.users.organizationId, granter.organizationId),
						),
					)
					.limit(1);
				const granterIdentity = getRequestIdentity(request);
				const granterClinicalContext = {
					clinicalRole: granterIdentity.clinicalRole ?? null,
					canSignMedicalRecords: Boolean(granterRow?.canSignMedicalRecords),
					isMedicalWorker: granterRow?.isMedicalWorker,
					specialties: granterRow?.specialties ?? null,
				};
				if (
					input.canSignMedicalRecords === true &&
					(!roleHasPermissionWithOverrides(
						granter.role,
						"clinical.write",
						overrides,
						granterClinicalContext,
					) ||
						!granterRow?.canSignMedicalRecords)
				) {
					reply.code(403);
					return {
						error: "PermissionEscalationForbidden",
						message: "Нельзя выдать право подписи меддокументации без собственных клинических полномочий.",
					};
				}
				if (
					input.canManageMoney === true &&
					(!roleHasPermissionWithOverrides(
						granter.role,
						"finance.write",
						overrides,
						granterClinicalContext,
					) ||
						!granterRow?.canManageMoney)
				) {
					reply.code(403);
					return {
						error: "PermissionEscalationForbidden",
						message: "Нельзя выдать право работы с кассой без собственных финансовых полномочий.",
					};
				}
				if (input.canManageImports === true && !granterRow?.canManageImports) {
					reply.code(403);
					return {
						error: "PermissionEscalationForbidden",
						message: "Нельзя выдать право импорта данных без собственных полномочий на импорт.",
					};
				}
			}
			const [prevUser] = await tx
				.select({
					role: schema.users.role,
					canSignMedicalRecords: schema.users.canSignMedicalRecords,
					canManageMoney: schema.users.canManageMoney,
					canManageImports: schema.users.canManageImports,
				})
				.from(schema.users)
				.where(
					and(
						eq(schema.users.id, authorityStaffIdParam),
						eq(schema.users.organizationId, granter.organizationId),
					),
				)
				.orderBy(asc(schema.users.id))
				.for("no key update")
				.limit(1);
			const oldState = prevUser
				? {
						role: prevUser.role,
						canSignMedicalRecords: prevUser.canSignMedicalRecords,
						canManageMoney: prevUser.canManageMoney,
						canManageImports: prevUser.canManageImports,
					}
				: null;

			const state = await grantStaffAuthorityInDb(
				granter.organizationId,
				authorityStaffIdParam,
				input,
				tx,
			);
			try {
				await recordAuditWithMetaInTx(tx, granter.organizationId, {
					entityType: "staff_authority",
					entityId: authorityStaffIdParam,
					action: "STAFF_AUTHORITY_UPDATED",
					actorUserId: granter.userId,
					ipAddress: request.ip ?? null,
					reason: JSON.stringify(input),
					meta: {
						oldState,
						newState: {
							role: state.role,
							canSignMedicalRecords: state.grants.canSignMedicalRecords,
							canManageMoney: state.grants.canManageMoney,
							canManageImports: state.grants.canManageImports,
						},
					},
				});
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит полномочий сотрудника",
				);
			}
			onTenantTxCommit(() => {
				invalidateStaffSessionCache(authorityStaffIdParam, granter.organizationId);
			});
			return staffAuthorityStateSchema.parse(state);
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/role-matrix",
		permission: { anyOf: ["settings.read", "settings.write"] },
		authOptions: staffSettingsAuth,
		handler: async ({ tx, organizationId: orgId }) => {
			const [org] = await tx
				.select()
				.from(schema.organizations)
				.where(eq(schema.organizations.id, orgId))
				.limit(1);
			const roleMatrix = readRoleMatrixOverrides(org?.workspaceFeatureFlags);
			return { ok: true, matrix: roleMatrix };
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/role-matrix",
		permission: ownerOnlyMatrixPermission,
		authOptions: staffSettingsAuth,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			if (!principal.userId) {
				reply.code(401);
				return {
					error: "StaffAuthRequired",
					message: "Требуется личная авторизация владельца клиники.",
				};
			}
			if (principal.role.trim().toLowerCase() !== "owner") {
				reply.code(403);
				return {
					error: "PermissionEscalationForbidden",
					message: "Изменять матрицу прав доступа может только владелец клиники.",
				};
			}
			const parsedMatrix = roleMatrixBodySchema.safeParse(request.body);
			if (!parsedMatrix.success) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message:
						parsedMatrix.error.issues[0]?.message ||
						"Некорректная структура матрицы прав ролей.",
				};
			}

			const updatedOverrides = parsedMatrix.data.matrix;
			const escalationError = validateRoleMatrixEscalation(principal.role, updatedOverrides);
			if (escalationError) {
				reply.code(403);
				return {
					error: "PermissionEscalationForbidden",
					message: escalationError,
				};
			}

			const [org] = await tx
				.select()
				.from(schema.organizations)
				.where(eq(schema.organizations.id, orgId))
				.orderBy(asc(schema.organizations.id))
				.for("no key update")
				.limit(1);
			if (!org) {
				reply.code(404);
				return { error: "OrganizationNotFound", message: "Организация не найдена" };
			}
			const existingFlags = readFeatureFlagsRecord(org.workspaceFeatureFlags);
			const oldRoleMatrix = readRoleMatrixOverrides(org.workspaceFeatureFlags);
			await tx
				.update(schema.organizations)
				.set({
					workspaceFeatureFlags: {
						...existingFlags,
						roleMatrixOverrides: updatedOverrides,
					},
					updatedAt: new Date(),
				})
				.where(eq(schema.organizations.id, orgId));

			try {
				await recordAuditWithMetaInTx(tx, orgId, {
					entityType: "role_matrix",
					entityId: orgId,
					action: "ROLE_MATRIX_UPDATED",
					actorUserId: principal.userId ?? null,
					ipAddress: request.ip ?? null,
					reason: `Обновлены роли: ${Object.keys(updatedOverrides).join(", ")}`,
					meta: {
						oldState: oldRoleMatrix,
						newState: updatedOverrides,
					},
				});
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит обновления матрицы прав",
				);
			}

			onTenantTxCommit(() => {
				invalidateRoleMatrixCache(orgId);
				invalidateStaffSessionCache(undefined, orgId);
			});

			return { ok: true, matrix: updatedOverrides };
		},
	});
}
