import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import {
	seedBaseline804nServicesInDb,
} from "../../db/pricelistQuery.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	handleCreateCatalogItem,
	handleDeactivateCatalogItem,
	handleUpdateCatalogItem,
} from "../pricelist/handlersCatalogCrud.js";
import {
	serviceCatalogMutationRejection,
} from "./helpers.js";
import {
	serviceCatalogCreateNotFoundMessage,
	serviceCatalogCreateValidationMessage,
} from "./types.js";

const seedCatalogBaselineSchema = z
	.object({
		replace: z.boolean().optional(),
	})
	.strict();

/**
 * registerServiceCatalogRoutes — Прозрачный фасад обратной совместимости для /api/settings/catalog.
 * Делегирует в канонические обработчики прейскуранта /api/pricelist (Мандаты 8e, 8n, 8aa).
 * Ролевой барьер: requireCatalogMutationAccess (свободный доступ для врача у кресла без 403 Forbidden).
 */
const CATALOG_WRITE_PERMISSION = {
	anyOf: ["clinical.write", "settings.write", "finance.write"],
} as const;

const CATALOG_WRITE_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export function registerServiceCatalogRoutes(app: FastifyInstance): void {
	// Делегация в канонические обработчики CRUD с ролевым контролем прейскуранта (Мандат 8e / 8n)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/catalog",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleCreateCatalogItem(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/settings/catalog/:serviceId",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleUpdateCatalogItem(request, reply, organizationId),
	});
	defineStreamRoute(app, {
		method: "DELETE",
		path: "/api/settings/catalog/:serviceId",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		handler: async ({ organizationId, request, reply }) =>
			handleDeactivateCatalogItem(request, reply, organizationId),
	});

	/**
	 * 1-клик быстрое наполнение каталога базовыми услугами 804н (30 услуг).
	 * Доступно для соло-врача и клиник (Мандаты 8e, 8k, 8n).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/catalog-seed-baseline",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		handler: async ({ organizationId: orgId, request, reply }) => {
		if (!orgId) return;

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

		const parsedBody = seedCatalogBaselineSchema.safeParse(request.body ?? {});
		if (!parsedBody.success) {
			reply.code(400);
			return {
				error: "SettingsValidationError",
				message: "Некорректные параметры наполнения каталога.",
				details: parsedBody.error.errors,
			};
		}
		const replace = Boolean(parsedBody.data.replace);
		try {
			const result = await seedBaseline804nServicesInDb(orgId, { replace });
			reply.code(200);
			return result;
		} catch (error) {
			return serviceCatalogMutationRejection(
				reply,
				error,
				serviceCatalogCreateNotFoundMessage,
				serviceCatalogCreateValidationMessage,
				"ServiceCatalogSeedBaseline",
			);
		}
		},
	});
}
