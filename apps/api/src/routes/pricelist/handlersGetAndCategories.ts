import type { FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../../db/rls.js";
import { getServiceCatalogForOrganization } from "../../db/pricelistQuery.js";
import { requireOrganizationId } from "../../security/identity.js";
import { SERVICE_CATEGORIES_METADATA } from "./catalogOperations.js";

/**
 * GET /api/pricelists & GET /api/pricelist
 * Получение каталога услуг прейскуранта организации из PostgreSQL.
 */
export async function handleGetPricelists(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const catalog = await getServiceCatalogForOrganization(orgId, tx);
	return reply.code(200).send({
		success: true,
		items: catalog,
		count: catalog.length,
	});
}

/**
 * GET /api/pricelist/categories
 * Справочник валидных клинических категорий услуг со статьями и описанием.
 */
export async function handleGetCategories(
	_request: FastifyRequest,
	reply: FastifyReply,
) {
	return reply.code(200).send({
		success: true,
		categories: SERVICE_CATEGORIES_METADATA,
	});
}
