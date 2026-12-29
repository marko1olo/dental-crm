import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { DEMO_SHOWCASE_ORG_ID, generateUuidV7 } from "@dental/shared";
import {
	inventoryItems,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { registerInvoiceRoutes } from "../../routes/invoiceRoutes/index.js";
import { buildPlanItemsForValidation } from "../../routes/invoiceRoutes/helpers/planItemsValidationBuilder.js";
import { registerAlignerRoutes } from "../../routes/orthodontics/alignerRoutes.js";
import { registerArchwireRoutes } from "../../routes/orthodontics/archwireRoutes.js";
import {
	isOrthoDemoPricingAllowed,
	resolveOrthoMaterialCost,
	resolveOrthoServicePrice,
} from "../../routes/orthodontics/orthoPricelistResolver.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { syncUpsertPlanLedgerItems } from "../../routes/treatmentPlan/handlers/mutations/planLedgerSync.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch59BundlesOrthoDay1";
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 3);
const VISIT_ALIGNER_ID = fixtureUuid(NS, 4);
const VISIT_ARCHWIRE_ID = fixtureUuid(NS, 5);
const PLAN_CODE_ID = fixtureUuid(NS, 6);
const PLAN_APPROVED_ID = fixtureUuid(NS, 7);
const PLAN_ITEM_DAY1_ID = fixtureUuid(NS, 8);
const PLAN_ITEM_UNPRICED_CODE_ID = fixtureUuid(NS, 9);
const SERVICE_HYGIENE_ID = fixtureUuid(NS, 10);
const SERVICE_ALIGNER_ID = fixtureUuid(NS, 11);
const SERVICE_ORDER_ALIAS_ID = fixtureUuid(NS, 12);
const SERVICE_ARCHWIRE_ID = fixtureUuid(NS, 13);
const INV_ITEM_UNRELATED_ID = fixtureUuid(NS, 14);

async function cleanupFixture(): Promise<void> {
	await withFixtureTenant(ORG_ID, async (tx) => {
		await tx.delete(invoiceItems).where(eq(invoiceItems.organizationId, ORG_ID));
		await tx.delete(patientInvoices).where(eq(patientInvoices.organizationId, ORG_ID));
		await tx.delete(treatmentItems).where(eq(treatmentItems.organizationId, ORG_ID));
		await tx.delete(treatmentPlanItemsNew).where(eq(treatmentPlanItemsNew.organizationId, ORG_ID));
		await tx.delete(treatmentPlans).where(eq(treatmentPlans.organizationId, ORG_ID));
		await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
		await tx.delete(inventoryItems).where(eq(inventoryItems.organizationId, ORG_ID));
		await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID));
		await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
	});
	await purgeFixtureOrganizations([ORG_ID]);
}

describe("Batch59: Ortho Day-1 null pricing & priceId/serviceCode UUID seam (PG18 6G)", () => {
	let app: FastifyInstance;
	let authHeaders: Record<string, string>;

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.NODE_ENV = "development";

		await cleanupFixture();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Тестовая клиника Batch59 День 1",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: "batch59_doctor@example.com",
					passwordHash: "synthetic_hash",
					fullName: "Врач Ортодонт Тестов",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Ортодонтии День 1",
					phone: "+79990005959",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values([
					{
						id: VISIT_ALIGNER_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						startedAt: new Date("2026-12-30T10:00:00.000Z"),
					},
					{
						id: VISIT_ARCHWIRE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						startedAt: new Date("2026-12-30T11:00:00.000Z"),
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(treatmentPlans)
				.values([
					{
						id: PLAN_CODE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						name: "План День 1 с кодами",
						totalPriceKopecks: 0n,
					},
					{
						id: PLAN_APPROVED_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						name: "План на утверждение с кодами",
						status: "Approved",
						totalPriceKopecks: 0n,
					},
				])
				.onConflictDoNothing();

			await tx.insert(inventoryItems).values({
				id: INV_ITEM_UNRELATED_ID,
				organizationId: ORG_ID,
				name: "Стоматологическая лампа",
				category: "other",
				unit: "шт.",
				pricePerUnit: "9900.00",
				unitCostKopecks: 990000n,
				pricePerUnitKopecks: 990000n,
				stockQuantity: "5",
				currentQty: "5",
				criticalThreshold: null,
			});
		});

		app = createTenantTestApp();
		registerAlignerRoutes(app);
		registerArchwireRoutes(app);
		await app.register(registerInvoiceRoutes);
		await app.ready();

		const token = signToken(
			{
				userId: DOCTOR_ID,
				organizationId: ORG_ID,
				role: "doctor",
			},
			authTokenSecret(),
			3600,
		);
		authHeaders = {
			authorization: `Bearer ${token}`,
			"x-dente-staff-token": token,
			"x-dente-organization-id": ORG_ID,
		};
	});

	after(async () => {
		if (app) await app.close();
		await cleanupFixture();
	});

	test("1. resolveOrthoServicePrice & resolveOrthoMaterialCost enforce double demo lock and preserve 0n as null in prod", async () => {
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevAllowDemoLogin = process.env.DENTE_ALLOW_DEMO_LOGIN;
		const prevDemoShowcase = process.env.DENTE_DEMO_SHOWCASE;
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.DENTE_DEMO_MODE = "1";
		process.env.NODE_ENV = "test";
		try {
			assert.equal(isOrthoDemoPricingAllowed(ORG_ID), false);
			assert.equal(isOrthoDemoPricingAllowed(DEMO_SHOWCASE_ORG_ID), true);

			// Non-demo org with empty catalog -> null/0n even with DENTE_DEMO_MODE=1
			const missing = await resolveOrthoServicePrice({
				organizationId: ORG_ID,
				serviceCode: "A16.07.046",
				defaultServiceName: "Элайнеры",
				fallbackPriceRub: 3000,
			});
			assert.equal(missing.priceKopecks, null);
			assert.equal(missing.amountKopecks, null);
			assert.equal(missing.priceRub, null);
			assert.equal(missing.isPricelistMatch, false);
			assert.equal(missing.requiresManualPricing, true);

			// Percent wildcard MUST be escaped (must not match unrelated inventory row)
			const wildcardMat = await resolveOrthoMaterialCost({
				organizationId: ORG_ID,
				itemNamePattern: "%",
				fallbackCostRub: 1200,
			});
			assert.equal(wildcardMat.unitCostKopecks, 0n);
			assert.equal(wildcardMat.isInventoryMatch, false);

			// Insert unpriced (0n) catalog row for A16.07.046 -> must return null, NOT fallbackPriceRub 3000!
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(serviceCatalogItems).values({
					id: SERVICE_ALIGNER_ID,
					organizationId: ORG_ID,
					code: "A16.07.046",
					order804nCode: "A16.07.046",
					title: "Элайнеры без цены",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					category: "orthodontics",
				});
			});

			const zeroPrice = await resolveOrthoServicePrice({
				organizationId: ORG_ID,
				serviceCode: "A16.07.046",
				defaultServiceName: "Элайнеры",
				fallbackPriceRub: 3000,
			});
			assert.equal(zeroPrice.serviceId, SERVICE_ALIGNER_ID);
			assert.equal(zeroPrice.priceKopecks, null);
			assert.equal(zeroPrice.priceRub, null);
			assert.equal(zeroPrice.isPricelistMatch, false);
			assert.equal(zeroPrice.requiresManualPricing, true);

			// DEMO_SHOWCASE_ORG_ID with all demo flags OFF -> null/0n
			process.env.DENTE_DEMO_MODE = "0";
			process.env.DENTE_ALLOW_DEMO_LOGIN = "0";
			process.env.DENTE_DEMO_SHOWCASE = "false";
			assert.equal(isOrthoDemoPricingAllowed(DEMO_SHOWCASE_ORG_ID), false);
			const demoDisabled = await resolveOrthoServicePrice({
				organizationId: DEMO_SHOWCASE_ORG_ID,
				serviceCode: "ZZZ.DEMO.OFF.001",
				defaultServiceName: "Демо выключено",
				fallbackPriceRub: 3000,
			});
			assert.equal(demoDisabled.priceKopecks, null);
			assert.equal(demoDisabled.requiresManualPricing, true);

			// NODE_ENV=production closes demo lock even if every demo flag is enabled
			process.env.NODE_ENV = "production";
			process.env.DENTE_DEMO_MODE = "1";
			process.env.DENTE_ALLOW_DEMO_LOGIN = "1";
			process.env.DENTE_DEMO_SHOWCASE = "true";
			assert.equal(isOrthoDemoPricingAllowed(DEMO_SHOWCASE_ORG_ID), false);
		} finally {
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE; else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevAllowDemoLogin === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN; else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllowDemoLogin;
			if (prevDemoShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE; else process.env.DENTE_DEMO_SHOWCASE = prevDemoShowcase;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	test("2. Day-1 aligners/issue-set and archwire-change save clinical progress (8e) without fake patient_invoices, then bill when catalog price exists", async () => {
		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.DENTE_DEMO_MODE = "1";
		process.env.NODE_ENV = "test";
		try {
			const alignerRes = await app.inject({
				method: "POST",
				url: `/api/orthodontics/${PATIENT_ID}/aligners/issue-set`,
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					alignerCount: 2,
					wearDaysPerAligner: 14,
					totalAligners: 20,
					visitId: VISIT_ALIGNER_ID,
				},
			});
			assert.equal(alignerRes.statusCode, 200, alignerRes.body);
			const alignerJson = alignerRes.json();
			assert.equal(alignerJson.success, true);
			assert.equal(alignerJson.billing.serviceAdded, false);
			assert.equal(alignerJson.billing.priceRub, null);
			assert.equal(alignerJson.billing.priceKopecks, null);
			assert.equal(alignerJson.billing.requiresManualPricing, true);

			const archwireRes = await app.inject({
				method: "POST",
				url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					material: "NiTi",
					section: "0.014",
					arch: "upper",
					isWireChange: false,
					visitId: VISIT_ARCHWIRE_ID,
				},
			});
			assert.equal(archwireRes.statusCode, 200, archwireRes.body);
			const archwireJson = archwireRes.json();
			assert.equal(archwireJson.success, true);
			assert.equal(archwireJson.billing.serviceAdded, false);
			assert.equal(archwireJson.billing.priceRub, null);
			assert.equal(archwireJson.billing.priceKopecks, null);
			assert.equal(archwireJson.billing.requiresManualPricing, true);

			// Zero fake invoices created on Day 1
			await withFixtureTenant(ORG_ID, async (tx) => {
				const invoices = await tx
					.select()
					.from(patientInvoices)
					.where(eq(patientInvoices.organizationId, ORG_ID));
				assert.equal(invoices.length, 0);

				const [pat] = await tx
					.select({ administrativeProfile: patients.administrativeProfile })
					.from(patients)
					.where(and(eq(patients.id, PATIENT_ID), eq(patients.organizationId, ORG_ID)));
				assert.ok(pat?.administrativeProfile);
				const ortho = (pat.administrativeProfile as Record<string, unknown>).orthodonticProgress as Record<string, unknown>;
				assert.ok(ortho?.upperArchwire);

				// Now price the archwire service in catalog
				await tx.insert(serviceCatalogItems).values({
					id: SERVICE_ARCHWIRE_ID,
					organizationId: ORG_ID,
					code: "A16.07.048.002",
					order804nCode: "A16.07.048.002",
					title: "Активация дуги (ВЧ)",
					priceKopecks: 550000n,
					basePriceKopecks: 550000n,
					category: "orthodontics",
				});
			});

			const pricedArchwireRes = await app.inject({
				method: "POST",
				url: `/api/orthodontics/${PATIENT_ID}/archwire-change`,
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					material: "NiTi",
					section: "0.016",
					arch: "upper",
					isWireChange: false,
					visitId: VISIT_ARCHWIRE_ID,
				},
			});
			assert.equal(pricedArchwireRes.statusCode, 200, pricedArchwireRes.body);
			const pricedJson = pricedArchwireRes.json();
			assert.equal(pricedJson.billing.serviceAdded, true);
			assert.equal(pricedJson.billing.priceKopecks, 550000);
			assert.equal(pricedJson.billing.priceRub, 5500);
		} finally {
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE; else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	test("3. Day-1 non-UUID priceId (serviceCode) + 0n never hits 22P02 and resolves UUIDs once service appears in catalog", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			// A) syncUpsertPlanLedgerItems with non-UUID serviceCode and empty catalog
			await tx.insert(treatmentPlanItemsNew).values([
				{
					id: PLAN_ITEM_DAY1_ID,
					organizationId: ORG_ID,
					planId: PLAN_CODE_ID,
					priceId: "A16.07.020",
					name: "Скейлинг (День 1)",
					quantity: 1,
					price: "0.00",
					discount: "0.00",
					priceKopecks: 0n,
					discountKopecks: 0n,
				},
				{
					id: PLAN_ITEM_UNPRICED_CODE_ID,
					organizationId: ORG_ID,
					planId: PLAN_APPROVED_ID,
					priceId: "A16.07.020",
					name: "Скейлинг по коду 804н",
					quantity: 1,
					price: "0.00",
					discount: "0.00",
					priceKopecks: 0n,
					discountKopecks: 0n,
				},
			]);

			await syncUpsertPlanLedgerItems(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				savedPlanId: PLAN_CODE_ID,
				items: [
					{
						treatmentPlanItemId: PLAN_ITEM_DAY1_ID,
						priceId: "A16.07.020",
						name: "Скейлинг (День 1)",
						quantity: 1,
						price: 0,
						discount: 0,
					},
				],
			});

			const [beforeSvc] = await tx
				.select({ serviceId: treatmentItems.serviceId, priceKopecks: treatmentItems.priceKopecks })
				.from(treatmentItems)
				.where(
					and(
						eq(treatmentItems.organizationId, ORG_ID),
						eq(treatmentItems.treatmentPlanItemId, PLAN_ITEM_DAY1_ID),
					),
				);
			assert.equal(beforeSvc?.serviceId, null);
			assert.equal(beforeSvc?.priceKopecks, 0n);

			// Add lowercase/whitespace code in service_catalog_items + an order804nCode alias row
			await tx.insert(serviceCatalogItems).values([
				{
					id: SERVICE_HYGIENE_ID,
					organizationId: ORG_ID,
					code: " a16.07.020 ",
					order804nCode: "A16.07.020",
					title: "Ультразвуковой скейлинг",
					priceKopecks: 250000n,
					basePriceKopecks: 250000n,
					category: "hygiene",
				},
				{
					id: SERVICE_ORDER_ALIAS_ID,
					organizationId: ORG_ID,
					code: "CLINIC-99",
					order804nCode: "A16.07.051",
					title: "Комплексная чистка",
					priceKopecks: 450000n,
					basePriceKopecks: 450000n,
					category: "hygiene",
				},
			]);

			// Re-sync ledger: must resolve lowercase/spaced code to real UUID
			await syncUpsertPlanLedgerItems(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				savedPlanId: PLAN_CODE_ID,
				items: [
					{
						treatmentPlanItemId: PLAN_ITEM_DAY1_ID,
						priceId: "A16.07.020",
						name: "Скейлинг (День 1)",
						quantity: 1,
						price: 0,
						discount: 0,
					},
				],
			});

			const [afterSvc] = await tx
				.select({ serviceId: treatmentItems.serviceId })
				.from(treatmentItems)
				.where(
					and(
						eq(treatmentItems.organizationId, ORG_ID),
						eq(treatmentItems.treatmentPlanItemId, PLAN_ITEM_DAY1_ID),
					),
				);
			assert.equal(afterSvc?.serviceId, SERVICE_HYGIENE_ID);

			// B) createInvoiceForApprovedPlan resolves non-UUID priceId to priceListItemId UUID cleanly
			const createdInvoice = await createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				planId: PLAN_APPROVED_ID,
				planName: "План на утверждение с кодами",
				totalPriceKopecks: 0n,
			});
			const [invItem] = await tx
				.select({
					priceListItemId: invoiceItems.priceListItemId,
					serviceCode: invoiceItems.serviceCode,
					totalPriceKopecks: invoiceItems.totalPriceKopecks,
				})
				.from(invoiceItems)
				.where(
					and(
						eq(invoiceItems.organizationId, ORG_ID),
						eq(invoiceItems.invoiceId, createdInvoice.id),
					),
				);
			assert.equal(invItem?.priceListItemId, SERVICE_HYGIENE_ID);
			assert.equal(invItem?.serviceCode, "A16.07.020");
			assert.equal(invItem?.totalPriceKopecks, 0n);
		});

		// C) POST /api/invoices/generate-from-plan matches order804nCode even when row.code is CLINIC-99
		const genRes = await app.inject({
			method: "POST",
			url: "/api/invoices/generate-from-plan",
			headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_ID,
				planId: PLAN_CODE_ID,
				documentType: "invoice",
				items: [
					{
						code804n: "a16.07.051",
						nameRu: "Комплексная чистка",
						quantity: 1,
						unitPriceRub: 4500,
						resolutionPolicy: "LOCK_ORIGINAL_PRICE",
					},
				],
			},
		});
		assert.equal(genRes.statusCode, 201, genRes.body);
		const genJson = genRes.json();
		assert.equal(genJson.success, true);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [genInvItem] = await tx
				.select({ priceListItemId: invoiceItems.priceListItemId })
				.from(invoiceItems)
				.where(
					and(
						eq(invoiceItems.organizationId, ORG_ID),
						eq(invoiceItems.invoiceId, genJson.invoiceId),
					),
				);
			assert.equal(genInvItem?.priceListItemId, SERVICE_ORDER_ALIAS_ID);

			const createdId = genJson.createdTreatmentItemIds[0] as string;
			const [genTreatItem] = await tx
				.select({ serviceId: treatmentItems.serviceId })
				.from(treatmentItems)
				.where(and(eq(treatmentItems.organizationId, ORG_ID), eq(treatmentItems.id, createdId)));
			assert.equal(genTreatItem?.serviceId, SERVICE_ORDER_ALIAS_ID);
		});
	});

	test("4. buildPlanItemsForValidation does not collide on code prefix (A16.07.002 vs A16.07.002.010)", () => {
		const built = buildPlanItemsForValidation({
			items: [
				{
					serviceId: "A16.07.002",
					code804n: "A16.07.002",
					nameRu: "Коффердам",
					quantity: 1,
					surfaces: [],
					resolutionPolicy: "LOCK_ORIGINAL_PRICE",
				},
			],
			catalogRows: [],
			freezeToken: null,
			targetPlanDbItems: [
				{
					id: generateUuidV7(),
					organizationId: ORG_ID,
					planId: PLAN_CODE_ID,
					stageId: null,
					toothNumber: null,
					priceId: "A16.07.002.010",
					name: "Пломба композитная",
					quantity: 1,
					price: "4800.00",
					discount: "0.00",
					priceKopecks: 480000n,
					discountKopecks: 0n,
					phase: 1,
					isBundle: false,
					commissionAmount: "0.00",
					commissionKopecks: 0n,
					doctorId: null,
					createdAt: new Date(),
				},
			],
			targetPlan: null,
			isPriceLockedFinal: false,
			isAdminOverrideVerified: false,
		});
		assert.equal(built.length, 1);
		assert.equal(built[0]?.planUnitPriceKopecks, 0, "A16.07.002 must not inherit price of A16.07.002.010");
	});
});
