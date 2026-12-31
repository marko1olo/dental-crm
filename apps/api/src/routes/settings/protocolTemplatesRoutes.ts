import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	createProtocolTemplateInDb,
	deleteProtocolTemplateInDb,
	updateProtocolTemplateInDb,
} from "../../db/protocolTemplateQuery.js";
import {
	parseSettingsPayload,
	protocolTemplateMutationRejection,
	requireSettingsMutationAccess,
} from "./helpers.js";
import {
	createProtocolTemplateSchema,
	type CreateProtocolTemplateInput,
	protocolTemplateCreateNotFoundMessage,
	protocolTemplateCreateValidationMessage,
	protocolTemplateDeleteNotFoundMessage,
	protocolTemplateDeleteRejectedMessage,
	protocolTemplateEmptyUpdateMessage,
	protocolTemplateRouteValidationMessage,
	protocolTemplateUpdateNotFoundMessage,
	protocolTemplateUpdateValidationMessage,
	updateProtocolTemplateSchema,
	type UpdateProtocolTemplateInput,
} from "./types.js";

const protocolTemplateIdParamsSchema = z
	.object({
		templateId: z.string().uuid(),
	})
	.strict();

export function registerProtocolTemplatesRoutes(app: FastifyInstance): void {
	/* ─── ШАБЛОНЫ ПРОТОКОЛОВ ПРИЁМА ───────────────────────────────────────────
	 *
	 * Интерфейс зовёт эти адреса из вкладки «Настройки → Протоколы»
	 * (components/settings/SettingsProtocolsTab.tsx:104, 105, 141). Маршрутов не
	 * было ни одного: Fastify отвечал
	 * «Route POST:/api/settings/protocols not found» — и это написано прямо в
	 * комментарии той вкладки, то есть дефект знали и обходили текстом отказа.
	 * Администратор клиники заполнял форму на десять полей, жал «Сохранить» и
	 * читал «Шаблон не сохранён».
	 *
	 * Шаблон протокола подставляет врачу на приёме причину визита, длительность,
	 * заготовку жалоб, объективного статуса и плана лечения, список обязательных
	 * документов и нужных снимков. Без записи клиника не могла ни завести свой
	 * протокол, ни исправить пришедший с посевом.
	 */
	const protocolWriteAuth = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	} as const;
	const protocolWritePermission = {
		customCheck: async (
			_principal: unknown,
			request: FastifyRequest,
			reply: FastifyReply,
		) => Boolean(await requireSettingsMutationAccess(request, reply)),
	} as const;

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/protocols",
		permission: protocolWritePermission,
		authOptions: protocolWriteAuth,
		idempotency: "optional_header",
		onHandlerError: async (error, reply) => {
			await reply.send(
				protocolTemplateMutationRejection(
					reply,
					error,
					protocolTemplateCreateNotFoundMessage,
					protocolTemplateCreateValidationMessage,
					"ProtocolTemplateCreate",
				),
			);
			return true;
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const input = parseSettingsPayload<CreateProtocolTemplateInput>(
				createProtocolTemplateSchema,
				request.body,
			);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: protocolTemplateCreateValidationMessage,
				};
			}
			const created = await createProtocolTemplateInDb(orgId, input, tx);
			reply.code(201);
			return created;
		},
	});

	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/protocols/:templateId",
		permission: protocolWritePermission,
		authOptions: protocolWriteAuth,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			await reply.send(
				protocolTemplateMutationRejection(
					reply,
					error,
					protocolTemplateUpdateNotFoundMessage,
					protocolTemplateUpdateValidationMessage,
					"ProtocolTemplateUpdate",
				),
			);
			return true;
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const paramsParsed = protocolTemplateIdParamsSchema.safeParse(
				request.params,
			);
			if (!paramsParsed.success) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: protocolTemplateRouteValidationMessage,
				};
			}
			const { templateId } = paramsParsed.data;
			const input = parseSettingsPayload<UpdateProtocolTemplateInput>(
				updateProtocolTemplateSchema,
				request.body,
			);
			if (!input) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: protocolTemplateUpdateValidationMessage,
				};
			}
			if (Object.keys(input).length === 0) {
				reply.code(400);
				return {
					error: "SettingsValidationError",
					message: protocolTemplateEmptyUpdateMessage,
				};
			}
			const updated = await updateProtocolTemplateInDb(
				orgId,
				templateId,
				input,
				tx,
			);
			return updated;
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/protocols/:templateId",
		permission: protocolWritePermission,
		authOptions: protocolWriteAuth,
		idempotency: "exempt_idempotent_put_or_delete",
		onHandlerError: async (error, reply) => {
			await reply.send(
				protocolTemplateMutationRejection(
					reply,
					error,
					protocolTemplateDeleteNotFoundMessage,
					protocolTemplateDeleteRejectedMessage,
					"ProtocolTemplateDelete",
				),
			);
			return true;
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const paramsParsed = protocolTemplateIdParamsSchema.safeParse(
				request.params,
			);
			if (!paramsParsed.success) {
				reply.code(400);
				return {
					error: "SettingsRouteValidationError",
					message: protocolTemplateRouteValidationMessage,
				};
			}
			const deleted = await deleteProtocolTemplateInDb(
				orgId,
				paramsParsed.data.templateId,
				tx,
			);
			return deleted;
		},
	});
}
