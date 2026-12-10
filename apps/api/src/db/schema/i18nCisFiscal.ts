/**
 * apps/api/src/db/schema/i18nCisFiscal.ts
 *
 * Wave W17 (DDL 0343): Per-country fiscal codes table (`country_fiscal_codes`)
 * for 17-digit Uzbekistan IKPU (tasnif.soliq.uz), RF KND 1151156 Code "1" vs "2",
 * Kazakhstan KTRU/OKED, and CIS multi-country fiscal mappings.
 * Enforces FORCE RLS + ON DELETE RESTRICT + native PG18 uuidv7().
 */

import type { CisCountryCode, NdflDeductionCode } from "@dental/shared";
import { sql } from "drizzle-orm";
import {
	check,
	index,
	jsonb,
	pgTable,
	text,
	timestamp,
	unique,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth.js";
import { serviceCatalogItems } from "./clinical/treatmentPlans/treatmentPlanItemsTable.js";

export const countryFiscalCodes = pgTable(
	"country_fiscal_codes",
	{
		id: uuid("id").primaryKey().default(sql`uuidv7()`),
		organizationId: uuid("organization_id")
			.notNull()
			.references(() => organizations.id, { onDelete: "restrict" }),
		serviceCatalogItemId: uuid("service_catalog_item_id")
			.notNull()
			.references(() => serviceCatalogItems.id, { onDelete: "restrict" }),
		countryCode: varchar("country_code", { length: 8 })
			.$type<CisCountryCode>()
			.notNull(),
		fiscalCode: text("fiscal_code").notNull(),
		packageCode: text("package_code"),
		taxDeductionCode: varchar("tax_deduction_code", {
			length: 2,
		}).$type<NdflDeductionCode>(),
		metadataJson: jsonb("metadata_json")
			.$type<Record<string, unknown>>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(t) => ({
		orgServiceCountryUnique: unique(
			"uq_country_fiscal_codes_org_service_country",
		).on(t.organizationId, t.serviceCatalogItemId, t.countryCode),
		orgCountryIdx: index("idx_country_fiscal_codes_org_country").on(
			t.organizationId,
			t.countryCode,
			t.serviceCatalogItemId,
		),
		countryCheck: check(
			"chk_country_fiscal_codes_country",
			sql`${t.countryCode} IN ('RU', 'KZ', 'UZ', 'BY', 'AM', 'KG')`,
		),
		uzIkpuCheck: check(
			"chk_country_fiscal_codes_uz_ikpu",
			sql`${t.countryCode} <> 'UZ' OR ${t.fiscalCode} ~ '^[0-9]{17}$'`,
		),
		taxDeductionCheck: check(
			"chk_country_fiscal_codes_tax_deduction",
			sql`${t.taxDeductionCode} IS NULL OR ${t.taxDeductionCode} IN ('1', '2')`,
		),
	}),
);

export type CountryFiscalCodeRow = typeof countryFiscalCodes.$inferSelect;
export type NewCountryFiscalCodeRow = typeof countryFiscalCodes.$inferInsert;
