import {
	createStaffMemberSchema,
	evaluatePasswordEntropy,
	staffMemberSchema,
	updateStaffWorkingHoursSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	type TenantMutationContext,
} from "../../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { withSavepoint } from "../../../db/rls.js";
import {
	createStaffMemberInDb,
	deactivateStaffMemberInDb,
	getClinicSettingsFromDb,
	updateStaffCredentialsInDb,
	updateStaffMemberProfileInDb,
	updateStaffWorkingHoursInDb,
} from "../../../db/settingsQuery.js";
import { safeLogError } from "../../../observability/logger.js";
import { hashCredential } from "../../../utils/cryptoHelper.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import {
	extractRouteParam,
	parseSettingsPayload,
	staffMutationRejection,
	staffWorkingHoursRejection,
} from "../helpers.js";
import {
	staffCreateValidationMessage,
	staffCredentialsEmptyUpdateMessage,
	staffCredentialsValidationMessage,
	staffDeactivateNotFoundMessage,
	staffDeactivateRejectedMessage,
	staffDeactivateRouteValidationMessage,
	staffProfileEmptyUpdateMessage,
	staffProfileNotFoundMessage,
	staffProfileRejectedMessage,
	staffProfileRouteValidationMessage,
	staffProfileValidationMessage,
	staffWorkingHoursRouteValidationMessage,
	staffWorkingHoursValidationMessage,
	updateStaffCredentialsSchema,
	updateStaffMemberProfileSchema,
} from "../types.js";

const staffSettingsMutationSchema = {
	description:
		"Staff settings mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
} as const;

const staffSettingsAuthOptions = {
	requireStaffToken: true,
	allowAdminSecretBypass: true,
} as const;

export function registerStaffMemberRoutes(app: FastifyInstance): void {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/staff",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		idempotency: "optional_header",
		schema: staffSettingsMutationSchema,
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const input = parseSettingsPayload(createStaffMemberSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffCreateValidationMessage,
				};
			}
			const created = await createStaffMemberInDb(orgId, input, tx);
			try {
				await withSavepoint(tx, (spTx) =>
					recordAuditEventInDb(
						orgId,
						{
							entityType: "user",
							entityId: created.id,
							action: "STAFF_CREATED",
							actorUserId: principal.userId,
						},
						spTx,
					),
				);
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит создания сотрудника",
				);
			}
			reply.code(201);
			return staffMemberSchema.parse(created);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/staff/:staffId/credentials",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		idempotency: "optional_header",
		schema: staffSettingsMutationSchema,
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const staffIdParam = extractRouteParam(request.params, "staffId");
			if (!staffIdParam || !isValidUuid(staffIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: "Некорректный ID сотрудника.",
				};
			}
			const staffId = staffIdParam;

			const input = parseSettingsPayload(updateStaffCredentialsSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffCredentialsValidationMessage,
				};
			}
			const { email, password, pinCode } = input;
			if (!email && !password && !pinCode) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffCredentialsEmptyUpdateMessage,
				};
			}

			const updates: {
				email?: string;
				passwordHash?: string;
				pinCodeHash?: string;
				passwordEntropyBits?: number;
			} = {};
			if (email) updates.email = email.toLowerCase().trim();
			if (password) {
				const entropy = evaluatePasswordEntropy(password);
				updates.passwordHash = await hashCredential(password);
				updates.passwordEntropyBits = entropy.effectiveEntropyBits;
			}
			if (pinCode) updates.pinCodeHash = await hashCredential(pinCode);

			try {
				await updateStaffCredentialsInDb(orgId, staffId, updates, tx);
				if (password || pinCode) {
					const { revokeAllStaffSessionsForUser } = await import(
						"../../../security/staffSessionService.js"
					);
					await revokeAllStaffSessionsForUser({
						organizationId: orgId,
						userId: staffId,
						reason: "credentials_updated",
						actorUserId: principal.userId,
						tx,
					});
				}
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "user",
								entityId: staffId,
								action: "STAFF_CREDENTIALS_UPDATED",
								actorUserId: principal.userId,
							},
							spTx,
						),
					);
				} catch (auditErr) {
					request.log.warn(
						{ error: auditErr },
						"Не удалось записать аудит доступов сотрудника",
					);
				}
				reply.code(200);
				return { ok: true };
			} catch (err: unknown) {
				if (err instanceof Error && err.message === "Сотрудник не найден.") {
					reply.code(404);
					return {
						error: "StaffNotFound",
						message: err.message,
					};
				}
				request.log.error(
					{ err: safeLogError(err), organizationId: orgId, staffId },
					"Не удалось обновить доступы сотрудника",
				);
				reply.code(500);
				return {
					error: "InternalError",
					message: "Не удалось обновить доступы.",
				};
			}
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId/working-hours",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: staffSettingsMutationSchema,
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const staffIdParam = extractRouteParam(request.params, "staffId");
			if (!staffIdParam || !isValidUuid(staffIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: staffWorkingHoursRouteValidationMessage,
				};
			}
			const staffId = staffIdParam;
			const input = parseSettingsPayload(updateStaffWorkingHoursSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffWorkingHoursValidationMessage,
				};
			}
			try {
				await updateStaffWorkingHoursInDb(orgId, staffId, input, tx);
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "user",
								entityId: staffId,
								action: "STAFF_WORKING_HOURS_UPDATED",
								actorUserId: principal.userId,
							},
							spTx,
						),
					);
				} catch (auditErr) {
					request.log.warn(
						{ error: auditErr },
						"Не удалось записать аудит графика сотрудника",
					);
				}
				const settings = await getClinicSettingsFromDb(orgId, tx);
				const found = settings.staff.find((s) => s.id === staffId);
				if (!found) throw new Error("Сотрудник не найден.");
				return staffMemberSchema.parse(found);
			} catch (error) {
				return staffWorkingHoursRejection(reply, error);
			}
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: staffSettingsMutationSchema,
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const profileStaffIdParam = extractRouteParam(request.params, "staffId");
			if (!profileStaffIdParam || !isValidUuid(profileStaffIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: staffProfileRouteValidationMessage,
				};
			}
			const staffId = profileStaffIdParam;
			const input = parseSettingsPayload(updateStaffMemberProfileSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffProfileValidationMessage,
				};
			}
			if (Object.keys(input).length === 0) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffProfileEmptyUpdateMessage,
				};
			}
			try {
				await updateStaffMemberProfileInDb(orgId, staffId, input, tx);
				if (input.role !== undefined || input.active === false) {
					const { revokeAllStaffSessionsForUser } = await import(
						"../../../security/staffSessionService.js"
					);
					await revokeAllStaffSessionsForUser({
						organizationId: orgId,
						userId: staffId,
						reason: input.active === false ? "deactivated" : "role_changed",
						actorUserId: principal.userId,
						tx,
					});
				}
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "user",
								entityId: staffId,
								action: "STAFF_PROFILE_UPDATED",
								actorUserId: principal.userId,
							},
							spTx,
						),
					);
				} catch (auditErr) {
					request.log.warn(
						{ error: auditErr },
						"Не удалось записать аудит профиля сотрудника",
					);
				}
				const settings = await getClinicSettingsFromDb(orgId, tx);
				const found = settings.staff.find((s) => s.id === staffId);
				if (!found) throw new Error("Сотрудник не найден.");
				return staffMemberSchema.parse(found);
			} catch (error) {
				return staffMutationRejection(
					reply,
					error,
					staffProfileNotFoundMessage,
					staffProfileRejectedMessage,
					"StaffProfile",
				);
			}
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/staff/:staffId",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		schema: staffSettingsMutationSchema,
		handler: async ({ tx, principal, organizationId: orgId, request, reply }: TenantMutationContext<undefined, undefined, undefined>) => {
			const deactivateStaffIdParam = extractRouteParam(request.params, "staffId");
			if (!deactivateStaffIdParam || !isValidUuid(deactivateStaffIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: staffDeactivateRouteValidationMessage,
				};
			}
			const staffId = deactivateStaffIdParam;
			try {
				await deactivateStaffMemberInDb(orgId, staffId, tx);
				const { revokeAllStaffSessionsForUser } = await import(
					"../../../security/staffSessionService.js"
				);
				await revokeAllStaffSessionsForUser({
					organizationId: orgId,
					userId: staffId,
					reason: "deactivated",
					actorUserId: principal.userId,
					tx,
				});
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "user",
								entityId: staffId,
								action: "STAFF_DEACTIVATED",
								actorUserId: principal.userId,
							},
							spTx,
						),
					);
				} catch (auditErr) {
					request.log.warn(
						{ error: auditErr },
						"Не удалось записать аудит деактивации сотрудника",
					);
				}
				const settings = await getClinicSettingsFromDb(orgId, tx);
				const found = settings.staff.find((s) => s.id === staffId);
				if (!found) throw new Error("Сотрудник не найден.");
				return staffMemberSchema.parse(found);
			} catch (error) {
				return staffMutationRejection(
					reply,
					error,
					staffDeactivateNotFoundMessage,
					staffDeactivateRejectedMessage,
					"StaffDeactivate",
				);
			}
		},
	});
}
