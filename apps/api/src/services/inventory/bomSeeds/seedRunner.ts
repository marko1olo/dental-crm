/**
 * @file seedRunner.ts
 * Идемпотентный сидер дефолтных технологических карт (BOM) расхода материалов (Мандат 8b).
 */

import { rublesToKopecks } from "@dental/shared";
import { eq } from "drizzle-orm";
import { withTenantWriteCtx, type TenantDb } from "../../../db/rls.js";
import {
	inventoryItems,
	procedureMaterialRules,
	serviceCatalogItems,
} from "../../../db/schema.js";
import { DEFAULT_SERVICE_BOM_SEEDS } from "./registry.js";
import { loadSeedMaps } from "./seedHelpers.js";
import type { SeedDefaultBomResult } from "./types.js";

export async function seedDefaultProcedureMaterialRules(
	organizationId: string,
	executor?: TenantDb,
): Promise<SeedDefaultBomResult> {
	const run = async (tx: TenantDb) => {
		let createdServicesCount = 0;
		let createdItemsCount = 0;
		let createdRulesCount = 0;

		const { serviceMap, itemMap, ruleSet } = await loadSeedMaps(organizationId, tx);

		for (const proto of DEFAULT_SERVICE_BOM_SEEDS) {
			let service = serviceMap.get(proto.serviceCode);

			if (!service) {
				const [newService] = await tx
					.insert(serviceCatalogItems)
					.values({
						organizationId,
						code: proto.serviceCode,
						title: proto.serviceTitle,
						category: proto.serviceCategory,
						specialty: proto.specialty,
						basePriceKopecks: BigInt(rublesToKopecks(proto.basePriceRub)),
						priceKopecks: BigInt(rublesToKopecks(proto.basePriceRub)),
						durationMinutes: proto.durationMinutes,
						taxDeductible: true,
						order804nCode: proto.serviceCode,
						isActive: true,
					})
					.returning();

				if (newService) {
					service = newService;
					serviceMap.set(proto.serviceCode, newService);
					createdServicesCount++;
				}
			}

			if (!service) continue;

			for (const mat of proto.materials) {
				const matKey = mat.name.toLowerCase().trim();
				let item = itemMap.get(matKey);

				if (!item) {
					const [newItem] = await tx
						.insert(inventoryItems)
						.values({
							organizationId,
							name: mat.name,
							category: mat.category,
							unit: mat.unit,
							unitCostKopecks: BigInt(rublesToKopecks(mat.defaultUnitCostRub)),
							pricePerUnitKopecks: BigInt(rublesToKopecks(mat.defaultUnitCostRub)),
							stockQuantity: String(mat.defaultStockQty),
							currentQty: String(mat.defaultStockQty),
							criticalThreshold: String(mat.criticalThreshold),
						})
						.returning();

					if (newItem) {
						item = newItem;
						itemMap.set(matKey, newItem);
						createdItemsCount++;
					}
				}

				if (!item) continue;

				const ruleKey = `${service.id}:${item.id}`;
				if (!ruleSet.has(ruleKey)) {
					const [newRule] = await tx
						.insert(procedureMaterialRules)
						.values({
							organizationId,
							serviceId: service.id,
							inventoryItemId: item.id,
							serviceCode: proto.serviceCode,
							materialItemId: item.id,
							materialName: item.name,
							quantityToDeduct: String(mat.quantityToDeduct),
							requiredQty: String(mat.quantityToDeduct),
						})
						.returning();

					if (newRule) {
						ruleSet.add(ruleKey);
						createdRulesCount++;
					}
				}
			}
		}

		const totalRules = await tx
			.select()
			.from(procedureMaterialRules)
			.where(eq(procedureMaterialRules.organizationId, organizationId));

		return {
			createdServicesCount,
			createdItemsCount,
			createdRulesCount,
			totalRulesCount: totalRules.length,
		};
	};

	return executor ? await run(executor) : await withTenantWriteCtx(organizationId, run);
}
