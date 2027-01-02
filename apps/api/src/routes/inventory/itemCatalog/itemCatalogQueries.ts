import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { kopecksToRubles, resolveCostKopecks } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { defineTenantQuery } from "../../../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../procedureRuleRoutes.js";
import {
	inventoryQuery,
	serializeInventoryItem,
	type SerializedInventoryItem,
} from "../../../db/inventoryQuery.js";
import type { inventoryItems } from "../../../db/schema.js";
import {
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
} from "../../payrollModules/payrollTypesAndQueries.js";
import { ReorderSuggestionService } from "../../../services/reorderSuggestionService.js";

const INVENTORY_READ_AUTH = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

export const calculateAlertsFromItems = (
	items: Array<typeof inventoryItems.$inferSelect>,
	timeZone: string = DEFAULT_CLINIC_TIMEZONE,
) => {
	const now = new Date();
	const todayStr = formatDateIsoInTimeZone(now, timeZone);
	const in30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
	const in30DaysStr = formatDateIsoInTimeZone(in30Days, timeZone);

	const lowStockItems: SerializedInventoryItem[] = [];
	const outOfStockItems: SerializedInventoryItem[] = [];
	const expiredItems: SerializedInventoryItem[] = [];
	const expiringSoonItems: SerializedInventoryItem[] = [];

	let totalValuationKopecks = 0n;

	for (const rawItem of items) {
		const item = serializeInventoryItem(rawItem);
		const stock = Number(item.stockQuantity ?? 0);
		const threshold = Number(item.criticalThreshold ?? 0);
		const costKopecks = requireSafeKopecksNumber(
			resolveCostKopecks(
				item.unitCostKopecks,
				undefined,
				item.pricePerUnitKopecks,
				item.pricePerUnit,
			),
			"costKopecks",
		);

		if (Number.isFinite(stock) && stock > 0 && costKopecks > 0) {
			const lineValuationKopecks = BigInt(Math.round(stock * costKopecks));
			totalValuationKopecks += lineValuationKopecks;
		}

		if (stock <= 0) {
			outOfStockItems.push(item);
		} else if (threshold > 0 && stock <= threshold) {
			lowStockItems.push(item);
		}

		if (item.expirationDate) {
			if (item.expirationDate < todayStr) {
				expiredItems.push(item);
			} else if (item.expirationDate <= in30DaysStr) {
				expiringSoonItems.push(item);
			}
		}
	}

	const safeTotalValuationKopecks = requireSafeKopecksNumber(
		totalValuationKopecks,
		"totalValuationKopecks",
	);

	return {
		summary: {
			totalItems: items.length,
			totalValuationRub: kopecksToRubles(safeTotalValuationKopecks),
			totalValuationKopecks: safeTotalValuationKopecks,
			lowStockCount: lowStockItems.length,
			outOfStockCount: outOfStockItems.length,
			expiredCount: expiredItems.length,
			expiringSoonCount: expiringSoonItems.length,
		},
		lowStockItems,
		outOfStockItems,
		expiredItems,
		expiringSoonItems,
	};
};

const orgParamOptionalSchema = z
	.object({
		organizationId: z.string().optional(),
	})
	.strict();

const reorderQuerySchema = z
	.object({
		onlyNeedingReorder: z.union([z.string(), z.boolean()]).optional(),
	})
	.strict();

export const registerItemCatalogQueries = (server: FastifyInstance): void => {
	// GET /reorder-suggestions — Предиктивные рекомендации к закупкам (DentalPin Reorder Point)
	defineTenantQuery(server, {
		path: "/reorder-suggestions",
		permission: "inventory.read",
		authOptions: INVENTORY_READ_AUTH,
		querySchema: reorderQuerySchema,
		handler: async ({ tx, organizationId: resolvedOrgId, query, reply }) => {
			const onlyNeedingReorder =
				query.onlyNeedingReorder === "true" ||
				query.onlyNeedingReorder === true;

			const suggestions = await ReorderSuggestionService.getSuggestions(
				resolvedOrgId,
				{ onlyNeedingReorder, tx },
			);
			return reply.status(200).send(suggestions);
		},
	});

	// GET /:organizationId — основной список номенклатуры (после статических /reorder-suggestions и /alerts)
	defineTenantQuery(server, {
		path: "/:organizationId",
		permission: "inventory.read",
		authOptions: INVENTORY_READ_AUTH,
		paramsSchema: orgParamOptionalSchema,
		handler: async ({ tx, organizationId: resolvedOrgId, params, reply }) => {
			const { organizationId } = params;
			const effectiveOrgId =
				!organizationId || organizationId === "current" || organizationId === "items"
					? resolvedOrgId
					: organizationId;
			if (resolvedOrgId !== effectiveOrgId) {
				return reply.code(403).send({ error: "Forbidden" });
			}

			const items = await inventoryQuery.getInventoryItems(effectiveOrgId, tx);
			return inventoryQuery.attachWarehouseLocationScopes(
				effectiveOrgId,
				items.map(serializeInventoryItem),
				tx,
			);
		},
	});

	// GET /alerts — сводка по дефициту с автоопределением orgId
	defineTenantQuery(server, {
		path: "/alerts",
		permission: "inventory.read",
		authOptions: INVENTORY_READ_AUTH,
		handler: async ({ tx, organizationId: resolvedOrgId }) => {
			const items = await inventoryQuery.getInventoryItems(resolvedOrgId, tx);
			const timeZone = await resolveClinicTimeZone(tx, resolvedOrgId);
			return calculateAlertsFromItems(items, timeZone);
		},
	});
};
