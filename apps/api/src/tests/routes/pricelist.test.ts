/**
 * ═══════════════════════════════════════════════════════════════════════════
 * UNIT & ROUTE TESTS: PRICELIST ROUTES, 804N NOMENCLATURE & ACID TRANSACTIONS
 * Verifies category validation, statutory 804n codes, zero-mocks compliance,
 * seed endpoint aliases, bulk-adjust PG18 math, and FORCE RLS tenant isolation.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	computeBulkAdjustedKopecks,
	computeRepricedAmount,
} from "../../db/pricelistQuery.js";
import { clinics, organizations, serviceCatalogItems, users } from "../../db/schema.js";
import { registerExportRoutes } from "../../routes/export.js";
import {
	handleSeedBaseline804n,
	isValidServiceCategory,
	normalizeCategory,
	normalizeSpecialty,
	registerPricelistRoutes,
	SERVICE_CATEGORIES_METADATA,
	STATUTORY_CATEGORY_CODES,
	STATUTORY_CATEGORY_DURATIONS,
	VALID_SERVICE_CATEGORIES,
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
import {
	crossReferenceWithExistingCatalog,
	matchOrder804nNomenclature,
} from "../../services/ai/priceListIngestionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "pricelistRouteTest";
const TEST_SECRET = "pricelist-unit-secret-32-bytes-minimum!!".padEnd(48, "p");

const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);
const ADMIN_USER_ID = fixtureUuid(NAMESPACE, 3);
const SERVICE_1_ID = fixtureUuid(NAMESPACE, 10);

const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 101);
const OTHER_CLINIC_ID = fixtureUuid(NAMESPACE, 102);
const OTHER_ADMIN_USER_ID = fixtureUuid(NAMESPACE, 103);

describe("Pricelist Routes, 804n Nomenclature & Category Validation", () => {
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

	function adminHeaders() {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: adminStaffToken,
		};
	}

	function otherAdminHeaders() {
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
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_USER_ID, OTHER_ORG_ID);

		await purgeFixtureOrganizations([ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника Прайс Тест" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Кабинет прайса",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_USER_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Прайса",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: OTHER_ORG_ID, name: "Чужая клиника прайса" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: OTHER_CLINIC_ID,
					organizationId: OTHER_ORG_ID,
					name: "Чужой кабинет прайса",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OTHER_ADMIN_USER_ID,
					organizationId: OTHER_ORG_ID,
					fullName: "Чужой Администратор Прайса",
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
					id: ADMIN_USER_ID,
					fullName: "Администратор Прайса",
					role: "admin",
				},
				ttlSeconds: 3600,
			})
		).staffToken;
		otherAdminStaffToken = (
			await issueStaffSession({
				organizationId: OTHER_ORG_ID,
				user: {
					id: OTHER_ADMIN_USER_ID,
					fullName: "Чужой Администратор Прайса",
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
		invalidateStaffSessionCache(ADMIN_USER_ID, ORG_ID);
		invalidateStaffSessionCache(OTHER_ADMIN_USER_ID, OTHER_ORG_ID);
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

	// ─── 1. Category Validation & Normalization ───────────────────────────────

	describe("1. Category Validation & Clinical Normalization", () => {
		it("validates all standard English service categories", () => {
			for (const cat of VALID_SERVICE_CATEGORIES) {
				assert.strictEqual(isValidServiceCategory(cat), true);
			}
		});

		it("validates Russian clinical category aliases", () => {
			assert.strictEqual(isValidServiceCategory("терапия"), true);
			assert.strictEqual(isValidServiceCategory("ортопедия"), true);
			assert.strictEqual(isValidServiceCategory("хирургия"), true);
			assert.strictEqual(isValidServiceCategory("ортодонтия"), true);
			assert.strictEqual(isValidServiceCategory("гигиена"), true);
			assert.strictEqual(isValidServiceCategory("пародонтология"), true);
			assert.strictEqual(isValidServiceCategory("диагностика"), true);
			assert.strictEqual(isValidServiceCategory("консультация"), true);
			assert.strictEqual(isValidServiceCategory("документы"), true);
		});

		it("rejects unknown or invalid categories", () => {
			assert.strictEqual(isValidServiceCategory("космонавтика"), false);
			assert.strictEqual(isValidServiceCategory(""), false);
			assert.strictEqual(isValidServiceCategory("invalid_category_xyz"), false);
		});

		it("normalizes Russian clinical phrases to statutory categories", () => {
			assert.strictEqual(normalizeCategory("Лечение глубокого кариеса"), "therapy");
			assert.strictEqual(normalizeCategory("Пульпит 3-канального зуба"), "therapy");
			assert.strictEqual(normalizeCategory("Эндодонтическая обработка"), "therapy");
			assert.strictEqual(normalizeCategory("Сложное удаление зуба мудрости"), "surgery");
			assert.strictEqual(normalizeCategory("Дентальная имплантация Osstem"), "surgery");
			assert.strictEqual(normalizeCategory("Коронка из диоксида циркония"), "prosthetics");
			assert.strictEqual(normalizeCategory("Керамический винир E-max"), "prosthetics");
			assert.strictEqual(normalizeCategory("Установка брекет-системы Damon"), "orthodontics");
			assert.strictEqual(normalizeCategory("Элайнеры Star Smile"), "orthodontics");
			assert.strictEqual(normalizeCategory("Профессиональная гигиена Air-Flow"), "hygiene");
			assert.strictEqual(normalizeCategory("Прицельный рентгеновский снимок RVG"), "imaging");
			assert.strictEqual(normalizeCategory("Первичная консультация врача"), "consultation");
			assert.strictEqual(normalizeCategory("Справка для налогового вычета 043/у"), "documents");
			assert.strictEqual(normalizeCategory("Неизвестная услуга"), "other");
		});

		it("normalizes staff specialties accurately", () => {
			assert.strictEqual(normalizeSpecialty("терапевт"), "therapist");
			assert.strictEqual(normalizeSpecialty("ортопед"), "orthopedist");
			assert.strictEqual(normalizeSpecialty("хирург"), "surgeon");
			assert.strictEqual(normalizeSpecialty("ортодонт"), "orthodontist");
			assert.strictEqual(normalizeSpecialty("гигиенист"), "hygienist");
			assert.strictEqual(normalizeSpecialty("детский"), "pediatric");
			assert.strictEqual(normalizeSpecialty("unknown"), "universal");
		});
	});

	// ─── 2. Statutory 804n Nomenclature (Zero Mocks Mandate) ───────────────────

	describe("2. Statutory 804n Nomenclature (Zero Mocks Mandate)", () => {
		it("all statutory category codes match genuine 804n format without A16.07.000 mocks or swapped categories", () => {
			for (const [category, code] of Object.entries(STATUTORY_CATEGORY_CODES)) {
				assert.notStrictEqual(code, "A16.07.000", `Mock code found in ${category}`);
				assert.match(
					code,
					/^[AB]\d{2}\.\d{2,3}\.\d{3}$/,
					`Invalid statutory nomenclature format for ${category}: ${code}`,
				);
			}
			assert.strictEqual(STATUTORY_CATEGORY_CODES.periodontology, "A16.07.039");
			assert.notStrictEqual(STATUTORY_CATEGORY_CODES.periodontology, "A16.07.018");
			assert.strictEqual(STATUTORY_CATEGORY_CODES.imaging, "A06.07.003");
			assert.notStrictEqual(STATUTORY_CATEGORY_CODES.imaging, "A06.07.007");
		});

		it("all statutory category durations are clinically realistic (> 0 min)", () => {
			for (const [category, duration] of Object.entries(STATUTORY_CATEGORY_DURATIONS)) {
				assert.ok(
					duration >= 15 && duration <= 90,
					`Unrealistic duration for ${category}: ${duration} min`,
				);
			}
		});

		it("metadata registry covers all core clinical specialties", () => {
			assert.strictEqual(SERVICE_CATEGORIES_METADATA.length >= 9, true);
			const ids = SERVICE_CATEGORIES_METADATA.map((m) => m.id);
			assert.ok(ids.includes("therapy"));
			assert.ok(ids.includes("prosthetics"));
			assert.ok(ids.includes("surgery"));
			assert.ok(ids.includes("orthodontics"));
			assert.ok(ids.includes("hygiene"));
			assert.ok(ids.includes("imaging"));
			assert.ok(ids.includes("consultation"));
		});
	});

	// ─── 3. Fastify Routes & Canonical Seed Endpoints ─────────────────────────

	describe("3. Fastify Route Endpoints & Canonical Seed Aliases", () => {
		it("GET /api/pricelist/categories returns 200 with structured metadata", async () => {
			const response = await app.inject({
				method: "GET",
				url: "/api/pricelist/categories",
				headers: adminHeaders(),
			});

			assert.strictEqual(response.statusCode, 200, response.body);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.success, true);
			assert.ok(Array.isArray(body.categories));
			assert.strictEqual(body.categories.length, SERVICE_CATEGORIES_METADATA.length);
		});

		it("seed endpoint aliases all invoke the canonical handler and validate input", async () => {
			const directApp = createTenantTestApp();
			try {
				directApp.post("/api/pricelist/direct-seed-test", handleSeedBaseline804n);
				await directApp.ready();

				const res = await directApp.inject({
					method: "POST",
					url: "/api/pricelist/direct-seed-test",
					headers: {
						...adminHeaders(),
						"idempotency-key": randomUUID(),
					},
					payload: { replace: "invalid-flag" },
				});
				assert.strictEqual(res.statusCode, 400, res.body);
				const body = JSON.parse(res.body) as { error: string };
				assert.strictEqual(body.error, "PricelistValidationError");
			} finally {
				await directApp.close();
			}
		});

		it("POST /api/pricelist/seed-baseline-804n handles invalid request body gracefully with 400", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/pricelist/seed-baseline-804n",
				headers: {
					...adminHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {
					replace: "not-a-boolean",
				},
			});

			assert.strictEqual(response.statusCode, 400, response.body);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.error, "PricelistValidationError");
		});

		it("POST /api/pricelist/seed-baseline removed alias returns 404", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/pricelist/seed-baseline",
				headers: {
					...adminHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {},
			});

			assert.strictEqual(response.statusCode, 404);
		});

		it("POST /api/pricelist/seed alias behaves identically on validation error", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/pricelist/seed",
				headers: {
					...adminHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {
					replace: "not-a-boolean",
				},
			});

			assert.strictEqual(response.statusCode, 400, response.body);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.error, "PricelistValidationError");
		});
	});

	// ─── 4. Pricelist Export (RFC 4180 CSV with UTF-8 BOM and JSON) ───────────

	describe("4. Pricelist Export (RFC 4180 CSV with UTF-8 BOM and JSON)", () => {
		it("GET /api/pricelist/export returns CSV with UTF-8 BOM and semicolon delimiters", async () => {
			const response = await app.inject({
				method: "GET",
				url: "/api/pricelist/export?format=csv",
				headers: adminHeaders(),
			});

			assert.strictEqual(response.statusCode, 200, response.body);
			assert.ok(response.headers["content-type"]?.includes("text/csv"));
			assert.ok(response.headers["content-disposition"]?.includes("dente_pricelist_"));
			const body = response.body;
			assert.ok(
				body.startsWith("\uFEFF"),
				"CSV output must start with UTF-8 BOM for Russian Excel compatibility",
			);
			assert.ok(
				body.includes(
					"Код услуги;Коммерческое наименование;Раздел;Специальность;Цена (руб);Длительность (мин);НДС;Налоговый вычет;Статус",
				),
			);
		});

		it("GET /api/pricelist/export returns JSON structure when requested", async () => {
			const response = await app.inject({
				method: "GET",
				url: "/api/pricelist/export?format=json",
				headers: adminHeaders(),
			});

			assert.strictEqual(response.statusCode, 200, response.body);
			const data = JSON.parse(response.body);
			assert.strictEqual(data.success, true);
			assert.strictEqual(data.organizationId, ORG_ID);
			assert.ok(Array.isArray(data.items));
		});

		it("GET /api/export/pricelist removed duplicate alias returns 404 (canonical is /api/pricelist/export)", async () => {
			const exportApp = createTenantTestApp();
			try {
				await registerExportRoutes(exportApp);
				await exportApp.ready();

				const response = await exportApp.inject({
					method: "GET",
					url: "/api/export/pricelist",
					headers: adminHeaders(),
				});

				assert.strictEqual(response.statusCode, 404);
			} finally {
				await exportApp.close();
			}
		});
	});

	// ─── 5. Batch Repricing Engine (ACID Transaction, Money Precision & Rounding) ──

	describe("5. Batch Repricing Engine (ACID Transaction, Money Precision & Rounding)", () => {
		it("calculates percentage repricing with exact kopeck precision (none rounding)", () => {
			const repriced = computeRepricedAmount(1500.5, 10, undefined, "none");
			assert.strictEqual(repriced, 1650.55);
		});

		it("calculates repricing with fixed delta and round_10", () => {
			const repriced = computeRepricedAmount(1543, undefined, 100, "round_10");
			assert.strictEqual(repriced, 1640);
		});

		it("calculates repricing with round_50 mode", () => {
			const repriced = computeRepricedAmount(2520, 10, undefined, "round_50");
			assert.strictEqual(repriced, 2750);
		});

		it("calculates repricing with round_100 mode", () => {
			const repriced = computeRepricedAmount(3560, 5, undefined, "round_100");
			assert.strictEqual(repriced, 3700);
		});

		it("POST /api/pricelist/bulk-adjust validates payload and removed batch-reprice returns 404", async () => {
			const invalidResponse = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: {
					...adminHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {
					percentChange: 99999,
				},
			});

			assert.strictEqual(invalidResponse.statusCode, 400, invalidResponse.body);
			const errBody = JSON.parse(invalidResponse.body);
			assert.strictEqual(errBody.error, "PricelistValidationError");

			const removedResponse = await app.inject({
				method: "POST",
				url: "/api/pricelist/batch-reprice",
				headers: {
					...adminHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: { percentChange: 5 },
			});
			assert.strictEqual(removedResponse.statusCode, 404);
		});

		it("computeBulkAdjustedKopecks performs exact integer basis-point math and kopeck rounding", () => {
			assert.strictEqual(
				computeBulkAdjustedKopecks(252000, { percentChange: 10, roundMode: "round_50" }),
				275000,
			);
			assert.strictEqual(
				computeBulkAdjustedKopecks(356000, { percentChange: 5, roundMode: "round_100" }),
				370000,
			);
			assert.strictEqual(
				computeBulkAdjustedKopecks(154300, { fixedKopecksChange: 15000, roundMode: "round_10" }),
				169000,
			);
			assert.strictEqual(
				computeBulkAdjustedKopecks(10000, { percentChange: -90, fixedKopecksChange: -50000, roundMode: "none" }),
				0,
			);
		});

		it("POST /api/pricelist/bulk-adjust rejects missing Idempotency-Key and rejects unknown strict fields", async () => {
			const missingIdempotency = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: adminHeaders(),
				payload: {
					percentChange: 10,
					roundMode: "round_50",
					dryRun: true,
				},
			});
			assert.strictEqual(missingIdempotency.statusCode, 400, missingIdempotency.body);

			const extraFieldResp = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: {
					...adminHeaders(),
					"idempotency-key": randomUUID(),
				},
				payload: {
					percentChange: 10,
					roundMode: "round_50",
					unexpectedExtraField: "forbid",
				},
			});
			assert.strictEqual(extraFieldResp.statusCode, 400, extraFieldResp.body);
		});

		it("POST /api/pricelist/bulk-adjust updates real PG18 catalog and enforces FORCE RLS isolation", async () => {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.delete(serviceCatalogItems)
					.where(eq(serviceCatalogItems.organizationId, ORG_ID));
				await tx.insert(serviceCatalogItems).values({
					id: SERVICE_1_ID,
					organizationId: ORG_ID,
					code: "A16.07.002",
					title: "Тестовая пломба F11B",
					category: "therapy",
					specialty: "therapist",
					basePriceKopecks: 252000n,
					priceKopecks: 252000n,
					durationMinutes: 45,
					taxDeductible: true,
					isActive: true,
				});
			});

			const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
			process.env.DENTAL_STATE_PERSISTENCE = "postgres";
			try {
				const unauthChecks = [
					{ method: "GET" as const, url: "/api/pricelist/categories" },
					{ method: "GET" as const, url: "/api/pricelist/export?format=json" },
					{
						method: "POST" as const,
						url: "/api/pricelist/bulk-adjust",
						payload: { percentChange: 10, roundMode: "round_50", dryRun: true },
					},
					{
						method: "POST" as const,
						url: "/api/pricelist/seed-baseline-804n",
						payload: { replace: false },
					},
				];
				for (const probe of unauthChecks) {
					const unauthRes = await app.inject({
						method: probe.method,
						url: probe.url,
						headers: {
							"x-organization-id": ORG_ID,
							organizationid: ORG_ID,
							...(probe.payload
								? {
										"content-type": "application/json",
										"idempotency-key": randomUUID(),
									}
								: {}),
						},
						...(probe.payload ? { payload: probe.payload } : {}),
					});
					assert.equal(unauthRes.statusCode, 401, `${probe.method} ${probe.url} -> ${unauthRes.body}`);
				}

				const spoofHeaders = {
					...otherAdminHeaders(),
					"x-organization-id": ORG_ID,
					organizationid: ORG_ID,
				};

				const crossListRes = await app.inject({
					method: "GET",
					url: "/api/pricelist",
					headers: spoofHeaders,
				});
				assert.strictEqual(crossListRes.statusCode, 200, crossListRes.body);
				assert.deepEqual(JSON.parse(crossListRes.body).items, []);

				const crossExportRes = await app.inject({
					method: "GET",
					url: "/api/pricelist/export?format=json",
					headers: spoofHeaders,
				});
				assert.strictEqual(crossExportRes.statusCode, 200, crossExportRes.body);
				const crossExportBody = JSON.parse(crossExportRes.body);
				assert.strictEqual(crossExportBody.organizationId, OTHER_ORG_ID);
				assert.deepEqual(crossExportBody.items, []);

				const crossAdjustRes = await app.inject({
					method: "POST",
					url: "/api/pricelist/bulk-adjust",
					headers: {
						...spoofHeaders,
						"idempotency-key": randomUUID(),
					},
					payload: {
						serviceIds: [SERVICE_1_ID],
						percentChange: 50,
						roundMode: "none",
						dryRun: false,
					},
				});
				assert.strictEqual(crossAdjustRes.statusCode, 200, crossAdjustRes.body);
				assert.strictEqual(JSON.parse(crossAdjustRes.body).updatedCount, 0);

				const dryRes = await app.inject({
					method: "POST",
					url: "/api/pricelist/bulk-adjust",
					headers: {
						...adminHeaders(),
						"idempotency-key": randomUUID(),
					},
					payload: {
						percentChange: 10,
						roundMode: "round_50",
						dryRun: true,
					},
				});
				assert.strictEqual(dryRes.statusCode, 200, dryRes.body);
				const dryBody = JSON.parse(dryRes.body);
				assert.strictEqual(dryBody.dryRun, true);
				assert.strictEqual(dryBody.previewCount, 1);
				assert.strictEqual(dryBody.preview[0].newPriceKopecks, 275000);

				const applyRes = await app.inject({
					method: "POST",
					url: "/api/pricelist/bulk-adjust",
					headers: {
						...adminHeaders(),
						"idempotency-key": randomUUID(),
					},
					payload: {
						percentChange: 10,
						roundMode: "round_50",
						dryRun: false,
					},
				});
				assert.strictEqual(applyRes.statusCode, 200, applyRes.body);
				const applyBody = JSON.parse(applyRes.body);
				assert.strictEqual(applyBody.updatedCount, 1);
				assert.strictEqual(applyBody.preview[0].newPriceKopecks, 275000);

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
							.select({
								id: serviceCatalogItems.id,
								priceKopecks: serviceCatalogItems.priceKopecks,
							})
							.from(serviceCatalogItems)
							.where(eq(serviceCatalogItems.id, SERVICE_1_ID));
						assert.equal(own.length, 1);
						assert.equal(own[0]?.priceKopecks, 275000n);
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

	// ─── 6. Statutory 804n Fallbacks & Cross-Referencing (Zero A16.07.000 Mocks) ─

	describe("6. Statutory 804n Fallbacks & Cross-Referencing (Zero A16.07.000 Mocks)", () => {
		it("fallback matching yields statutory A16.07.002 code instead of synthetic A16.07.000", () => {
			const result = matchOrder804nNomenclature(
				"Неизвестная стоматологическая процедура",
				"Неизвестная стоматологическая процедура",
			);
			assert.notStrictEqual(
				result.code804n,
				"A16.07.000",
				"Synthetic A16.07.000 mock must not be returned",
			);
			assert.strictEqual(result.code804n, "A16.07.002");
			assert.strictEqual(result.category, "therapy");
		});

		it("crossReferenceWithExistingCatalog matches exactly by title and genuine statutory code", () => {
			const existing = [
				{
					id: "srv-exist-1",
					organizationId: ORG_ID,
					code: "A16.07.002.001",
					title: "Лечение кариеса пломбой",
					aliases: [],
					category: "therapy" as const,
					specialty: "therapist" as const,
					basePriceRub: 5500,
					priceKopecks: 550000,
					durationMinutes: 45,
					taxDeductible: true,
					active: true,
				},
			];

			const matchExact = crossReferenceWithExistingCatalog(
				"A16.07.002.001",
				"Лечение кариеса пломбой",
				5500,
				existing,
			);

			assert.strictEqual(matchExact.matchedExistingServiceId, "srv-exist-1");
			assert.strictEqual(matchExact.suggestedAction, "identical");

			const matchPriceChange = crossReferenceWithExistingCatalog(
				"A16.07.002.001",
				"Лечение кариеса пломбой",
				6000,
				existing,
			);

			assert.strictEqual(matchPriceChange.matchedExistingServiceId, "srv-exist-1");
			assert.strictEqual(matchPriceChange.suggestedAction, "update_existing");
		});
	});
});
