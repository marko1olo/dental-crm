import { and, asc, eq, ilike, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { serializeInventoryItem } from "../../db/inventoryQuery.js";
import { inventoryItems } from "../../db/schema.js";

const stockQuerySchema = z
	.object({
		limit: z.coerce.number().int().min(1).max(500).optional().default(200),
	})
	.strict();

export function registerStockRoute(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/clinical/implants/stock",
		permission: { anyOf: ["clinical.read", "inventory.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		querySchema: stockQuerySchema,
		handler: async ({ organizationId: orgId, query, tx, reply }) => {
			const items = await tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, orgId),
						or(
							eq(inventoryItems.category, "Имплантология"),
							eq(inventoryItems.category, "Хирургия"),
							ilike(inventoryItems.name, "%имплант%"),
							ilike(inventoryItems.name, "%графт%"),
							ilike(inventoryItems.name, "%костн%"),
							ilike(inventoryItems.name, "%мембран%"),
							ilike(inventoryItems.name, "%шовн%"),
							ilike(inventoryItems.name, "%полиглактин%"),
							ilike(inventoryItems.name, "%монофиламент%"),
						),
					),
				)
				.orderBy(asc(inventoryItems.name), asc(inventoryItems.id))
				.limit(query.limit);

		const serializedItems = items.map(serializeInventoryItem);

		const implants = serializedItems.filter(
			(i) =>
				i.category === "Имплантология" ||
				i.name.toLowerCase().includes("имплант"),
		);

		const grafts = serializedItems.filter(
			(i) =>
				i.name.toLowerCase().includes("графт") ||
				i.name.toLowerCase().includes("костн") ||
				i.name.toLowerCase().includes("ксенографт"),
		);

		const membranes = serializedItems.filter(
			(i) =>
				i.name.toLowerCase().includes("мембран") ||
				i.name.toLowerCase().includes("коллаген"),
		);

		const sutures = serializedItems.filter(
			(i) =>
				i.name.toLowerCase().includes("шовн") ||
				i.name.toLowerCase().includes("полиглактин") ||
				i.name.toLowerCase().includes("монофиламент") ||
				i.name.toLowerCase().includes("полипропилен") ||
				i.name.toLowerCase().includes("пга"),
		);

		return reply.send({
			success: true,
			implants,
			consumables: { grafts, membranes, sutures },
		});
		},
	});
}
