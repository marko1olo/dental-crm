import {
	staffAuthorityStateSchema,
	staffRoleSchema,
	updateStaffAuthorityGrantsSchema,
} from "@dental/shared";
import { asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { onTenantTxCommit, withSavepoint } from "../../../db/rls.js";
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
	invalidateRoleMatrixCache,
	requirePermission,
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

const roleMatrixBodySchema = z
	.object({
		matrix: z.record(
			staffRoleSchema,
			z.record(
				z.string().regex(/^[a-z0-9_.]+$/i, "Некорректный ключ права"),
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
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
	} as const;
	const staffWritePermission = {
		customCheck: async (
			_principal: unknown,
			request: FastifyRequest,
			reply: FastifyReply,
		) => Boolean(await requireSettingsMutationAccess(request, reply)),
	} as const;

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/staff/commissions",
		permission: { anyOf: ["settings.read", "payroll.read"] },
		authOptions: staffSettingsAuth,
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
			try {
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
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "doctor_commission",
								entityId: staffId,
								action: "STAFF_COMMISSION_UPDATED",
								actorUserId: principal.userId ?? null,
							},
							spTx,
						),
					);
				} catch (auditErr) {
					request.log.warn(
						{ error: auditErr },
						"Не удалось записать аудит комиссии врача",
					);
				}
				return rate;
			} catch (error) {
				const message = settingsDomainMessage(error);
				if (message.includes("DENTAL_STATE_PERSISTENCE")) {
					reply.code(503);
					return {
						error: "DoctorCommissionStorageUnavailable",
						reason: "state_persistence_off",
						message,
					};
				}
				request.log.error({ err: error }, "[настройки] ставка врача не сохранена");
				return staffMutationRejection(
					reply,
					error,
					doctorCommissionNotFoundMessage,
					doctorCommissionRejectedMessage,
					"DoctorCommission",
				);
			}
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId/authority",
		permission: "settings.write",
		authOptions: staffSettingsAuth,
		idempotency: "exempt_idempotent_put_or_delete",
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
			try {
				const state = await grantStaffAuthorityInDb(
					granter.organizationId,
					authorityStaffIdParam,
					input,
					tx,
				);
				onTenantTxCommit(() => {
					invalidateStaffSessionCache(authorityStaffIdParam, granter.organizationId);
				});
				return staffAuthorityStateSchema.parse(state);
			} catch (error) {
				return staffAuthorityMutationRejection(reply, error);
			}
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
		permission: staffWritePermission,
		authOptions: staffSettingsAuth,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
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

			const [org] = await tx
				.select()
				.from(schema.organizations)
				.where(eq(schema.organizations.id, orgId))
				.orderBy(asc(schema.organizations.id))
				.for("update")
				.limit(1);
			if (!org) {
				reply.code(404);
				return { error: "OrganizationNotFound", message: "Организация не найдена" };
			}
			const existingFlags = readFeatureFlagsRecord(org.workspaceFeatureFlags);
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

			onTenantTxCommit(() => {
				invalidateRoleMatrixCache(orgId);
				invalidateStaffSessionCache(undefined, orgId);
			});

			return { ok: true, matrix: updatedOverrides };
		},
	});
}
