/**
 * demoCatalogAndPriceSeeder.ts — Baseline 804n Services & Pricelist Seeder under RLS (Layer 2).
 */

import { createApiLogger, safeLogError } from "../../../../observability/logger.js";
import { withTenantWriteCtx } from "../../../../db/rls.js";
import { seedBaseline804nServicesInDb } from "../../../../db/pricelistQuery.js";
import { DEMO_SHOWCASE_ORG_ID } from "../types.js";

const logger = createApiLogger("demoCatalogAndPriceSeeder");

/**
 * Гарантирует наличие базового клинического справочника услуг Приказа 804н для демо-организации.
 * Выполняется строго под контекстом тенанта (RLS) для предотвращения загрязнения чужих данных.
 */
export async function ensureDemoPricelistCatalog(forceReset = false): Promise<void> {
	try {
		await withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			await seedBaseline804nServicesInDb(
				DEMO_SHOWCASE_ORG_ID,
				{
					replace: forceReset,
				},
				tx,
			);
		});
	} catch (pricelistErr) {
		logger.warn(
			{ err: safeLogError(pricelistErr), organizationId: DEMO_SHOWCASE_ORG_ID },
			"Не удалось засеять прайс 804н для демо",
		);
	}
}
