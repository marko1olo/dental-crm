import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	handleCreateCatalogItem,
	handleDeactivateCatalogItem,
	handleUpdateCatalogItem,
	PRICELIST_PRIVILEGED_WRITE_PERMISSION,
} from "../pricelist/handlersCatalogCrud.js";

/**
 * registerServiceCatalogRoutes — Прозрачный фасад обратной совместимости для /api/settings/catalog.
 * Делегирует в канонические обработчики прейскуранта /api/pricelist (Мандаты 8e, 8n, 8aa).
 * Наполнение базовыми услугами перенесено исключительно на канонический POST /api/pricelist/seed-standard-catalog.
 * Ролевой барьер: `CATALOG_WRITE_PERMISSION` + `CATALOG_WRITE_AUTH` (`requireStaffToken: true`) через `defineTenantMutation`.
 */
const CATALOG_WRITE_PERMISSION = {
	anyOf: ["clinical.write", "settings.write", "finance.write"],
} as const;

const CATALOG_WRITE_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export function registerServiceCatalogRoutes(app: FastifyInstance): void {
	// Делегация в канонические обработчики CRUD с ролевым контролем прейскуранта (Мандат 8e / 8n)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/catalog",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		idempotency: "optional_header",
		handler: async ({ organizationId, tx, principal, request, reply }) =>
			handleCreateCatalogItem(request, reply, organizationId, tx, principal),
	});
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/settings/catalog/:serviceId",
		permission: CATALOG_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ organizationId, tx, principal, request, reply }) =>
			handleUpdateCatalogItem(request, reply, organizationId, tx, principal),
	});
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/settings/catalog/:serviceId",
		permission: PRICELIST_PRIVILEGED_WRITE_PERMISSION,
		authOptions: CATALOG_WRITE_AUTH,
		idempotency: "exempt_idempotent_put_or_delete",
		handler: async ({ organizationId, tx, request, reply }) =>
			handleDeactivateCatalogItem(request, reply, organizationId, tx),
	});
}
