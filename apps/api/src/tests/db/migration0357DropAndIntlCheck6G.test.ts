/**
 * migration0357DropAndIntlCheck6G.test.ts — Real PG18 regression suite for DDL 0357:
 * 1. All 13 dead simulator / orphan tables are absent from public schema.
 * 2. All 5 surviving tables remain intact.
 * 3. sterilizer_equipments.location_room default is 'Стерилизационная'.
 * 4. patient_implant_installations.bone_density_class allows NULL with no default.
 * 5. organizations accepts global ISO country/currency codes (ES/EUR, AE/AED, US/USD, KG/KGS)
 *    and rejects invalid values ('123', 'ru', 'USA', 'eur', 'US', '') with PG 23514.
 * 6. service_catalog_items dropped duplicate btree index, keeps canonical + partial UNIQUE index
 *    (enforcing 23505 on active case/whitespace dupes while permitting inactive dupes and blank codes).
 * 7. family_groups has zero unbackfilled legacy balance rows (balance_kopecks = 0 AND balance <> 0).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { pool } from "../../db/client.js";
import {
	organizations,
	patientImplantInstallations,
	patients,
	serviceCatalogItems,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "migration0357DropAndIntlCheck6G";
const ORG_ES = fixtureUuid(FIXTURE, 1);
const ORG_AE = fixtureUuid(FIXTURE, 2);
const ORG_BAD = fixtureUuid(FIXTURE, 3);
const ORG_US = fixtureUuid(FIXTURE, 4);
const ORG_KG = fixtureUuid(FIXTURE, 5);
const PATIENT_ES = fixtureUuid(FIXTURE, 11);

const DROPPED_TABLES = [
	"bactericidal_irradiator_logs",
	"bactericidal_equipments",
	"general_cleaning_logs",
	"medical_waste_logs",
	"emergency_biohazard_logs",
	"temperature_humidity_logs",
	"temperature_humidity_equipments",
	"pre_sterilization_cleaning_logs",
	"anesthesia_logs",
	"drug_interactions",
	"landing_field_mappings",
	"workstation_usb_bindings",
	"dadata_geocoded_addresses",
] as const;

const PRESERVED_TABLES = [
	"autoclave_daily_tests",
	"electronic_prescriptions",
	"electronic_prescription_items",
	"sterilization_logs",
	"sterilizer_equipments",
] as const;

function readPgErrorCode(err: unknown): string | undefined {
	if (!err || typeof err !== "object") return undefined;
	const direct = Reflect.get(err, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(err, "cause");
	if (cause && typeof cause === "object") {
		const nested = Reflect.get(cause, "code");
		if (typeof nested === "string") return nested;
	}
	return undefined;
}

describe("Migration 0357 — Drop 13 Simulator Tables, ISO CHECK, Nullable Bone Density & Service Dedup (6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ES, ORG_AE, ORG_BAD, ORG_US, ORG_KG]);
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ES, ORG_AE, ORG_BAD, ORG_US, ORG_KG]);
	});

	test("1. All 13 dropped tables are absent and all 5 preserved tables remain in public schema", async () => {
		const client = await pool.connect();
		try {
			const res = await client.query<{ table_name: string }>(
				`SELECT table_name
				   FROM information_schema.tables
				  WHERE table_schema = 'public'
				    AND table_name = ANY($1::text[])`,
				[[...DROPPED_TABLES, ...PRESERVED_TABLES]],
			);
			const existing = new Set(res.rows.map((r) => r.table_name));
			for (const dropped of DROPPED_TABLES) {
				assert.equal(
					existing.has(dropped),
					false,
					`Dropped table "${dropped}" must not exist in public schema`,
				);
			}
			for (const kept of PRESERVED_TABLES) {
				assert.equal(
					existing.has(kept),
					true,
					`Preserved table "${kept}" must remain in public schema`,
				);
			}
		} finally {
			client.release();
		}
	});

	test("2. sterilizer_equipments.location_room default is 'Стерилизационная' and bone_density_class is nullable without default", async () => {
		const client = await pool.connect();
		try {
			const cols = await client.query<{
				table_name: string;
				column_name: string;
				is_nullable: string;
				column_default: string | null;
			}>(
				`SELECT table_name, column_name, is_nullable, column_default
				   FROM information_schema.columns
				  WHERE table_schema = 'public'
				    AND (
				      (table_name = 'sterilizer_equipments' AND column_name = 'location_room')
				      OR (table_name = 'patient_implant_installations' AND column_name = 'bone_density_class')
				    )`,
			);
			const byKey = new Map(cols.rows.map((r) => [`${r.table_name}.${r.column_name}`, r]));

			const roomCol = byKey.get("sterilizer_equipments.location_room");
			assert.ok(roomCol, "sterilizer_equipments.location_room must exist");
			assert.equal(roomCol.column_default?.includes("Стерилизационная"), true);
			assert.equal(roomCol.column_default?.includes("ЦСО"), false);

			const boneCol = byKey.get("patient_implant_installations.bone_density_class");
			assert.ok(boneCol, "patient_implant_installations.bone_density_class must exist");
			assert.equal(boneCol.is_nullable, "YES");
			assert.equal(boneCol.column_default, null);
		} finally {
			client.release();
		}
	});

	test("3. organizations accepts ES/EUR, AE/AED, US/USD, KG/KGS and rejects invalid codes with PG 23514", async () => {
		await withFixtureTenant(ORG_ES, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ES,
				name: "Clinica Madrid 0357",
				countryCode: "ES",
				currencyCode: "EUR",
				defaultLocale: "es-ES",
				regulatoryProfile: "custom",
			});
			await tx.insert(patients).values({
				id: PATIENT_ES,
				organizationId: ORG_ES,
				fullName: "Garcia Lopez Maria",
				phone: "+34600112233",
			});
			const [implant] = await tx
				.insert(patientImplantInstallations)
				.values({
					organizationId: ORG_ES,
					patientId: PATIENT_ES,
					toothNumberFdi: 36,
					implantBrand: "generic",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "35.00",
				})
				.returning({ boneDensityClass: patientImplantInstallations.boneDensityClass });
			assert.equal(
				implant?.boneDensityClass,
				null,
				"bone_density_class must default to NULL instead of phantom D2",
			);
		});

		await withFixtureTenant(ORG_AE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_AE,
				name: "Dubai Dental 0357",
				countryCode: "AE",
				currencyCode: "AED",
				defaultLocale: "ar-AE",
				regulatoryProfile: "custom",
			});
		});

		await withFixtureTenant(ORG_US, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_US,
				name: "Boston Smile 0357",
				countryCode: "US",
				currencyCode: "USD",
				defaultLocale: "en-US",
				regulatoryProfile: "custom",
			});
		});

		await withFixtureTenant(ORG_KG, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_KG,
				name: "Bishkek Clinic 0357",
				countryCode: "KG",
				currencyCode: "KGS",
				defaultLocale: "ky-KG",
				regulatoryProfile: "custom",
			});
		});

		const badCases: ReadonlyArray<{
			readonly label: string;
			readonly countryCode: string;
			readonly currencyCode: string;
		}> = [
			{ label: "numeric country 123", countryCode: "123", currencyCode: "EUR" },
			{ label: "lowercase country es", countryCode: "es", currencyCode: "EUR" },
			{ label: "3-letter country USA", countryCode: "USA", currencyCode: "USD" },
			{ label: "empty country", countryCode: "", currencyCode: "USD" },
			{ label: "numeric currency 123", countryCode: "ES", currencyCode: "123" },
			{ label: "lowercase currency eur", countryCode: "ES", currencyCode: "eur" },
			{ label: "2-letter currency US", countryCode: "US", currencyCode: "US" },
			{ label: "empty currency", countryCode: "AE", currencyCode: "" },
		];

		const client = await pool.connect();
		try {
			await client.query("BEGIN");
			await client.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_BAD]);
			for (const bad of badCases) {
				await client.query("SAVEPOINT sp_bad_org");
				await assert.rejects(
					client.query(
						`INSERT INTO public.organizations (id, name, country_code, currency_code)
						 VALUES ($1::uuid, 'Bad Org', $2, $3)`,
						[ORG_BAD, bad.countryCode, bad.currencyCode],
					),
					(err: unknown) =>
						readPgErrorCode(err) === "23514",
					`Expected PG 23514 check_violation for ${bad.label}`,
				);
				await client.query("ROLLBACK TO SAVEPOINT sp_bad_org");
			}
			await client.query("ROLLBACK");
		} finally {
			client.release();
		}
	});

	test("4. service_catalog_items dropped duplicate index and enforces partial UNIQUE on active normalized code", async () => {
		const client = await pool.connect();
		try {
			const idxRes = await client.query<{
				indexname: string;
				indisvalid: boolean;
			}>(
				`SELECT pi.indexname, ix.indisvalid
				   FROM pg_indexes pi
				   JOIN pg_class c ON c.relname = pi.indexname
				   JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = pi.schemaname
				   JOIN pg_index ix ON ix.indexrelid = c.oid
				  WHERE pi.schemaname = 'public'
				    AND pi.tablename = 'service_catalog_items'`,
			);
			const names = new Map(idxRes.rows.map((r) => [r.indexname, r.indisvalid]));
			assert.equal(
				names.has("idx_service_catalog_items_organization_id"),
				false,
				"Duplicate btree index idx_service_catalog_items_organization_id must be dropped",
			);
			assert.equal(names.get("service_catalog_items_organization_id_idx"), true);
			assert.equal(names.get("service_catalog_items_org_active_code_uniq"), true);
		} finally {
			client.release();
		}

		await withFixtureTenant(ORG_ES, async (tx) => {
			await tx.insert(serviceCatalogItems).values({
				organizationId: ORG_ES,
				code: "A16.07.099",
				title: "Primary Service 0357",
				priceKopecks: 100_000n,
				basePriceKopecks: 100_000n,
				isActive: true,
			});

			// Duplicate active code with different case & whitespace MUST fail with PG 23505
			await tx.execute(sql`SAVEPOINT sp_dup_active`);
			await assert.rejects(
				tx.insert(serviceCatalogItems).values({
					organizationId: ORG_ES,
					code: "  a16.07.099  ",
					title: "Duplicate Active Service 0357",
					priceKopecks: 120_000n,
					basePriceKopecks: 120_000n,
					isActive: true,
				}),
				(err: unknown) => readPgErrorCode(err) === "23505",
				"Duplicate active normalized code must fail with PG 23505",
			);
			await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_dup_active`);

			// Inactive duplicate with the same code MUST be allowed
			await tx.insert(serviceCatalogItems).values({
				organizationId: ORG_ES,
				code: " a16.07.099 ",
				title: "Archived Legacy Service 0357",
				priceKopecks: 90_000n,
				basePriceKopecks: 90_000n,
				isActive: false,
			});

			// Blank/whitespace codes MUST be allowed more than once when active
			await tx.insert(serviceCatalogItems).values([
				{
					organizationId: ORG_ES,
					code: "",
					title: "Custom Blank Service 1",
					priceKopecks: 10_000n,
					basePriceKopecks: 10_000n,
					isActive: true,
				},
				{
					organizationId: ORG_ES,
					code: "   ",
					title: "Custom Blank Service 2",
					priceKopecks: 20_000n,
					basePriceKopecks: 20_000n,
					isActive: true,
				},
			]);

			const rows = await tx
				.select({ id: serviceCatalogItems.id })
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_ES));
			assert.equal(rows.length, 4);
		});
	});

	test("5. family_groups has zero rows with balance_kopecks = 0 AND balance <> 0", async () => {
		const client = await pool.connect();
		try {
			await client.query("SELECT set_config('app.superuser_bypass', 'on', false)");
			const colCheck = await client.query<{ exists: boolean }>(
				`SELECT EXISTS (
					SELECT 1 FROM information_schema.columns
					 WHERE table_schema = 'public' AND table_name = 'family_groups' AND column_name = 'balance'
				) AS exists`,
			);
			if (colCheck.rows[0]?.exists) {
				const res = await client.query<{ cnt: number }>(
					`SELECT count(*)::int AS cnt
					   FROM public.family_groups
					  WHERE balance_kopecks = 0
					    AND balance IS NOT NULL
					    AND balance <> 0`,
				);
				assert.equal(res.rows[0]?.cnt, 0);
			}
		} finally {
			client.release();
		}
	});
});
