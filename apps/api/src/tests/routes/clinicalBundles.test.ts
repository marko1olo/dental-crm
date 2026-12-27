import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { registerCatalogsRoutes } from "../../routes/catalogsRoutes.js";
import { clinicalBundlesRoutes } from "../../routes/clinicalBundlesRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE = "clinicalBundles";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const PATIENT_ID = fixtureUuid(FIXTURE, 2);
const DOCTOR_ID = fixtureUuid(FIXTURE, 3);
const PLAN_ID = fixtureUuid(FIXTURE, 4);

describe("Clinical Bundles API (Mandate 8e, 8n & 8ao)", () => {
	let app: FastifyInstance;
	let databaseReady = true;
	let testHeaders: Record<string, string>;

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.NODE_ENV = "development";

		try {
			await purgeFixtureOrganizations([ORG_ID]);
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

		app = createTenantTestApp();
		registerCatalogsRoutes(app);
		await app.register(clinicalBundlesRoutes);
		await app.ready();

		const token = signToken(
			{
				userId: DOCTOR_ID,
				role: "doctor",
				organizationId: ORG_ID,
			},
			authTokenSecret(),
			3600,
		);

		testHeaders = {
			authorization: `Bearer ${token}`,
			"x-tenant-id": ORG_ID,
		};
	});

	after(async () => {
		if (app) await app.close();
		if (databaseReady) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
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

	test("3. POST /api/clinical-bundles/apply without planId calculates items in-memory", async () => {
		assert.ok(databaseReady, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: "/api/clinical-bundles/apply",
			headers: { ...testHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				bundleId: "caries_turnkey",
				toothNumber: 26,
			},
		});

		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.equal(body.success, true);
		assert.equal(body.bundleId, "caries_turnkey");
		assert.equal(body.toothNumber, 26);
		assert.equal(body.totalRub, 7500);
		assert.equal(body.totalKopecks, 750000);
		assert.ok(body.items.length >= 4);

		// Проверяем, что элементы содержат правильный зуб
		for (const it of body.items) {
			assert.equal(it.toothNumber, 26);
			assert.ok(it.serviceCode);
		}
	});

	test("4. POST /api/clinical-bundles/apply with planId inserts items into PostgreSQL 18", async () => {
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

		assert.equal(res.statusCode, 200);
		const body = res.json();
		assert.equal(body.success, true);
		assert.equal(body.bundleId, "hygiene_turnkey");
		assert.equal(body.totalRub, 6500);

		// Проверяем запись в реальную базу данных
		await withFixtureTenant(ORG_ID, async (tx) => {
			const insertedItems = await tx.query.treatmentPlanItemsNew.findMany({
				where: (items, { and, eq }) =>
					and(eq(items.organizationId, ORG_ID), eq(items.planId, PLAN_ID)),
			});
			assert.ok(insertedItems.length >= 3);
			const hasAirflow = insertedItems.some((it) => it.priceId === "A16.07.051");
			assert.ok(hasAirflow);
		});
	});
});
