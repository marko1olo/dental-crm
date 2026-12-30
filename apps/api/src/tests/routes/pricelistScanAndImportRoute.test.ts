/**
 * DENTE Dental CRM — Route Tests for Intelligent Multi-Format Scanner & 804n Matcher
 *
 * Tests:
 * 1. POST /api/pricelist/scan-and-import in preview mode (commit: false) with raw text / CSV
 * 2. POST /api/pricelist/scan-and-import with unstructured text / OCR artifacts
 * 3. POST /api/pricelist/scan-and-import validation of missing/malformed payloads
 * 4. POST /api/pricelist/scan-and-import in commit mode (storage off -> 503)
 * 5. Real PG18 commit, spoofed x-organization-id isolation & FORCE RLS
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinics, organizations, serviceCatalogItems, users } from "../../db/schema.js";
import { registerPricelistRoutes } from "../../routes/pricelist.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "pricelistScanAndImportRoute";
const TEST_SECRET = "pricelist-scan-secret-32-bytes-minimum!".padEnd(48, "s");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const ADMIN_ID = fixtureUuid(NAMESPACE, 3);

const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_ADMIN_ID = fixtureUuid(NAMESPACE, 103);

describe("POST /api/pricelist/scan-and-import Route & Integration Engine", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTAL_STATE_PERSISTENCE: process.env.DENTAL_STATE_PERSISTENCE,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let adminStaffToken = "";
	let otherClinicToken = "";
	let otherAdminStaffToken = "";

	function authHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: adminStaffToken,
		};
	}

	function otherAuthHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: otherAdminStaffToken,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTAL_STATE_PERSISTENCE = "off";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache(ADMIN_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_ID, OTHER_ORG_ID);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Скан Прайса" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Кабинет сканера",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Сканера",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника сканера" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой кабинет сканера",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_ADMIN_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Администратор Сканера",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			secret,
			3600,
		);
		otherClinicToken = signToken(
			{
				organizationId: OTHER_ORG_ID,
				clinicId: OTHER_CLINIC_ID,
				type: "clinic",
			},
			secret,
			3600,
		);
		adminStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: ADMIN_ID,
					fullName: "Администратор Сканера",
					role: "admin",
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		otherAdminStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_ADMIN_ID,
					fullName: "Чужой Администратор Сканера",
					role: "admin",
				},
				ttlSeconds: 3600,
			})
		).staffToken;

		app = createTenantTestApp();
		await registerPricelistRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(ADMIN_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_ID, OTHER_ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	it("1. Preview mode (commit: false) parses CSV and returns 804n matched items with exact prices", async () => {
		const rawCsv = [
			"Код;Наименование;Раздел;Цена",
			"TH-01;Лечение кариеса пломбой световой Filtek;Терапия;4 500,00",
			"SG-01;Удаление зуба мудрости ретинированного;Хирургия;8 500,00",
			"HY-01;Комплексная гигиена полости рта AirFlow;Гигиена;4 000,00",
			"OR-01;Керамический винир E.max;Ортопедия;26 000,00",
			"OR-02;Мостовидный протез металлокерамический;Ортопедия;38 000,00",
		].join("\n");

		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/scan-and-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				rawContent: rawCsv,
				filename: "clinic_pricelist.csv",
				commit: false,
			},
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.success, true);
		assert.ok(body.scanResult);
		assert.equal(body.scanResult.items.length, 5);

		const items = body.scanResult.items;
		assert.equal(items[0].priceRub, 4500);
		assert.equal(items[0].priceKopecks, 450000);
		assert.equal(items[0].category, "therapy");
		assert.equal(items[0].code804n, "A16.07.002");

		assert.equal(items[1].priceRub, 8500);
		assert.equal(items[1].category, "surgery");
		assert.equal(items[1].code804n, "A16.07.024");

		assert.equal(items[2].priceRub, 4000);
		assert.equal(items[2].category, "hygiene");
		assert.equal(items[2].code804n, "A16.07.051");

		assert.equal(items[3].priceRub, 26000);
		assert.equal(items[3].category, "prosthetics");
		assert.equal(items[3].code804n, "A16.07.003");

		assert.equal(items[4].priceRub, 38000);
		assert.equal(items[4].category, "prosthetics");
		assert.equal(items[4].code804n, "A16.07.005");
	});

	it("2. Preview mode parses unstructured OCR text with bullet points, dashes, and Russian ruble formats", async () => {
		const rawText = [
			"| • B01.065.001 Первичный осмотр врача-стоматолога ..... 1 200 ₽ |",
			"• Эндодонтическое лечение пульпита 3-канального зуба 6 500 руб.",
			"* Установка формирователя десны ФДМ: 4 500 р.",
			"| Снятие швов по гарантии бесплатно |",
		].join("\n");

		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/scan-and-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				rawText,
				commit: false,
			},
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.success, true);
		assert.equal(body.scanResult.items.length, 4);

		const items = body.scanResult.items;
		assert.equal(items[0].priceRub, 1200);
		assert.equal(items[0].code804n, "B01.065.001");

		assert.equal(items[1].priceRub, 6500);
		assert.equal(items[1].code804n, "A16.07.008");

		assert.equal(items[2].priceRub, 4500);
		assert.equal(items[2].code804n, "A16.07.054.005");

		assert.equal(items[3].priceRub, 0);
		assert.equal(items[3].validationStatus, "valid");
	});

	it("3. Rejects empty request with actionable Russian validation message", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/scan-and-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {},
		});

		assert.equal(response.statusCode, 400, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.error, "PricelistValidationError");
	});

	it("4. Commit mode (commit: true) reports 503 ServiceCatalogStorageDisabled when storage is off", async () => {
		const rawCsv = [
			"Наименование;Цена",
			"Консультация стоматолога;1000",
		].join("\n");

		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/scan-and-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				rawContent: rawCsv,
				commit: true,
			},
		});

		assert.equal(response.statusCode, 503, response.body);
		assert.equal(JSON.parse(response.body).error, "ServiceCatalogStorageDisabled");
	});

	it("5. Commit mode with approvedItems and link_existing reports 503 when storage is off", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/scan-and-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				commit: true,
				collisionStrategy: "update_existing",
				approvedItems: [
					{
						cleanedTitle: "Удаление ретинированного зуба мудрости",
						code804n: "A16.07.024",
						category: "surgery",
						specialty: "surgeon",
						priceRub: 7500,
						suggestedAction: "link_existing",
						matchedExistingServiceId: "srv-exist-01",
						isApproved: true,
					},
				],
			},
		});

		assert.equal(response.statusCode, 503, response.body);
		assert.equal(JSON.parse(response.body).error, "ServiceCatalogStorageDisabled");
	});

	it("6. FORCE RLS & spoofed x-organization-id isolation for scan-and-import", async () => {
		const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTAL_STATE_PERSISTENCE = "postgres";
		try {
			const unauthRes = await app.inject({
				method: "POST",
				url: "/api/pricelist/scan-and-import",
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					"x-organization-id": ORG_ID,
					organizationid: ORG_ID,
				},
				payload: {
					rawContent: "Наименование;Цена\nКонсультация;1000",
					commit: false,
				},
			});
			assert.equal(unauthRes.statusCode, 401, unauthRes.body);

			const ownCommit = await app.inject({
				method: "POST",
				url: "/api/pricelist/scan-and-import",
				headers: {
					...authHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {
					collisionStrategy: "create_new",
					rawContent: [
						"Код;Наименование;Цена",
						"SCAN-ISO-01;Консультация по имплантации изоляция;1500",
					].join("\n"),
					commit: true,
				},
			});
			assert.equal(ownCommit.statusCode, 200, ownCommit.body);
			assert.equal(JSON.parse(ownCommit.body).createdCount, 1);

			const spoofHeaders = {
				...otherAuthHeaders(),
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			};

			const crossPreview = await app.inject({
				method: "POST",
				url: "/api/pricelist/scan-and-import",
				headers: {
					...spoofHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					rawContent: [
						"Код;Наименование;Цена",
						"SCAN-ISO-01;Консультация по имплантации изоляция;1500",
					].join("\n"),
					commit: false,
				},
			});
			assert.equal(crossPreview.statusCode, 200, crossPreview.body);
			assert.equal(
				JSON.parse(crossPreview.body).scanResult.items[0].matchedExistingServiceId ?? null,
				null,
			);

			const crossCommit = await app.inject({
				method: "POST",
				url: "/api/pricelist/scan-and-import",
				headers: {
					...spoofHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					collisionStrategy: "skip_duplicates",
					rawContent: [
						"Код;Наименование;Цена",
						"SCAN-ISO-01;Консультация по имплантации изоляция;1800",
					].join("\n"),
					commit: true,
				},
			});
			assert.equal(crossCommit.statusCode, 200, crossCommit.body);
			const crossCommitBody = JSON.parse(crossCommit.body);
			assert.equal(crossCommitBody.createdCount, 1);
			assert.equal(crossCommitBody.skippedCount, 0);

			await withTxLocalRlsTesterRole(
				{
					tenantId: OTHER_ORG_ID,
					selectTables: ["service_catalog_items"],
				},
				async (tx) => {
					const leaked = await tx
						.select({ id: serviceCatalogItems.id })
						.from(serviceCatalogItems)
						.where(eq(serviceCatalogItems.organizationId, ORG_ID));
					assert.equal(leaked.length, 0);
				},
			);

			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_ID,
					selectTables: ["service_catalog_items"],
				},
				async (tx) => {
					const own = await tx
						.select({ id: serviceCatalogItems.id })
						.from(serviceCatalogItems)
						.where(eq(serviceCatalogItems.organizationId, ORG_ID));
					assert.equal(own.length, 1);
				},
			);
		} finally {
			if (prevPersistence === undefined) {
				Reflect.deleteProperty(process.env, "DENTAL_STATE_PERSISTENCE");
			} else {
				process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
			}
		}
	});
});
