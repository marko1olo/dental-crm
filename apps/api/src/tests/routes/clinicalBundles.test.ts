import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { registerCatalogsRoutes } from "../../routes/catalogsRoutes.js";
import {
	CANONICAL_CLINICAL_BUNDLES,
	clinicalBundlesRoutes,
	resolveBundleItemPricing,
} from "../../routes/clinicalBundlesRoutes.js";
import { eq } from "drizzle-orm";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "clinicalBundles";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const OTHER_ORG_ID = fixtureUuid(FIXTURE, 101);
const PATIENT_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const OTHER_DOCTOR_ID = fixtureUuid(FIXTURE, 103);
const PLAN_ID = fixtureUuid(FIXTURE, 4);
const TEST_SECRET = "d".repeat(48);

describe("Clinical Bundles API (Mandate 8e, 8n & 8ao)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};
	let app: FastifyInstance;
	let databaseReady = true;
	let testHeaders: Record<string, string>;
	let otherHeaders: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		try {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseReady = false;
			return;
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника ДЕНТЕ Клинические Пакеты",
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				email: "bundle_doctor@example.com",
				passwordHash: "hash_test",
				fullName: "Др. Тестов Пакет Игоревич",
				role: "doctor",
			}).onConflictDoNothing();

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Пакетный Тест",
				phone: "+79998887766",
			}).onConflictDoNothing();

			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "Комплексный план под ключ",
				totalPriceKopecks: 0n,
			}).onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Чужая клиника Пакеты",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_DOCTOR_ID,
					organizationId: OTHER_ORG_ID,
					email: "bundle_other_doctor@example.com",
					passwordHash: "hash_test",
					fullName: "Др. Чужой Пакет",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
		});

		app = createTenantTestApp();
		registerCatalogsRoutes(app);
		await app.register(clinicalBundlesRoutes);
		await app.ready();

		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_ID,
				fullName: "Др. Тестов Пакет Игоревич",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const otherDoctorSession = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_DOCTOR_ID,
				fullName: "Др. Чужой Пакет",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});

		testHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: doctorSession.staffToken,
		};
		otherHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: OTHER_ORG_ID }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: otherDoctorSession.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		if (app) await app.close();
		if (databaseReady) {
			await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		}
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("1. GET /api/catalogs/clinical-bundles returns all canonical turnkey packages", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "GET",
			url: "/api/catalogs/clinical-bundles",
			headers: testHeaders,
		});

		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.equal(body.ok, true);
		assert.ok(Array.isArray(body.bundles));
		assert.ok(body.bundles.length >= 10);

		// Проверяем наличие ключевых пакетов
		const cariesBundle = (body.bundles as Array<{ id: string; category: string; totalPriceRub: number; items: unknown[] }>).find(
			(b) => b.id === "caries_turnkey",
		);
		assert.ok(cariesBundle);
		assert.equal(cariesBundle.category, "therapy");
		assert.ok(cariesBundle.totalPriceRub > 0);
		assert.ok(cariesBundle.items.length >= 3);

		const implantBundle = (body.bundles as Array<{ id: string; category: string; totalPriceRub: number; totalPriceKopecks: number }>).find(
			(b) => b.id === "implant_turnkey",
		);
		assert.ok(implantBundle);
		assert.equal(implantBundle.category, "surgery");
		assert.equal(implantBundle.totalPriceRub, 41500);
		assert.equal(implantBundle.totalPriceKopecks, 4150000);
	});

	test("2. Removed 2FP read aliases GET /api/clinical-bundles and GET /api/clinical-bundles/:id return 404", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const listRes = await app.inject({
			method: "GET",
			url: "/api/clinical-bundles",
			headers: testHeaders,
		});
		assert.equal(listRes.statusCode, 404);

		const itemRes = await app.inject({
			method: "GET",
			url: "/api/clinical-bundles/implant_turnkey",
			headers: testHeaders,
		});
		assert.equal(itemRes.statusCode, 404);
	});

	test("3. POST /api/clinical-bundles/apply without planId on Day-1 empty pricelist returns 0 kopecks and unresolvedServices", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const prevDemo = process.env.DENTE_DEMO_MODE;
		const prevNodeEnv = process.env.NODE_ENV;
		process.env.DENTE_DEMO_MODE = "1";
		process.env.NODE_ENV = "test";
		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/clinical-bundles/apply",
				headers: { ...testHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					bundleId: "caries_turnkey",
					toothNumber: 26,
				},
			});

			assert.equal(res.statusCode, 200, res.body);
			const body = res.json();
			assert.equal(body.success, true);
			assert.equal(body.bundleId, "caries_turnkey");
			assert.equal(body.toothNumber, 26);
			assert.equal(body.totalRub, 0);
			assert.equal(body.totalKopecks, 0);
			assert.equal(body.requiresManualPricing, true);
			assert.ok(Array.isArray(body.unresolvedServices));
			assert.equal(body.unresolvedServices.length, body.items.length);
			assert.ok(typeof body.messageRu === "string" && body.messageRu.includes("без цен"));
			assert.equal(body.items.length, 4);

			for (const it of body.items) {
				assert.equal(it.toothNumber, 26);
				assert.equal(it.priceKopecks, 0);
				assert.equal(it.unitPriceKopecks, 0);
				assert.equal(it.fromCatalog, false);
				assert.equal(it.isDraft, true);
				assert.equal(it.requiresManualPricing, true);
				assert.equal(it.priceId, it.serviceCode);
				assert.ok(it.serviceCode);
			}
			for (const fake of ["750000", "480000", "120000", "7500"]) {
				assert.equal(res.body.includes(fake), false, `Day-1 non-demo org must not leak demo price ${fake} even with DENTE_DEMO_MODE=1`);
			}
		} finally {
			if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE; else process.env.DENTE_DEMO_MODE = prevDemo;
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
		}
	});

	test("4. POST /api/clinical-bundles/apply with planId on Day-1 inserts 0n draft items into PostgreSQL 18 without fake total", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...testHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				planId: PLAN_ID,
				doctorId: DOCTOR_ID,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json();
		assert.equal(body.success, true);
		assert.equal(body.bundleId, "hygiene_turnkey");
		assert.equal(body.totalRub, 0);
		assert.equal(body.totalKopecks, 0);
		assert.equal(body.requiresManualPricing, true);
		assert.equal(body.unresolvedServices.length, body.items.length);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const insertedItems = await tx.query.treatmentPlanItemsNew.findMany({
				where: (items, { and, eq: eqCol }) =>
					and(eqCol(items.organizationId, ORG_ID), eqCol(items.planId, PLAN_ID)),
			});
			assert.equal(insertedItems.length, 4);
			assert.ok(insertedItems.some((it) => it.priceId === "A16.07.051"));
			for (const row of insertedItems) {
				assert.equal(row.priceKopecks, 0n);
				assert.equal(row.price, "0");
			}
			const [planRow] = await tx
				.select({ totalPriceKopecks: treatmentPlans.totalPriceKopecks, totalPrice: treatmentPlans.totalPrice })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_ID));
			assert.equal(planRow?.totalPriceKopecks, 0n);
			assert.equal(planRow?.totalPrice, "0");
		});
	});

	test("5. POST /api/clinical-bundles/apply resolves partial & full PG18 service_catalog_items (code/order804n/title), ignores 0n unpriced rows", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const PARTIAL_PLAN_ID = fixtureUuid(FIXTURE, 10);
		const SVC_CODE_ID = fixtureUuid(FIXTURE, 11);
		const SVC_804N_ID = fixtureUuid(FIXTURE, 12);
		const SVC_TITLE_ID = fixtureUuid(FIXTURE, 13);
		const SVC_ZERO_ID = fixtureUuid(FIXTURE, 14);
		const SVC_INACTIVE_ID = fixtureUuid(FIXTURE, 15);
		const SVC_POLISH_ID = fixtureUuid(FIXTURE, 16);

		const hygieneBundle = CANONICAL_CLINICAL_BUNDLES.find((b) => b.id === "hygiene_turnkey");
		assert.ok(hygieneBundle);
		const [uzItem, airItem, polishItem, fluorItem] = hygieneBundle.items;
		assert.ok(uzItem && airItem && polishItem && fluorItem);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values({
				id: PARTIAL_PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "План со сверкой прайса",
				totalPriceKopecks: 0n,
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_CODE_ID,
					organizationId: ORG_ID,
					code: `  ${uzItem.serviceCode.toLowerCase()} `,
					title: "Ультразвук (свой заголовок)",
					priceKopecks: 310050n,
					basePriceKopecks: 310050n,
					isActive: true,
				},
				{
					id: SVC_804N_ID,
					organizationId: ORG_ID,
					code: "CLINIC.CUSTOM.AIR",
					order804nCode: airItem.code804n ?? airItem.serviceCode,
					title: "Своя чистка",
					priceKopecks: 240025n,
					basePriceKopecks: 240025n,
					isActive: true,
				},
				{
					id: SVC_ZERO_ID,
					organizationId: ORG_ID,
					code: polishItem.serviceCode,
					title: "Полировка без цены",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					isActive: true,
				},
				{
					id: SVC_INACTIVE_ID,
					organizationId: ORG_ID,
					code: fluorItem.serviceCode,
					title: "Архивное фторирование",
					priceKopecks: 999900n,
					basePriceKopecks: 999900n,
					isActive: false,
				},
			]);
		});

		// Partial match: 2 matched (code lowercase+spaces + order804n), 1 zero-price skipped, 1 inactive skipped
		const partialRes = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...testHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				planId: PARTIAL_PLAN_ID,
				doctorId: DOCTOR_ID,
			},
		});
		assert.equal(partialRes.statusCode, 200, partialRes.body);
		const partialBody = partialRes.json();
		assert.equal(partialBody.totalKopecks, 550075);
		assert.equal(partialBody.totalRub, 5500.75);
		assert.equal(partialBody.requiresManualPricing, true);
		assert.equal(partialBody.unresolvedServices.length, 2);
		assert.ok(partialBody.messageRu.includes("Часть позиций пакета добавлена без цен"));

		const byServiceCode = new Map<string, { priceId: string; priceKopecks: number; fromCatalog: boolean; isDraft: boolean; requiresManualPricing: boolean }>(
			partialBody.items.map((it: { serviceCode: string; priceId: string; priceKopecks: number; fromCatalog: boolean; isDraft: boolean; requiresManualPricing: boolean }) => [it.serviceCode, it]),
		);
		assert.deepEqual(
			{
				priceId: byServiceCode.get(uzItem.serviceCode)?.priceId,
				priceKopecks: byServiceCode.get(uzItem.serviceCode)?.priceKopecks,
				fromCatalog: byServiceCode.get(uzItem.serviceCode)?.fromCatalog,
				requiresManualPricing: byServiceCode.get(uzItem.serviceCode)?.requiresManualPricing,
			},
			{ priceId: SVC_CODE_ID, priceKopecks: 310050, fromCatalog: true, requiresManualPricing: false },
		);
		assert.deepEqual(
			{
				priceId: byServiceCode.get(airItem.serviceCode)?.priceId,
				priceKopecks: byServiceCode.get(airItem.serviceCode)?.priceKopecks,
				fromCatalog: byServiceCode.get(airItem.serviceCode)?.fromCatalog,
			},
			{ priceId: SVC_804N_ID, priceKopecks: 240025, fromCatalog: true },
		);
		assert.equal(byServiceCode.get(polishItem.serviceCode)?.priceKopecks, 0);
		assert.equal(byServiceCode.get(polishItem.serviceCode)?.requiresManualPricing, true);
		assert.equal(byServiceCode.get(fluorItem.serviceCode)?.priceKopecks, 0);
		assert.equal(byServiceCode.get(fluorItem.serviceCode)?.requiresManualPricing, true);

		// Verify DB total matches exact BigInt sum of matched catalog rows
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [planRow] = await tx
				.select({ totalPriceKopecks: treatmentPlans.totalPriceKopecks })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PARTIAL_PLAN_ID));
			assert.equal(planRow?.totalPriceKopecks, 550075n);

			const persisted = await tx
				.select({ priceId: treatmentPlanItemsNew.priceId, priceKopecks: treatmentPlanItemsNew.priceKopecks })
				.from(treatmentPlanItemsNew)
				.where(eq(treatmentPlanItemsNew.planId, PARTIAL_PLAN_ID));
			assert.ok(persisted.some((r) => r.priceId === SVC_CODE_ID && r.priceKopecks === 310050n));
			assert.ok(persisted.some((r) => r.priceId === SVC_804N_ID && r.priceKopecks === 240025n));
			assert.ok(persisted.some((r) => r.priceId === polishItem.serviceCode && r.priceKopecks === 0n));
			assert.ok(persisted.some((r) => r.priceId === fluorItem.serviceCode && r.priceKopecks === 0n));

			// Complete catalog via unique priced polish row + exact title match with 'е'/'ё'
			await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.id, SVC_ZERO_ID));
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_POLISH_ID,
					organizationId: ORG_ID,
					code: polishItem.serviceCode,
					title: "Полировка",
					priceKopecks: 90000n,
					basePriceKopecks: 90000n,
					isActive: true,
				},
				{
					id: SVC_TITLE_ID,
					organizationId: ORG_ID,
					code: "CLINIC.FLUOR.BYTITLE",
					title: fluorItem.name.replace(/ё/g, "е"),
					priceKopecks: 110000n,
					basePriceKopecks: 110000n,
					isActive: true,
				},
			]);
		});

		const fullRes = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...testHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				planId: PARTIAL_PLAN_ID,
			},
		});
		assert.equal(fullRes.statusCode, 200, fullRes.body);
		const fullBody = fullRes.json();
		assert.equal(fullBody.totalKopecks, 750075);
		assert.equal(fullBody.requiresManualPricing, false);
		assert.equal(fullBody.unresolvedServices.length, 0);
		assert.equal(fullBody.messageRu, undefined);
		for (const it of fullBody.items) {
			assert.equal(it.fromCatalog, true);
			assert.equal(it.isDraft, false);
			assert.equal(it.requiresManualPricing, false);
		}

		// Plan now has partial (550075n) + full (750075n) = 1300150n
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [planRow] = await tx
				.select({ totalPriceKopecks: treatmentPlans.totalPriceKopecks })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PARTIAL_PLAN_ID));
			assert.equal(planRow?.totalPriceKopecks, 1300150n);
		});

		// Pure unit contract for demo showcase fallback (without polluting live DEMO_SHOWCASE_ORG_ID)
		const emptyLookup = { byCode: new Map(), byOrder804n: new Map(), byTitle: new Map() };
		const prodPricing = resolveBundleItemPricing(uzItem, emptyLookup, false);
		assert.deepEqual(prodPricing, {
			priceId: uzItem.serviceCode,
			priceKopecks: 0n,
			fromCatalog: false,
			isDraft: true,
			requiresManualPricing: true,
		});
		const demoPricing = resolveBundleItemPricing(uzItem, emptyLookup, true);
		assert.equal(demoPricing.priceKopecks, BigInt(uzItem.defaultPriceKopecks));
		assert.equal(demoPricing.fromCatalog, false);
		assert.equal(demoPricing.isDraft, false);
		assert.equal(demoPricing.requiresManualPricing, false);

		// A 0n unpriced row sharing the same order804nCode must NOT shadow a later priced active row
		const SVC_SHADOW_ZERO_ID = fixtureUuid(FIXTURE, 17);
		const SVC_SHADOW_PRICED_ID = fixtureUuid(FIXTURE, 18);
		const SHARED_ORDER_CODE = uzItem.code804n ?? uzItem.serviceCode;
		const SHADOW_PLAN_ID = fixtureUuid(FIXTURE, 19);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.id, SVC_CODE_ID));
			await tx.insert(treatmentPlans).values({
				id: SHADOW_PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				name: "План без затенения нулевой ценой",
				totalPriceKopecks: 0n,
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_SHADOW_ZERO_ID,
					organizationId: ORG_ID,
					code: "A.ZERO.SHADOW",
					order804nCode: SHARED_ORDER_CODE,
					title: "Черновик без цены",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
					isActive: true,
				},
				{
					id: SVC_SHADOW_PRICED_ID,
					organizationId: ORG_ID,
					code: "Z.PRICED.REAL",
					order804nCode: SHARED_ORDER_CODE,
					title: "Реальная цена",
					priceKopecks: 270000n,
					basePriceKopecks: 270000n,
					isActive: true,
				},
			]);
		});
		const shadowRes = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...testHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				planId: SHADOW_PLAN_ID,
				selectedItemIds: [uzItem.id],
			},
		});
		assert.equal(shadowRes.statusCode, 200, shadowRes.body);
		const shadowBody = shadowRes.json();
		assert.equal(shadowBody.totalKopecks, 270000, "0n row must not shadow priced active row sharing order804nCode");
		assert.equal(shadowBody.items[0]?.priceId, SVC_SHADOW_PRICED_ID);
		assert.equal(shadowBody.items[0]?.fromCatalog, true);
		assert.equal(shadowBody.requiresManualPricing, false);
	});

	test("6. FORCE RLS & spoofed x-organization-id isolate clinical bundles and plans across tenants", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const unauthCatalog = await app.inject({
			method: "GET",
			url: "/api/catalogs/clinical-bundles",
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			},
		});
		assert.equal(unauthCatalog.statusCode, 401, unauthCatalog.body);

		const unauthApply = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: {
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				bundleId: "hygiene_turnkey",
				planId: PLAN_ID,
				doctorId: DOCTOR_ID,
			},
		});
		assert.equal(unauthApply.statusCode, 401, unauthApply.body);

		const spoofHeaders = {
			...otherHeaders,
			"x-organization-id": ORG_ID,
			organizationid: ORG_ID,
		};

		const applySpoof = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...spoofHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "hygiene_turnkey",
				planId: PLAN_ID,
				doctorId: DOCTOR_ID,
			},
		});
		assert.equal(applySpoof.statusCode, 404, applySpoof.body);
		assert.equal(applySpoof.json().error, "TreatmentPlanNotFound");

		await withTxLocalRlsTesterRole(
			{
				tenantId: OTHER_ORG_ID,
				selectTables: [
					"treatment_plans",
					"treatment_plan_items_new",
					"service_catalog_items",
				],
			},
			async (tx) => {
				assert.equal(
					(
						await tx
							.select({ id: treatmentPlans.id })
							.from(treatmentPlans)
							.where(eq(treatmentPlans.id, PLAN_ID))
					).length,
					0,
				);
				assert.equal(
					(
						await tx
							.select({ id: treatmentPlanItemsNew.id })
							.from(treatmentPlanItemsNew)
							.where(eq(treatmentPlanItemsNew.planId, PLAN_ID))
					).length,
					0,
				);
				assert.equal(
					(
						await tx
							.select({ id: serviceCatalogItems.id })
							.from(serviceCatalogItems)
							.where(eq(serviceCatalogItems.organizationId, ORG_ID))
					).length,
					0,
				);
			},
		);
	});
});
