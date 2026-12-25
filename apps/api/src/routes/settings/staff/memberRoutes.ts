import {
	createStaffMemberSchema,
	evaluatePasswordEntropy,
	staffMemberSchema,
	updateStaffWorkingHoursSchema,
} from "@dental/shared";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	defineStreamRoute,
	defineTenantMutation,
	type TenantMutationContext,
} from "../../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { withSavepoint } from "../../../db/rls.js";
import { users } from "../../../db/schema.js";
import {
	createStaffMemberInDb,
	deactivateStaffMemberInDb,
	getClinicSettingsFromDb,
	StaffDuplicateConflictError,
	updateStaffCredentialsInDb,
	updateStaffMemberProfileInDb,
	updateStaffWorkingHoursInDb,
} from "../../../db/settingsQuery.js";
import { countStaffFutureAppointmentsInTx } from "../../../db/settings/staffOffboardingSummary.js";
import { safeLogError } from "../../../observability/logger.js";
import { revokeAllStaffSessionsForUser } from "../../../security/staffSessionService.js";
import { revokeStaffTelegramChatLinksInTx } from "../../../telegram/chatLinks.js";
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
} as const;

function isPgUniqueViolation(err: unknown): boolean {
	if (typeof err !== "object" || err === null) return false;
	if ("code" in err && err.code === "23505") return true;
	if (
		"cause" in err &&
		typeof err.cause === "object" &&
		err.cause !== null &&
		"code" in err.cause &&
		err.cause.code === "23505"
	) {
		return true;
	}
	return false;
}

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
			if (input.role === "owner" && principal.role !== "owner") {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Назначать роль владельца клиники может только владелец.",
				};
			}
			let created: Awaited<ReturnType<typeof createStaffMemberInDb>>;
			try {
				created = await withSavepoint(tx, (spTx) =>
					createStaffMemberInDb(orgId, input, spTx),
				);
			} catch (err: unknown) {
				if (err instanceof StaffDuplicateConflictError) {
					reply.code(409);
					return {
						error: err.code,
						reason: "staff_duplicate",
						isArchived: err.isArchived,
						...(err.isArchived && err.conflictingStaffId
							? { archivedStaffId: err.conflictingStaffId }
							: {}),
						...(err.duplicateField ? { field: err.duplicateField } : {}),
						message: err.message,
					};
				}
				if (isPgUniqueViolation(err)) {
					reply.code(409);
					return {
						error: "StaffDuplicate",
						reason: "staff_duplicate",
						message:
							"Сотрудник не создан: такая почта, телефон или СНИЛС уже указаны у другого сотрудника клиники. Проверьте список персонала и измените данные.",
					};
				}
				throw err;
			}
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/staff/:staffId/credentials",
		permission: "settings.write",
		authOptions: staffSettingsAuthOptions,
		schema: staffSettingsMutationSchema,
		handler: async ({ runReadTx, runWriteTx, principal, organizationId: orgId, request, reply }) => {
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
			const { email, password, pinCode, requirePasswordChange } = input;
			if (!email && !password && !pinCode) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: staffCredentialsEmptyUpdateMessage,
				};
			}

			// Проверяем права на изменение учётной записи владельца строго ДО тяжёлого хэширования (scrypt/argon2).
			const precheckTarget = await runReadTx(async (tx) => {
				const [row] = await tx
					.select({ id: users.id, role: users.role })
					.from(users)
					.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)))
					.limit(1);
				return row ?? null;
			});
			if (!precheckTarget) {
				reply.code(404);
				return {
					error: "StaffNotFound",
					message: "Сотрудник не найден.",
				};
			}
			if (precheckTarget.role === "owner" && principal.role !== "owner") {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Изменять пароль и PIN-код владельца клиники может только владелец.",
				};
			}

			// Pre-hash credentials strictly outside PG TX so DB locks/connections aren't held during scrypt/argon2.
			const updates: {
				email?: string;
				passwordHash?: string;
				pinCodeHash?: string;
				passwordEntropyBits?: number;
				mustChangePassword?: boolean;
			} = {};
			if (email) updates.email = email.toLowerCase().trim();
			if (password) {
				const entropy = evaluatePasswordEntropy(password);
				updates.passwordHash = await hashCredential(password);
				updates.passwordEntropyBits = entropy.effectiveEntropyBits;
				if (requirePasswordChange !== undefined) {
					updates.mustChangePassword = requirePasswordChange;
				}
			}
			if (pinCode) updates.pinCodeHash = await hashCredential(pinCode);

			const isSelf = principal.userId !== null && principal.userId === staffId;

			try {
				const txOutcome = await runWriteTx(async (tx) => {
					const [targetUser] = await tx
						.select({ id: users.id, role: users.role })
						.from(users)
						.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)))
						.limit(1);
					if (!targetUser) {
						return { status: "not_found" as const };
					}
					if (targetUser.role === "owner" && principal.role !== "owner") {
						return { status: "forbidden_owner" as const };
					}

					await updateStaffCredentialsInDb(orgId, staffId, updates, tx);
					if (password || pinCode) {
						await revokeAllStaffSessionsForUser({
							organizationId: orgId,
							userId: staffId,
							reason: "credentials_updated",
							actorUserId: principal.userId,
							...(isSelf && principal.sessionId
								? { exceptSessionId: principal.sessionId }
								: {}),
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
					return { status: "ok" as const };
				});
				if (txOutcome.status === "not_found") {
					reply.code(404);
					return {
						error: "StaffNotFound",
						message: "Сотрудник не найден.",
					};
				}
				if (txOutcome.status === "forbidden_owner") {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Изменять пароль и PIN-код владельца клиники может только владелец.",
					};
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
				const [targetUser] = await tx
					.select({ id: users.id, role: users.role })
					.from(users)
					.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)))
					.limit(1);
				if (!targetUser) {
					reply.code(404);
					return {
						error: "StaffProfileNotFound",
						reason: "staff_not_found",
						message: staffProfileNotFoundMessage,
					};
				}
				const isSelf = principal.userId !== null && principal.userId === staffId;
				if (input.active === false && isSelf) {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Нельзя деактивировать собственную учётную запись.",
					};
				}
				if (targetUser.role === "owner" && principal.role !== "owner") {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Изменение учётной записи владельца клиники доступно только владельцу.",
					};
				}
				if (input.role === "owner" && principal.role !== "owner") {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Назначать роль владельца клиники может только владелец.",
					};
				}
				const isRemovingOwnerAuthority =
					targetUser.role === "owner" &&
					(input.active === false || (input.role !== undefined && input.role !== "owner"));
				if (isRemovingOwnerAuthority) {
					const otherActiveOwners = await tx
						.select({ id: users.id })
						.from(users)
						.where(
							and(
								eq(users.organizationId, orgId),
								eq(users.role, "owner"),
								eq(users.isActive, true),
								ne(users.id, staffId),
							),
						)
						.limit(1);
					if (otherActiveOwners.length === 0) {
						reply.code(409);
						return {
							error: "LastOwnerProtected",
							message: "В клинике должен оставаться хотя бы один активный владелец.",
						};
					}
				}
				await updateStaffMemberProfileInDb(orgId, staffId, input, tx);
				let sessionsRevokedCount = 0;
				let telegramUnlinkedCount = 0;
				let futureAppointmentsCount = 0;
				if (input.role !== undefined || input.active === false) {
					const revokedRes = await revokeAllStaffSessionsForUser({
						organizationId: orgId,
						userId: staffId,
						reason: input.active === false ? "deactivated" : "role_changed",
						actorUserId: principal.userId,
						tx,
					});
					sessionsRevokedCount = revokedRes.revokedCount;
				}
				if (input.active === false) {
					telegramUnlinkedCount = await revokeStaffTelegramChatLinksInTx(tx, orgId, staffId);
					futureAppointmentsCount = await countStaffFutureAppointmentsInTx(tx, orgId, staffId);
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
				const parsedMember = staffMemberSchema.parse(found);
				if (input.active === false) {
					return {
						...parsedMember,
						futureAppointmentsCount,
						offboardingSummary: {
							futureAppointmentsCount,
							telegramUnlinkedCount,
							sessionsRevokedCount,
						},
					};
				}
				return parsedMember;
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
			const isSelf = principal.userId !== null && principal.userId === staffId;
			if (isSelf) {
				reply.code(403);
				return {
					error: "Forbidden",
					message: "Нельзя деактивировать собственную учётную запись.",
				};
			}
			try {
				const [targetUser] = await tx
					.select({ id: users.id, role: users.role })
					.from(users)
					.where(and(eq(users.id, staffId), eq(users.organizationId, orgId)))
					.limit(1);
				if (!targetUser) {
					reply.code(404);
					return {
						error: "StaffDeactivateNotFound",
						reason: "staff_not_found",
						message: staffDeactivateNotFoundMessage,
					};
				}
				if (targetUser.role === "owner" && principal.role !== "owner") {
					reply.code(403);
					return {
						error: "Forbidden",
						message: "Деактивация учётной записи владельца клиники доступна только владельцу.",
					};
				}
				if (targetUser.role === "owner") {
					const otherActiveOwners = await tx
						.select({ id: users.id })
						.from(users)
						.where(
							and(
								eq(users.organizationId, orgId),
								eq(users.role, "owner"),
								eq(users.isActive, true),
								ne(users.id, staffId),
							),
						)
						.limit(1);
					if (otherActiveOwners.length === 0) {
						reply.code(409);
						return {
							error: "LastOwnerProtected",
							message: "В клинике должен оставаться хотя бы один активный владелец.",
						};
					}
				}
				await deactivateStaffMemberInDb(orgId, staffId, tx);
				const revokedRes = await revokeAllStaffSessionsForUser({
					organizationId: orgId,
					userId: staffId,
					reason: "deactivated",
					actorUserId: principal.userId,
					tx,
				});
				const telegramUnlinkedCount = await revokeStaffTelegramChatLinksInTx(tx, orgId, staffId);
				const futureAppointmentsCount = await countStaffFutureAppointmentsInTx(tx, orgId, staffId);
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
				return {
					...staffMemberSchema.parse(found),
					futureAppointmentsCount,
					offboardingSummary: {
						futureAppointmentsCount,
						telegramUnlinkedCount,
						sessionsRevokedCount: revokedRes.revokedCount,
					},
				};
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
