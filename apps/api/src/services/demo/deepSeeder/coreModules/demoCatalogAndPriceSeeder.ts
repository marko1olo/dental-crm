/**
 * demoCatalogAndPriceSeeder.ts — Baseline 804n Services & Pricelist Seeder under RLS (Layer 2).
 */

import { sql } from "drizzle-orm";
import { createApiLogger, safeLogError } from "../../../../observability/logger.js";
import { withTenantWriteCtx, type TenantDb } from "../../../../db/rls.js";
import { seedBaseline804nServicesInDb } from "../../../../db/pricelistQuery.js";
import { DEMO_SHOWCASE_ORG_ID } from "../types.js";

const logger = createApiLogger("demoCatalogAndPriceSeeder");

/**
 * Гарантирует наличие базового клинического справочника услуг Приказа 804н для демо-организации.
 * Выполняется строго под контекстом тенанта (RLS) для предотвращения загрязнения чужих данных.
 */
export async function ensureDemoPricelistCatalog(
	forceReset = false,
	externalTx?: TenantDb,
): Promise<void> {
	try {
		const run = async (tx: TenantDb) => {
			await seedBaseline804nServicesInDb(
				DEMO_SHOWCASE_ORG_ID,
				{
					replace: forceReset,
				},
				tx,
			);
			if (forceReset) {
				await tx.execute(sql`
					DELETE FROM service_catalog_items AS s
					WHERE s.organization_id = ${DEMO_SHOWCASE_ORG_ID}::uuid
						AND s.is_active = false
						AND NOT EXISTS (SELECT 1 FROM treatment_items AS t WHERE t.organization_id = s.organization_id AND t.service_id = s.id)
						AND NOT EXISTS (SELECT 1 FROM procedure_tech_cards AS p WHERE p.organization_id = s.organization_id AND p.service_id = s.id)
						AND NOT EXISTS (SELECT 1 FROM procedure_material_rules AS m WHERE m.organization_id = s.organization_id AND m.service_id = s.id)
						AND NOT EXISTS (SELECT 1 FROM clinic_service_price_overrides AS o WHERE o.organization_id = s.organization_id AND o.service_id = s.id)
						AND NOT EXISTS (SELECT 1 FROM country_fiscal_codes AS c WHERE c.organization_id = s.organization_id AND c.service_catalog_item_id = s.id)
						AND NOT EXISTS (SELECT 1 FROM patient_abonements AS a WHERE a.organization_id = s.organization_id AND a.service_catalog_item_id = s.id)
				`);
			}
		};
		if (externalTx) {
			await run(externalTx);
		} else {
			await withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, run);
		}
	} catch (pricelistErr) {
		logger.warn(
			{ err: safeLogError(pricelistErr), organizationId: DEMO_SHOWCASE_ORG_ID },
			"Не удалось засеять прайс 804н для демо",
		);
	}
}
