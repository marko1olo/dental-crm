import {
	createStaffMemberSchema,
	evaluatePasswordEntropy,
	staffMemberSchema,
	updateStaffWorkingHoursSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	defineStreamRoute,
	type StreamRouteContext,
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
import { extractIdempotencyKey, isValidUuid } from "../../../utils/httpIdempotency.js";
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
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/staff",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		schema: staffSettingsMutationSchema,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			if (!organizationId || !principal) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}
			const orgId = organizationId;
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				};
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

			const input = parseSettingsPayload(createStaffMemberSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffCreateValidationMessage,
				};
			}
			const created = await runWriteTx(async (tx) => {
				const member = await createStaffMemberInDb(orgId, input, tx);
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "user",
								entityId: member.id,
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
				return member;
			});
			reply.code(201);
			return staffMemberSchema.parse(created);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/staff/:staffId/credentials",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		schema: staffSettingsMutationSchema,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			if (!organizationId || !principal) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}
			const orgId = organizationId;
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				};
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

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
				await runWriteTx(async (tx) => {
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
				});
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

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId/working-hours",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		schema: staffSettingsMutationSchema,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			if (!organizationId || !principal) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}
			const orgId = organizationId;
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				};
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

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
				const updated = await runWriteTx(async (tx) => {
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
					return found;
				});
				return staffMemberSchema.parse(updated);
			} catch (error) {
				return staffWorkingHoursRejection(reply, error);
			}
		},
	});

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/settings/staff/:staffId",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		schema: staffSettingsMutationSchema,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }) => {
			if (!organizationId || !principal) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}
			const orgId = organizationId;
			const idempotencyKey = extractIdempotencyKey(request);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: "Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
				};
			}
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}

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
				const updated = await runWriteTx(async (tx) => {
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
					return found;
				});
				return staffMemberSchema.parse(updated);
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

	defineStreamRoute(app, {
		method: "DELETE",
		path: "/api/settings/staff/:staffId",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		schema: staffSettingsMutationSchema,
		handler: async ({ principal, organizationId, runWriteTx, request, reply }: StreamRouteContext<undefined, undefined, undefined>) => {
			if (!organizationId || !principal) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}
			const orgId = organizationId;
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
				const updated = await runWriteTx(async (tx) => {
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
					return found;
				});
				return staffMemberSchema.parse(updated);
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
