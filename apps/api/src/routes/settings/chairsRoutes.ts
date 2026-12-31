import {
	chairSchema,
	createChairSchema,
	updateChairWorkingHoursSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { withSavepoint } from "../../db/rls.js";
import { getClinicSettingsFromDb } from "../../db/settingsQuery.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";
import {
	createChairWithTx,
	deactivateChairWithTx,
	updateChairProfileWithTx,
	updateChairWorkingHoursWithTx,
} from "./chairTxOperations.js";
import {
	chairMutationRejection,
	chairWorkingHoursRejection,
	extractRouteParam,
	parseSettingsPayload,
	requireSettingsMutationAccess,
} from "./helpers.js";
import {
	chairCreateValidationMessage,
	chairDeactivateNotFoundMessage,
	chairDeactivateRejectedMessage,
	chairDeactivateRouteValidationMessage,
	chairProfileEmptyUpdateMessage,
	chairProfileNotFoundMessage,
	chairProfileRejectedMessage,
	chairProfileRouteValidationMessage,
	chairProfileValidationMessage,
	chairWorkingHoursRouteValidationMessage,
	chairWorkingHoursValidationMessage,
	updateChairProfileSchema,
} from "./types.js";

const chairAuthOptions = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const chairWritePermission = {
	customCheck: async (
		_principal: unknown,
		request: FastifyRequest,
		reply: FastifyReply,
	) => Boolean(await requireSettingsMutationAccess(request, reply)),
} as const;

export function registerChairsRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/chairs",
		permission: { anyOf: ["settings.read", "schedule.read", "clinical.read"] },
		authOptions: chairAuthOptions,
		handler: async ({ tx, organizationId }) => {
			const settings = await getClinicSettingsFromDb(organizationId, tx);
			return settings.chairs.map((c) => chairSchema.parse(c));
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/chairs",
		permission: chairWritePermission,
		authOptions: chairAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const input = parseSettingsPayload(createChairSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: chairCreateValidationMessage,
				};
			}
			const createdChairId = await createChairWithTx(tx, orgId, input);
			const settings = await getClinicSettingsFromDb(orgId, tx);
			const chair =
				settings.chairs.find((c) => c.id === createdChairId) ??
				settings.chairs.find((c) => c.name === input.name);
			if (chair) {
				try {
					await withSavepoint(tx, (spTx) =>
						recordAuditEventInDb(
							orgId,
							{
								entityType: "chair",
								entityId: chair.id,
								action: "CHAIR_CREATED",
								actorUserId: principal.userId ?? null,
							},
							spTx,
						),
					);
				} catch (auditErr) {
					request.log.warn(
						{ error: auditErr },
						"Не удалось записать аудит создания кресла",
					);
				}
			}
			reply.code(201);
			return chairSchema.parse(chair);
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/chairs/:chairId/working-hours",
		permission: chairWritePermission,
		authOptions: chairAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			await reply.send(chairWorkingHoursRejection(reply, error));
			return true;
		},
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const chairIdParam = extractRouteParam(request.params, "chairId");
			if (!chairIdParam || !isValidUuid(chairIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: chairWorkingHoursRouteValidationMessage,
				};
			}
			const chairId = chairIdParam;
			const input = parseSettingsPayload(
				updateChairWorkingHoursSchema,
				request.body,
			);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: chairWorkingHoursValidationMessage,
				};
			}
			await updateChairWorkingHoursWithTx(tx, orgId, chairId, input);
			const settings = await getClinicSettingsFromDb(orgId, tx);
			const found = settings.chairs.find((c) => c.id === chairId);
			if (!found) throw new Error("Кресло не найдено.");
			try {
				await withSavepoint(tx, (spTx) =>
					recordAuditEventInDb(
						orgId,
						{
							entityType: "chair",
							entityId: chairId,
							action: "CHAIR_WORKING_HOURS_UPDATED",
							actorUserId: principal.userId ?? null,
						},
						spTx,
					),
				);
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит расписания кресла",
				);
			}
			return chairSchema.parse(found);
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/chairs/:chairId",
		permission: chairWritePermission,
		authOptions: chairAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			await reply.send(
				chairMutationRejection(
					reply,
					error,
					chairProfileNotFoundMessage,
					chairProfileRejectedMessage,
					"ChairProfile",
				),
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const chairIdParam = extractRouteParam(request.params, "chairId");
			if (!chairIdParam || !isValidUuid(chairIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: chairProfileRouteValidationMessage,
				};
			}
			const chairId = chairIdParam;
			const input = parseSettingsPayload(updateChairProfileSchema, request.body);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: chairProfileValidationMessage,
				};
			}
			if (Object.keys(input).length === 0) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: chairProfileEmptyUpdateMessage,
				};
			}
			await updateChairProfileWithTx(tx, orgId, chairId, input);
			const settings = await getClinicSettingsFromDb(orgId, tx);
			const found = settings.chairs.find((c) => c.id === chairId);
			if (!found) throw new Error("Кресло не найдено.");
			try {
				await withSavepoint(tx, (spTx) =>
					recordAuditEventInDb(
						orgId,
						{
							entityType: "chair",
							entityId: chairId,
							action: "CHAIR_PROFILE_UPDATED",
							actorUserId: principal.userId ?? null,
						},
						spTx,
					),
				);
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит профиля кресла",
				);
			}
			return chairSchema.parse(found);
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/chairs/:chairId",
		permission: chairWritePermission,
		authOptions: chairAuthOptions,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			await reply.send(
				chairMutationRejection(
					reply,
					error,
					chairDeactivateNotFoundMessage,
					chairDeactivateRejectedMessage,
					"ChairDeactivate",
				),
			);
			return true;
		},
		handler: async ({ tx, principal, organizationId: orgId, request, reply }) => {
			const chairIdParam = extractRouteParam(request.params, "chairId");
			if (!chairIdParam || !isValidUuid(chairIdParam)) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: chairDeactivateRouteValidationMessage,
				};
			}
			const chairId = chairIdParam;
			await deactivateChairWithTx(tx, orgId, chairId);
			const settings = await getClinicSettingsFromDb(orgId, tx);
			const found = settings.chairs.find((c) => c.id === chairId);
			if (!found) throw new Error("Кресло не найдено.");
			try {
				await withSavepoint(tx, (spTx) =>
					recordAuditEventInDb(
						orgId,
						{
							entityType: "chair",
							entityId: chairId,
							action: "CHAIR_DEACTIVATED",
							actorUserId: principal.userId ?? null,
						},
						spTx,
					),
				);
			} catch (auditErr) {
				request.log.warn(
					{ error: auditErr },
					"Не удалось записать аудит деактивации кресла",
				);
			}
			return chairSchema.parse(found);
		},
	});
}
