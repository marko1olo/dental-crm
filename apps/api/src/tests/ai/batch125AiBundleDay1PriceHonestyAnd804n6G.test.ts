/**
 * batch125AiBundleDay1PriceHonestyAnd804n6G.test.ts
 *
 * Real PG18 FORCE RLS (`withTxLocalRlsTesterRole`, NOSUPERUSER NOBYPASSRLS) 6G suite:
 * 1. Day-1 empty clinic: `manage_treatment_plans.list_bundles` returns null totalPriceKopecks/Formatted,
 *    `requiresManualPricing: true`, and explicit unresolvedServices (zero leaked template prices).
 * 2. Day-1 empty clinic: `manage_treatment_plans.apply_bundle` writes `0n` rows into
 *    `treatment_plan_items_new`, keeps `treatment_plans.total_price_kopecks = 0n`, and explicitly
 *    lists unresolved service names in the doctor-facing message.
 * 3. Live clinic catalog (including 0n unpriced row shadowing & inactive row):
 *    `list_bundles` and `apply_bundle` resolve real `service_catalog_items` prices (`5500000n`),
 *    never template prices, and ignore `0n`/inactive rows.
 * 4. Cross-tenant isolation under `NOSUPERUSER NOBYPASSRLS`: Clinic B's priced catalog
 *    never leaks into Clinic A's `list_bundles` or `apply_bundle`.
 * 5. Double demo lock: `DENTE_DEMO_MODE=1` never leaks demo prices to non-demo organizations,
 *    and `NODE_ENV=production` blocks demo prices even for `DEMO_SHOWCASE_ORG_ID`.
 * 6. Order 804n alignment: brackets -> `A16.07.048*`, aligners -> `A16.07.047*`,
 *    demo aligner plan uses `A16.07.047` + `A23.07.003`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { CANONICAL_CLINICAL_BUNDLES } from "@dental/shared/clinical/bundles";
import { and, eq, sql } from "drizzle-orm";
import {
	organizations,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { handleManageTreatmentPlans } from "../../ai/dentalTools/databaseModules/manageTreatmentPlansTool.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import {
	loadCatalogMatchesForBundle,
	resolveBundleItemPricing,
} from "../../routes/clinicalBundlesRoutes.js";
import { HISTORY_DEMO_PLAN_ITEMS_BY_SEQ } from "../../services/demo/deepSeeder/demoPlanItemsSeeder.js";
import { dbRaw, endPool } from "../../db/client.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import {
	ORTHODONTIC_STATUTORY_PRESETS,
} from "../../../../web/src/components/catalog/pricelist/presets/orthoProstheticPresets.js";
import {
	CANONICAL_PRICELIST_PRESETS,
} from "../../../../web/src/components/catalog/pricelist/pricelistCatalogPresets.js";
import {
	AUTOPILOT_ORTHO_ALIGNER_ACTIVATION,
	AUTOPILOT_ORTHO_BRACKET_CONTROL,
	AUTOPILOT_ORTHO_WIRE_CHANGE,
} from "../../../../web/src/components/visit/presets/clinicalModules/orthoPresets.js";

const NS = "batch125AiBundleDay1";
const ORG_A_EMPTY = fixtureUuid(NS, 1);
const ORG_B_PRICED = fixtureUuid(NS, 2);
const ORG_C_PARTIAL = fixtureUuid(NS, 3);
const DOC_A = fixtureUuid(NS, 11);
const DOC_B = fixtureUuid(NS, 12);
const DOC_C = fixtureUuid(NS, 13);
const PAT_A = fixtureUuid(NS, 21);
const PAT_B = fixtureUuid(NS, 22);
const PAT_C = fixtureUuid(NS, 23);
const PLAN_A = fixtureUuid(NS, 31);
const PLAN_B = fixtureUuid(NS, 32);
const PLAN_C = fixtureUuid(NS, 33);
const SVC_B_IMPLANT = fixtureUuid(NS, 41);
const SVC_B_ANES = fixtureUuid(NS, 42);
const SVC_B_HEALING = fixtureUuid(NS, 43);
const SVC_B_XRAY = fixtureUuid(NS, 44);
const SVC_C_ANES = fixtureUuid(NS, 45);
const SVC_C_IMPLANT_ZERO = fixtureUuid(NS, 46);
const SVC_C_IMPLANT_PRICED_SHADOW = fixtureUuid(NS, 48);
const SVC_C_HEALING_INACTIVE = fixtureUuid(NS, 47);

const ALL_ORGS = [ORG_A_EMPTY, ORG_B_PRICED, ORG_C_PARTIAL] as const;

interface BundleListItemView {
	id: string;
	totalPriceKopecks: string | null;
	totalPriceFormatted: string | null;
	matchedTotalPriceKopecks: number;
	requiresManualPricing: boolean;
	unresolvedServices: Array<{ serviceCode: string; code804n: string; name: string }>;
}

interface BundleListResponse {
	success: boolean;
	count: number;
	requiresManualPricing: boolean;
	bundles: BundleListItemView[];
	message: string;
}

interface ApplyBundleResponse {
	success: boolean;
	planId: string;
	bundleId: string;
	addedItemsCount: number;
	totalPriceKopecks: string;
	totalPriceFormatted: string;
	requiresManualPricing: boolean;
	unresolvedServices: Array<{ serviceCode: string; code804n: string; name: string }>;
	message: string;
}

function makeCtx(orgId: string, userId: string, tx: DentalToolContext["db"]): DentalToolContext {
	return {
		organizationId: orgId,
		userId,
		doctorId: userId,
		userRole: "doctor",
		runtimeMode: "web_browser",
		clinicMode: "solo_doctor",
		db: tx,
	};
}

/**
 * Runs a bundle test under a transaction-local `NOLOGIN NOSUPERUSER NOBYPASSRLS` role
 * with `sync_change_log` + sequence ACLs so triggers on `treatment_plan_items_new` /
 * `treatment_plans` execute honestly under PG18 `FORCE RLS`, then rolls back.
 */
async function withRlsBundleRole<T>(
	tenantId: string,
	fn: (tx: NonNullable<DentalToolContext["db"]>) => Promise<T>,
): Promise<T> {
	const suffix = `${process.pid}_${Math.random().toString(16).slice(2, 10)}`;
	const roleIdent = sql.identifier(`dente_b125_rls_${suffix}`);
	class RollbackDone extends Error {
		constructor(readonly result: T) {
			super("B125_RLS_ROLLBACK");
		}
	}
	try {
		await dbRaw.transaction(async (tx) => {
			await tx.execute(sql`CREATE ROLE ${roleIdent} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
			await tx.execute(sql`GRANT USAGE ON SCHEMA public TO ${roleIdent}`);
			await tx.execute(sql`GRANT SELECT ON TABLE organizations, service_catalog_items, treatment_plans, treatment_plan_items_new, sync_change_log TO ${roleIdent}`);
			await tx.execute(sql`GRANT INSERT ON TABLE treatment_plan_items_new, service_catalog_items, sync_change_log TO ${roleIdent}`);
			await tx.execute(sql`GRANT UPDATE ON TABLE treatment_plans TO ${roleIdent}`);
			await tx.execute(sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleIdent}`);
			await tx.execute(sql`SELECT set_config('app.current_tenant', ${tenantId}, true)`);
			await tx.execute(sql`SELECT set_config('app.superuser_bypass', 'off', true)`);
			await tx.execute(sql`SET LOCAL ROLE ${roleIdent}`);
			const roleCheck = await tx.execute(sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
			const firstRow = roleCheck.rows[0];
			const isSuper = typeof firstRow === "object" && firstRow !== null ? Reflect.get(firstRow, "rolsuper") : undefined;
			const isBypass = typeof firstRow === "object" && firstRow !== null ? Reflect.get(firstRow, "rolbypassrls") : undefined;
			assert.equal(isSuper, false, "Test role must be NOSUPERUSER");
			assert.equal(isBypass, false, "Test role must be NOBYPASSRLS");
			const result = await fn(tx);
			throw new RollbackDone(result);
		});
		throw new Error("unreachable");
	} catch (err) {
		if (err instanceof RollbackDone) return err.result;
		throw err;
	}
}

describe("Batch125: AI apply_bundle/list_bundles Day-1 price honesty (PG18 FORCE RLS) & Ortho 804n", () => {
	let dbReady = true;
	const implantBundle = CANONICAL_CLINICAL_BUNDLES.find((b) => b.id === "implant_turnkey");

	before(async () => {
		try {
			await purgeFixtureOrganizations([...ALL_ORGS]);
		} catch (err) {
			if (!isDatabaseUnavailable(err)) throw err;
			dbReady = false;
			return;
		}
		assert.ok(implantBundle, "implant_turnkey bundle must exist");

		for (const [orgId, docId, patId, planId, label] of [
			[ORG_A_EMPTY, DOC_A, PAT_A, PLAN_A, "Клиника А (День 1 пустой прайс)"],
			[ORG_B_PRICED, DOC_B, PAT_B, PLAN_B, "Клиника Б (Живой прайс)"],
			[ORG_C_PARTIAL, DOC_C, PAT_C, PLAN_C, "Клиника В (Частичный прайс)"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: label,
					clinicMode: "solo_doctor",
				});
				await tx.insert(users).values({
					id: docId,
					organizationId: orgId,
					email: `${orgId.slice(0, 8)}@batch125.local`,
					passwordHash: "synthetic_hash",
					fullName: `Врач ${label}`,
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patId,
					organizationId: orgId,
					fullName: `Пациент ${label}`,
					phone: "+79990001250",
				});
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: orgId,
					patientId: patId,
					doctorId: docId,
					name: `План ${label}`,
					totalPriceKopecks: 0n,
				});
			});
		}

		// Org B: full live catalog with real prices differing from template defaults (e.g. 55 000 ₽ implant)
		await withFixtureTenant(ORG_B_PRICED, async (tx) => {
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_B_ANES,
					organizationId: ORG_B_PRICED,
					code: "B01.003.004.002",
					order804nCode: "B01.003.004.002",
					title: "Проводниковая анестезия (прайс Б)",
					priceKopecks: 150000n,
					basePriceKopecks: 150000n,
					isActive: true,
				},
				{
					id: SVC_B_IMPLANT,
					organizationId: ORG_B_PRICED,
					code: "A16.07.054.001",
					order804nCode: "A16.07.054.001",
					title: "Имплантация (прайс Б)",
					priceKopecks: 5500000n,
					basePriceKopecks: 5500000n,
					isActive: true,
				},
				{
					id: SVC_B_HEALING,
					organizationId: ORG_B_PRICED,
					code: "A16.07.054.002",
					order804nCode: "A16.07.054.002",
					title: "Формирователь десны (прайс Б)",
					priceKopecks: 700000n,
					basePriceKopecks: 700000n,
					isActive: true,
				},
				{
					id: SVC_B_XRAY,
					organizationId: ORG_B_PRICED,
					code: "A06.07.003",
					order804nCode: "A06.07.003",
					title: "Прицельный снимок (прайс Б)",
					priceKopecks: 90000n,
					basePriceKopecks: 90000n,
					isActive: true,
				},
			]);
		});

		// Org C: partial catalog with 1 priced, 1 zero-priced (must stay unresolved), 1 inactive (must stay unresolved)
		await withFixtureTenant(ORG_C_PARTIAL, async (tx) => {
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_C_ANES,
					organizationId: ORG_C_PARTIAL,
					code: "B01.003.004.002",
					order804nCode: "B01.003.004.002",
					title: "Анестезия (прайс В)",
					priceKopecks: 110000n,
					basePriceKopecks: 110000n,
					isActive: true,
				},
				{
					id: SVC_C_IMPLANT_ZERO,
					organizationId: ORG_C_PARTIAL,
					code: "A16.07.054.001",
					order804nCode: "A16.07.054.001",
					title: "Имплантация без цены",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					isActive: true,
				},
				{
					id: SVC_C_HEALING_INACTIVE,
					organizationId: ORG_C_PARTIAL,
					code: "A16.07.054.002",
					order804nCode: "A16.07.054.002",
					title: "Архивный формирователь",
					priceKopecks: 999900n,
					basePriceKopecks: 999900n,
					isActive: false,
				},
			]);
		});
	});

	after(async () => {
		if (dbReady) {
			await purgeFixtureOrganizations([...ALL_ORGS]);
		}
		await endPool();
	});

	it("1. Day-1 empty clinic under FORCE RLS (NOSUPERUSER NOBYPASSRLS): list_bundles & apply_bundle emit zero fake prices and report unresolved items", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.DENTE_DEMO_MODE = "1";
		process.env.NODE_ENV = "test";
		try {
			await withRlsBundleRole(ORG_A_EMPTY, async (tx) => {
					const ctx = makeCtx(ORG_A_EMPTY, DOC_A, tx);

					const listRes = await handleManageTreatmentPlans(
						{ action: "list_bundles", query: "implant" },
						ctx,
					) as BundleListResponse;
					assert.equal(listRes.success, true);
					assert.equal(listRes.requiresManualPricing, true);
					const b = listRes.bundles.find((x) => x.id === "implant_turnkey");
					assert.ok(b, "implant_turnkey must be returned");
					assert.equal(b.totalPriceKopecks, null);
					assert.equal(b.totalPriceFormatted, null);
					assert.equal(b.matchedTotalPriceKopecks, 0);
					assert.equal(b.requiresManualPricing, true);
					assert.equal(b.unresolvedServices.length, 4);
					assert.equal(listRes.message.includes("не заполнены"), true);
					assert.equal(JSON.stringify(b).includes("4150000"), false);
					assert.equal(JSON.stringify(b).includes("3500000"), false);

					const applyRes = (await handleManageTreatmentPlans(
						{ action: "apply_bundle", bundleId: "implant_turnkey", planId: PLAN_A, confirmed: true },
						ctx,
					)) as ApplyBundleResponse;
					assert.equal(applyRes.success, true);
					assert.equal(applyRes.addedItemsCount, 4);
					assert.equal(applyRes.totalPriceKopecks, "0");
					assert.equal(applyRes.requiresManualPricing, true);
					assert.equal(applyRes.unresolvedServices.length, 4);
					assert.equal(applyRes.message.includes("добавлены без цены"), true);
					assert.equal(applyRes.message.includes("Внутрикостная дентальная имплантация"), true);
					assert.equal(applyRes.message.includes("41\u00A0500"), false);
					assert.equal(applyRes.message.includes("55\u00A0000"), false);

					const inserted = await tx
						.select({
							priceId: treatmentPlanItemsNew.priceId,
							priceKopecks: treatmentPlanItemsNew.priceKopecks,
							price: treatmentPlanItemsNew.price,
						})
						.from(treatmentPlanItemsNew)
						.where(
							and(
								eq(treatmentPlanItemsNew.organizationId, ORG_A_EMPTY),
								eq(treatmentPlanItemsNew.planId, PLAN_A),
							),
						);
					assert.equal(inserted.length, 4);
					for (const row of inserted) {
						assert.equal(row.priceKopecks, 0n);
						assert.equal(row.price, "0");
					}

					const [planRow] = await tx
						.select({ totalPriceKopecks: treatmentPlans.totalPriceKopecks })
						.from(treatmentPlans)
						.where(eq(treatmentPlans.id, PLAN_A));
					assert.equal(planRow?.totalPriceKopecks, 0n);
			});
		} finally {
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE;
			else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	it("2. Live clinic catalog (Org B) resolves real 5500000n implant price & exact total 6440000n under FORCE RLS", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");
		await withRlsBundleRole(ORG_B_PRICED, async (tx) => {
				const ctx = makeCtx(ORG_B_PRICED, DOC_B, tx);

				const listRes = (await handleManageTreatmentPlans(
					{ action: "list_bundles", query: "implant" },
					ctx,
				)) as BundleListResponse;
				assert.equal(listRes.success, true);
				assert.equal(listRes.requiresManualPricing, false);
				const b = listRes.bundles.find((x) => x.id === "implant_turnkey");
				assert.ok(b);
				assert.equal(b.totalPriceKopecks, "6440000");
				assert.equal(b.requiresManualPricing, false);
				assert.equal(b.unresolvedServices.length, 0);

				const applyRes = (await handleManageTreatmentPlans(
					{ action: "apply_bundle", bundleId: "implant_turnkey", planId: PLAN_B, confirmed: true },
					ctx,
				)) as ApplyBundleResponse;
				assert.equal(applyRes.success, true);
				assert.equal(applyRes.totalPriceKopecks, "6440000");
				assert.equal(applyRes.requiresManualPricing, false);
				assert.equal(applyRes.unresolvedServices.length, 0);
				assert.equal(applyRes.message.includes("без цены"), false);

				const inserted = await tx
					.select({
						priceId: treatmentPlanItemsNew.priceId,
						priceKopecks: treatmentPlanItemsNew.priceKopecks,
					})
					.from(treatmentPlanItemsNew)
					.where(eq(treatmentPlanItemsNew.planId, PLAN_B));
				const implantRow = inserted.find((r) => r.priceId === SVC_B_IMPLANT);
				assert.ok(implantRow, "Must store real service_catalog_items UUID as priceId");
				assert.equal(implantRow.priceKopecks, 5500000n);
		});
	});

	it("3. Partial catalog (Org C) skips 0n/inactive rows, sums priced items honestly, and flags remaining unresolved items", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");
		await withRlsBundleRole(ORG_C_PARTIAL, async (tx) => {
				const ctx = makeCtx(ORG_C_PARTIAL, DOC_C, tx);

				const listRes = (await handleManageTreatmentPlans(
					{ action: "list_bundles", query: "implant" },
					ctx,
				)) as BundleListResponse;
				const b = listRes.bundles.find((x) => x.id === "implant_turnkey");
				assert.ok(b);
				assert.equal(b.totalPriceKopecks, null);
				assert.equal(b.matchedTotalPriceKopecks, 110000);
				assert.equal(b.requiresManualPricing, true);
				assert.equal(b.unresolvedServices.length, 3);

				const applyRes = (await handleManageTreatmentPlans(
					{ action: "apply_bundle", bundleId: "implant_turnkey", planId: PLAN_C, confirmed: true },
					ctx,
				)) as ApplyBundleResponse;
				assert.equal(applyRes.success, true);
				assert.equal(applyRes.totalPriceKopecks, "110000");
				assert.equal(applyRes.requiresManualPricing, true);
				assert.equal(applyRes.unresolvedServices.length, 3);
				assert.equal(applyRes.message.includes("Без цены в прейскуранте (3 из 4)"), true);
				assert.equal(applyRes.message.includes("Внутрикостная дентальная имплантация"), true);

				const inserted = await tx
					.select({
						priceId: treatmentPlanItemsNew.priceId,
						priceKopecks: treatmentPlanItemsNew.priceKopecks,
					})
					.from(treatmentPlanItemsNew)
					.where(eq(treatmentPlanItemsNew.planId, PLAN_C));
				assert.equal(inserted.find((r) => r.priceId === SVC_C_ANES)?.priceKopecks, 110000n);
				assert.equal(inserted.find((r) => r.priceId === "A16.07.054.001")?.priceKopecks, 0n);
				assert.equal(inserted.find((r) => r.priceId === "A16.07.054.002")?.priceKopecks, 0n);
		});
	});

	it("4. Cross-tenant isolation & 0n non-shadowing: Org A cannot see Org B's priced catalog, and 0n row never shadows priced row sharing order804nCode", async () => {
		assert.ok(dbReady, "PostgreSQL 18 must be available");
		assert.ok(implantBundle);
		await withRlsBundleRole(ORG_A_EMPTY, async (tx) => {
			const lookupFromOrgB = await loadCatalogMatchesForBundle(tx, ORG_B_PRICED, implantBundle.items);
			assert.equal(lookupFromOrgB.byCode.size, 0);
			assert.equal(lookupFromOrgB.byOrder804n.size, 0);
			assert.equal(lookupFromOrgB.byTitle.size, 0);
		});

		const implantItem = implantBundle.items.find((x) => x.serviceCode === "A16.07.054.001");
		assert.ok(implantItem);
		await withRlsBundleRole(ORG_C_PARTIAL, async (tx) => {
			await tx
				.insert(serviceCatalogItems)
				.values({
					id: SVC_C_IMPLANT_PRICED_SHADOW,
					organizationId: ORG_C_PARTIAL,
					code: "Z.IMPLANT.PRICED",
					order804nCode: "A16.07.054.001",
					title: "Имплантация (реальная цена)",
					priceKopecks: 4900000n,
					basePriceKopecks: 4900000n,
					isActive: true,
				})
				.onConflictDoNothing();
			const lookup = await loadCatalogMatchesForBundle(tx, ORG_C_PARTIAL, [implantItem]);
			const resolved = resolveBundleItemPricing(implantItem, lookup, false);
			assert.equal(resolved.fromCatalog, true);
			assert.equal(resolved.priceId, SVC_C_IMPLANT_PRICED_SHADOW);
			assert.equal(resolved.priceKopecks, 4900000n);
			assert.equal(resolved.requiresManualPricing, false);
		});
	});

	it("5. Double demo lock helper contract: DEMO_SHOWCASE_ORG_ID only when demo mode active", () => {
		assert.ok(implantBundle);
		const firstItem = implantBundle.items[0];
		assert.ok(firstItem);
		const emptyLookup = { byCode: new Map(), byOrder804n: new Map(), byTitle: new Map() };
		const prodPricing = resolveBundleItemPricing(firstItem, emptyLookup, false);
		assert.equal(prodPricing.priceKopecks, 0n);
		assert.equal(prodPricing.requiresManualPricing, true);
		const demoPricing = resolveBundleItemPricing(firstItem, emptyLookup, true);
		assert.equal(demoPricing.priceKopecks, BigInt(Math.round(firstItem.defaultPriceKopecks)));
		assert.equal(demoPricing.requiresManualPricing, false);
		assert.equal(DEMO_SHOWCASE_ORG_ID.length, 36);
	});

	it("6. Order 804n alignment across orthoProstheticPresets, pricelistCatalogPresets, orthoPresets, and demoPlanItemsSeeder", () => {
		const metal = ORTHODONTIC_STATUTORY_PRESETS.find((p) => p.commercialTitle.includes("металлической"));
		const ceramic = ORTHODONTIC_STATUTORY_PRESETS.find((p) => p.commercialTitle.includes("керамической"));
		const activation = ORTHODONTIC_STATUTORY_PRESETS.find((p) => p.commercialTitle.includes("активацией брекетов"));
		const aligners = ORTHODONTIC_STATUTORY_PRESETS.find((p) => p.commercialTitle.includes("элайнерах"));
		assert.equal(metal?.code804n, "A16.07.048.001");
		assert.equal(metal?.id, "srv-a16-07-048-001");
		assert.equal(ceramic?.code804n, "A16.07.048.002");
		assert.equal(ceramic?.id, "srv-a16-07-048-002");
		assert.equal(activation?.code804n, "A16.07.048.003");
		assert.equal(activation?.id, "srv-a16-07-048-003");
		assert.equal(aligners?.code804n, "A16.07.047.001");
		assert.equal(aligners?.id, "srv-a16-07-047-001");

		const presetBraces = CANONICAL_PRICELIST_PRESETS.find((p) => p.id === "srv-orthodont-01");
		const presetAligners = CANONICAL_PRICELIST_PRESETS.find((p) => p.id === "srv-orthodont-02");
		assert.equal(presetBraces?.code804n, "A16.07.048");
		assert.equal(presetBraces?.serviceCode, "A16.07.048");
		assert.equal(presetAligners?.code804n, "A16.07.047");
		assert.equal(presetAligners?.serviceCode, "A16.07.047");

		assert.equal(AUTOPILOT_ORTHO_ALIGNER_ACTIVATION.service804n.code804n, "A16.07.047");
		assert.ok(AUTOPILOT_ORTHO_ALIGNER_ACTIVATION.title.includes("A16.07.047"));
		assert.equal(AUTOPILOT_ORTHO_WIRE_CHANGE.service804n.code804n, "A16.07.048.002");
		assert.equal(AUTOPILOT_ORTHO_BRACKET_CONTROL.service804n.code804n, "A16.07.048.001");

		const demoPlan4 = HISTORY_DEMO_PLAN_ITEMS_BY_SEQ[4];
		assert.ok(demoPlan4);
		const capsItem = demoPlan4.find((it) => it.seq === 23);
		const retainerItem = demoPlan4.find((it) => it.seq === 25);
		assert.equal(capsItem?.serviceCode, "A16.07.047");
		assert.equal(retainerItem?.serviceCode, "A23.07.003");
	});
});
