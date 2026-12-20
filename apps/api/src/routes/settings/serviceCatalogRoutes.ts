import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	handleCreateCatalogItem,
	handleDeactivateCatalogItem,
	handleUpdateCatalogItem,
} from "../pricelist/handlersCatalogCrud.js";

/**
 * registerServiceCatalogRoutes — Прозрачный фасад обратной совместимости для /api/settings/catalog.
 * Делегирует в канонические обработчики прейскуранта /api/pricelist (Мандаты 8e, 8n, 8aa).
 * Наполнение базовыми услугами перенесено исключительно на канонический POST /api/pricelist/seed-standard-catalog.
 * Ролевой барьер: `CATALOG_WRITE_PERMISSION` + `CATALOG_WRITE_AUTH` через `defineTenantMutation` (свободный доступ для врача у кресла без 403 Forbidden).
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
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/catalog",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ organizationId, request, reply }) =>
			handleCreateCatalogItem(request, reply, organizationId),
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/catalog/:serviceId",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ organizationId, request, reply }) =>
			handleUpdateCatalogItem(request, reply, organizationId),
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/catalog/:serviceId",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ organizationId, request, reply }) =>
			handleDeactivateCatalogItem(request, reply, organizationId),
	});
}
