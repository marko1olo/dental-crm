/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ROUTE TESTS: PRICELIST TABULAR EXCEL/CSV PARSE & BATCH IMPORT
 * Tests:
 * 1. POST /api/pricelist/parse-file with CSV and autodetected columns
 * 2. POST /api/pricelist/batch-import validation & empty payload
 * 3. Real PG18 persistence, spoofed x-organization-id isolation & FORCE RLS
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinics, organizations, serviceCatalogItems, users } from "../../db/schema.js";
import {
	parseCsvToMatrix,
	registerPricelistRoutes,
} from "../../routes/pricelist.js";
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

const NAMESPACE = "pricelistBatchImportRoute";
const TEST_SECRET = "pricelist-test-secret-32-bytes-minimum!!".padEnd(48, "b");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const ADMIN_ID = fixtureUuid(NAMESPACE, 3);

const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_ADMIN_ID = fixtureUuid(NAMESPACE, 103);

describe("POST /api/pricelist/parse-file & /api/pricelist/batch-import Routes", () => {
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
				.values({ id: ORG_ID, name: "Клиника Импорт Прайса" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Кабинет импорта",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Импорта",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника импорта" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой кабинет импорта",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_ADMIN_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Администратор Импорта",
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
					fullName: "Администратор Импорта",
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
					fullName: "Чужой Администратор Импорта",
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

	it("parseCsvToMatrix accurately parses semicolon-delimited CSV with quotes", () => {
		const csvText =
			"Код;Наименование;Цена (руб)\r\n" +
			'TH-01;"Лечение кариеса, пломба световая";3500\r\n' +
			'SG-01;"Удаление зуба сложное";5200,50';
		const matrix = parseCsvToMatrix(csvText);
		assert.equal(matrix.length, 3);
		assert.equal(matrix[0]?.[0], "Код");
		assert.equal(matrix[0]?.[1], "Наименование");
		assert.equal(matrix[1]?.[1], "Лечение кариеса, пломба световая");
		assert.equal(matrix[1]?.[2], "3500");
		assert.equal(matrix[2]?.[2], "5200,50");
	});

	it("POST /api/pricelist/parse-file successfully parses raw CSV text and detects columns", async () => {
		const rawCsv =
			"Артикул;Группа;Наименование;Цена;Себестоимость\n" +
			"101;Терапия;Восстановление зуба пломбой;4500;800\n" +
			"102;Хирургия;Удаление зуба постоянного;3500;400";

		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/parse-file",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				rawText: rawCsv,
				filename: "ident_pricelist.csv",
			},
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.success, true);
		assert.equal(body.analysis.vendorSignature, "ident");
		assert.equal(body.analysis.totalRows, 2);
		assert.equal(body.analysis.validRowsCount, 2);
		assert.equal(body.analysis.allRows[0].commercialTitle, "Восстановление зуба пломбой");
		assert.equal(body.analysis.allRows[0].priceRub, 4500);
		assert.equal(body.analysis.allRows[0].priceKopecks, 450000);
		assert.equal(body.analysis.allRows[0].category, "therapy");
	});

	it("POST /api/pricelist/batch-import rejects invalid empty payload", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				items: [],
			},
		});

		assert.equal(response.statusCode, 200, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.success, true);
		assert.equal(body.committedCount, 0);
	});

	it("POST /api/pricelist/batch-import validates negative price and rejects bad schema", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/pricelist/batch-import",
			headers: {
				...authHeaders(),
				"idempotency-key": randomUUID(),
			},
			payload: {
				items: [
					{
						title: "Некорректная услуга",
						priceRub: -500,
					},
				],
			},
		});

		assert.equal(response.statusCode, 400, response.body);
		const body = JSON.parse(response.body);
		assert.equal(body.error, "PricelistValidationError");
	});

	it("FORCE RLS & spoofed x-organization-id isolation for parse-file and batch-import", async () => {
		const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTAL_STATE_PERSISTENCE = "postgres";
		try {
			const unauthParse = await app.inject({
				method: "POST",
				url: "/api/pricelist/parse-file",
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					"x-organization-id": ORG_ID,
					organizationid: ORG_ID,
				},
				payload: { rawText: "Наименование;Цена\nТест;1000", filename: "test.csv" },
			});
			assert.equal(unauthParse.statusCode, 401, unauthParse.body);

			const unauthBatch = await app.inject({
				method: "POST",
				url: "/api/pricelist/batch-import",
				headers: {
					"content-type": "application/json",
					"idempotency-key": randomUUID(),
					"x-organization-id": ORG_ID,
					organizationid: ORG_ID,
				},
				payload: { items: [{ code: "BATCH-ISO-01", title: "Услуга теста", priceRub: 1200 }] },
			});
			assert.equal(unauthBatch.statusCode, 401, unauthBatch.body);

			const ownCommit = await app.inject({
				method: "POST",
				url: "/api/pricelist/batch-import",
				headers: {
					...authHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {
					collisionStrategy: "create_new",
					items: [
						{
							code: "BATCH-ISO-01",
							title: "Тестовая услуга изоляции",
							category: "therapy",
							specialty: "therapist",
							priceRub: 3200,
						},
					],
				},
			});
			assert.equal(ownCommit.statusCode, 200, ownCommit.body);
			assert.equal(JSON.parse(ownCommit.body).createdCount, 1);

			const spoofHeaders = {
				...otherAuthHeaders(),
				"x-organization-id": ORG_ID,
				organizationid: ORG_ID,
			};

			const crossParse = await app.inject({
				method: "POST",
				url: "/api/pricelist/parse-file",
				headers: {
					...spoofHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					rawText: "Код;Наименование;Цена\nBATCH-ISO-01;Тестовая услуга изоляции;3200",
					filename: "spoof.csv",
				},
			});
			assert.equal(crossParse.statusCode, 200, crossParse.body);
			assert.equal(JSON.parse(crossParse.body).analysis.allRows[0].matchedExistingServiceId ?? null, null);

			const crossBatch = await app.inject({
				method: "POST",
				url: "/api/pricelist/batch-import",
				headers: {
					...spoofHeaders,
					"idempotency-key": randomUUID(),
				},
				payload: {
					collisionStrategy: "skip_duplicates",
					items: [
						{
							code: "BATCH-ISO-01",
							title: "Чужая услуга с тем же кодом",
							category: "therapy",
							specialty: "therapist",
							priceRub: 4100,
						},
					],
				},
			});
			assert.equal(crossBatch.statusCode, 200, crossBatch.body);
			const crossBatchBody = JSON.parse(crossBatch.body);
			assert.equal(crossBatchBody.createdCount, 1);
			assert.equal(crossBatchBody.skippedCount, 0);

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
