/**
 * recipeQueries.ts — Layer 2: Read queries for consumable links.
 */

import type { ConsumableLinkDetailed } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { inventoryItems, procedureMaterialRules, serviceCatalogItems } from "../../../db/schema.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import type { DbExecutor } from "../types.js";
import { mapRowToLinkDetailed } from "./recipeRowMapper.js";

const logger = createApiLogger("recipeQueries");

const recipeKeysetCursorSchema = z.object({
	st: z.string(),
	in: z.string(),
	id: z.string().uuid(),
});

function encodeRecipeCursor(serviceTitle: string, itemName: string, id: string): string {
	return Buffer.from(
		JSON.stringify({ st: serviceTitle, in: itemName, id }),
		"utf8",
	).toString("base64url");
}

function decodeRecipeCursor(
	raw: string | undefined,
): { st: string; in: string; id: string } | null {
	if (!raw) return null;
	try {
		const parsedJson: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
		const validated = recipeKeysetCursorSchema.safeParse(parsedJson);
		return validated.success ? validated.data : null;
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Failed to decode recipe keyset cursor");
		return null;
	}
}

const LINK_SELECT_FIELDS = {
	id: procedureMaterialRules.id,
	organizationId: procedureMaterialRules.organizationId,
	serviceId: procedureMaterialRules.serviceId,
	inventoryItemId: procedureMaterialRules.inventoryItemId,
	quantityToDeduct: procedureMaterialRules.quantityToDeduct,
	requiredQty: procedureMaterialRules.requiredQty,
	createdAt: procedureMaterialRules.createdAt,
	serviceCode: serviceCatalogItems.code,
	serviceTitle: serviceCatalogItems.title,
	serviceCategory: serviceCatalogItems.category,
	specialty: serviceCatalogItems.specialty,
	itemName: inventoryItems.name,
	itemCategory: inventoryItems.category,
	itemUnit: inventoryItems.unit,
	stockQuantity: inventoryItems.stockQuantity,
	unitCostKopecks: inventoryItems.unitCostKopecks,
	pricePerUnitKopecks: inventoryItems.pricePerUnitKopecks,
	criticalThreshold: inventoryItems.criticalThreshold,
};

export async function listLinks(
	executor: DbExecutor,
	organizationId: string,
	options: {
		serviceId?: string | undefined;
		inventoryItemId?: string | undefined;
		page?: number | undefined;
		pageSize?: number | undefined;
		cursor?: string | undefined;
	} = {},
): Promise<{
	items: ConsumableLinkDetailed[];
	total: number;
	page: number;
	pageSize: number;
	nextCursor: string | null;
}> {
	const page = Math.max(1, options.page ?? 1);
	const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 50));

	const conditions = [
		eq(procedureMaterialRules.organizationId, organizationId),
		eq(inventoryItems.organizationId, organizationId),
		eq(serviceCatalogItems.organizationId, organizationId),
	];
	if (options.serviceId) conditions.push(eq(procedureMaterialRules.serviceId, options.serviceId));
	if (options.inventoryItemId) conditions.push(eq(procedureMaterialRules.inventoryItemId, options.inventoryItemId));

	const [countResult] = await executor
		.select({ count: sql<number>`count(*)::int` })
		.from(procedureMaterialRules)
		.innerJoin(serviceCatalogItems, eq(procedureMaterialRules.serviceId, serviceCatalogItems.id))
		.innerJoin(inventoryItems, eq(procedureMaterialRules.inventoryItemId, inventoryItems.id))
		.where(and(...conditions));

	const total = Number(countResult?.count ?? 0);

	let keysetCursor = decodeRecipeCursor(options.cursor);
	if (!keysetCursor && page > 1) {
		const skipLimit = (page - 1) * pageSize;
		const skipRows = await executor
			.select({
				id: procedureMaterialRules.id,
				serviceTitle: serviceCatalogItems.title,
				itemName: inventoryItems.name,
			})
			.from(procedureMaterialRules)
			.innerJoin(serviceCatalogItems, eq(procedureMaterialRules.serviceId, serviceCatalogItems.id))
			.innerJoin(inventoryItems, eq(procedureMaterialRules.inventoryItemId, inventoryItems.id))
			.where(and(...conditions))
			.orderBy(serviceCatalogItems.title, inventoryItems.name, procedureMaterialRules.id)
			.limit(skipLimit);
		const lastSkipped = skipRows.at(-1);
		if (skipRows.length < skipLimit || !lastSkipped) {
			return { items: [], total, page, pageSize, nextCursor: null };
		}
		keysetCursor = {
			st: lastSkipped.serviceTitle,
			in: lastSkipped.itemName,
			id: lastSkipped.id,
		};
	}

	const pageConditions = [...conditions];
	if (keysetCursor) {
		pageConditions.push(
			sql`(${serviceCatalogItems.title}, ${inventoryItems.name}, ${procedureMaterialRules.id}) > (${keysetCursor.st}, ${keysetCursor.in}, ${keysetCursor.id}::uuid)`,
		);
	}

	const fetched = await executor
		.select(LINK_SELECT_FIELDS)
		.from(procedureMaterialRules)
		.innerJoin(serviceCatalogItems, eq(procedureMaterialRules.serviceId, serviceCatalogItems.id))
		.innerJoin(inventoryItems, eq(procedureMaterialRules.inventoryItemId, inventoryItems.id))
		.where(and(...pageConditions))
		.orderBy(serviceCatalogItems.title, inventoryItems.name, procedureMaterialRules.id)
		.limit(pageSize + 1);

	const hasMore = fetched.length > pageSize;
	const rows = hasMore ? fetched.slice(0, pageSize) : fetched;
	const lastRow = rows.at(-1);
	const nextCursor =
		hasMore && lastRow
			? encodeRecipeCursor(lastRow.serviceTitle, lastRow.itemName, lastRow.id)
			: null;

	return {
		items: rows.map((r) => mapRowToLinkDetailed(r, organizationId)),
		total,
		page,
		pageSize,
		nextCursor,
	};
}

export async function getLink(executor: DbExecutor, organizationId: string, linkId: string): Promise<ConsumableLinkDetailed | null> {
	const [row] = await executor
		.select(LINK_SELECT_FIELDS)
		.from(procedureMaterialRules)
		.innerJoin(serviceCatalogItems, eq(procedureMaterialRules.serviceId, serviceCatalogItems.id))
		.innerJoin(inventoryItems, eq(procedureMaterialRules.inventoryItemId, inventoryItems.id))
		.where(
			and(
				eq(procedureMaterialRules.id, linkId),
				eq(procedureMaterialRules.organizationId, organizationId),
				eq(inventoryItems.organizationId, organizationId),
				eq(serviceCatalogItems.organizationId, organizationId),
			),
		)
		.limit(1);

	return row ? mapRowToLinkDetailed(row, organizationId) : null;
}
