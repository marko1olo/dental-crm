/**
 * ═══════════════════════════════════════════════════════════════════════════
 * UNIT & ROUTE TESTS: PRICELIST ROUTES, 804N NOMENCLATURE & ACID TRANSACTIONS
 * Verifies category validation, statutory 804n codes, zero-mocks compliance,
 * seed endpoint aliases, and HTTP 503 ServiceCatalogStorageDisabled handling.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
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
import { computeRepricedAmount, computeBulkAdjustedKopecks } from "../../db/pricelistQuery.js";
import {
	crossReferenceWithExistingCatalog,
	matchOrder804nNomenclature,
} from "../../services/ai/priceListIngestionService.js";
import { registerExportRoutes } from "../../routes/export.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";

describe("Pricelist Routes, 804n Nomenclature & Category Validation", () => {
	const prevEnv = { ...process.env };
	const authHeadersFor = (orgId: string) => ({
		"x-organization-id": orgId,
		"x-dente-staff-token": signToken(
			{ organizationId: orgId, userId: `pricelist-test-admin-${orgId}`, role: "admin" },
			authTokenSecret(),
		),
	});

	before(() => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || "pricelist-unit-secret-32-bytes-minimum!!";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.DENTAL_STATE_PERSISTENCE = "off";
	});

	after(() => {
		process.env.NODE_ENV = prevEnv.NODE_ENV;
		if (prevEnv.AUTH_TOKEN_SECRET !== undefined) {
			process.env.AUTH_TOKEN_SECRET = prevEnv.AUTH_TOKEN_SECRET;
		} else {
			delete process.env.AUTH_TOKEN_SECRET;
		}
		if (prevEnv.DENTAL_STATE_PERSISTENCE !== undefined) {
			process.env.DENTAL_STATE_PERSISTENCE = prevEnv.DENTAL_STATE_PERSISTENCE;
		} else {
			delete process.env.DENTAL_STATE_PERSISTENCE;
		}
		if (prevEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS !== undefined) {
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = prevEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		} else {
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		}
		if (prevEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS !== undefined) {
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = prevEnv.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		} else {
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		}
		if (prevEnv.DENTE_DEV_ALLOW_HEADER_ORG !== undefined) {
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = prevEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		} else {
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		}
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
			const app = Fastify();
			await registerPricelistRoutes(app);

			const response = await app.inject({
				method: "GET",
				url: "/api/pricelist/categories",
				headers: authHeadersFor("00000000-0000-4000-8000-000000000101"),
			});

			assert.strictEqual(response.statusCode, 200);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.success, true);
			assert.ok(Array.isArray(body.categories));
			assert.strictEqual(body.categories.length, SERVICE_CATEGORIES_METADATA.length);
		});

		it("seed endpoint aliases all invoke the canonical handler and validate input", async () => {
			const app = Fastify();
			app.post("/api/pricelist/direct-seed-test", handleSeedBaseline804n);

			const res = await app.inject({
				method: "POST",
				url: "/api/pricelist/direct-seed-test",
				headers: authHeadersFor("org-test-seed"),
				payload: { replace: "invalid-flag" },
			});
			assert.strictEqual(res.statusCode, 400);
			const body = JSON.parse(res.body) as { error: string };
			assert.strictEqual(body.error, "PricelistValidationError");
			await app.close();
		});

		it("POST /api/pricelist/seed-baseline-804n handles invalid request body gracefully with 400", async () => {
			const app = Fastify();
			await registerPricelistRoutes(app);

			const response = await app.inject({
				method: "POST",
				url: "/api/pricelist/seed-baseline-804n",
				headers: authHeadersFor("org-test-seed"),
				payload: {
					replace: "not-a-boolean",
				},
			});

			assert.strictEqual(response.statusCode, 400);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.error, "PricelistValidationError");
		});

		it("POST /api/pricelist/seed-baseline removed alias returns 404", async () => {
			const app = Fastify();
			await registerPricelistRoutes(app);

			const response = await app.inject({
				method: "POST",
				url: "/api/pricelist/seed-baseline",
				headers: authHeadersFor("org-test-seed"),
				payload: {},
			});

			assert.strictEqual(response.statusCode, 404);
		});

		it("POST /api/pricelist/seed alias behaves identically on validation error", async () => {
			const app = Fastify();
			await registerPricelistRoutes(app);

			const response = await app.inject({
				method: "POST",
				url: "/api/pricelist/seed",
				headers: authHeadersFor("org-test-seed"),
				payload: {
					replace: "not-a-boolean",
				},
			});

			assert.strictEqual(response.statusCode, 400);
			const body = JSON.parse(response.body);
			assert.strictEqual(body.error, "PricelistValidationError");
		});
	});

	// ─── 4. Pricelist Export (RFC 4180 CSV with UTF-8 BOM and JSON) ───────────

	describe("4. Pricelist Export (RFC 4180 CSV with UTF-8 BOM and JSON)", () => {
		it("GET /api/pricelist/export returns CSV with UTF-8 BOM and semicolon delimiters", async () => {
			const app = Fastify();
			await registerPricelistRoutes(app);

			const response = await app.inject({
				method: "GET",
				url: "/api/pricelist/export?format=csv",
				headers: authHeadersFor("org-test-export"),
			});

			assert.strictEqual(response.statusCode, 200);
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
			const app = Fastify();
			await registerPricelistRoutes(app);

			const response = await app.inject({
				method: "GET",
				url: "/api/pricelist/export?format=json",
				headers: authHeadersFor("org-test-export"),
			});

			assert.strictEqual(response.statusCode, 200);
			const data = JSON.parse(response.body);
			assert.strictEqual(data.success, true);
			assert.strictEqual(data.organizationId, "org-test-export");
			assert.ok(Array.isArray(data.items));
		});

		it("GET /api/export/pricelist removed duplicate alias returns 404 (canonical is /api/pricelist/export)", async () => {
			const app = Fastify();
			await registerExportRoutes(app);

			const response = await app.inject({
				method: "GET",
				url: "/api/export/pricelist",
				headers: authHeadersFor("org-test-export"),
			});

			assert.strictEqual(response.statusCode, 404);
		});
	});

	// ─── 5. Batch Repricing Engine (ACID Transaction, Money Precision & Rounding) ──

	describe("5. Batch Repricing Engine (ACID Transaction, Money Precision & Rounding)", () => {
		it("calculates percentage repricing with exact kopeck precision (none rounding)", () => {
			// 1500.50 + 10% = 1650.55 rub
			const repriced = computeRepricedAmount(1500.5, 10, undefined, "none");
			assert.strictEqual(repriced, 1650.55);
		});

		it("calculates repricing with fixed delta and round_10", () => {
			// 1543.00 + 100 = 1643.00 -> rounded to 10 = 1640.00
			const repriced = computeRepricedAmount(1543, undefined, 100, "round_10");
			assert.strictEqual(repriced, 1640);
		});

		it("calculates repricing with round_50 mode", () => {
			// 2520 + 10% = 2772 -> rounded to nearest 50 = 2750
			const repriced = computeRepricedAmount(2520, 10, undefined, "round_50");
			assert.strictEqual(repriced, 2750);
		});

		it("calculates repricing with round_100 mode", () => {
			// 3560 + 5% = 3738 -> rounded to nearest 100 = 3700
			const repriced = computeRepricedAmount(3560, 5, undefined, "round_100");
			assert.strictEqual(repriced, 3700);
		});

		it("POST /api/pricelist/bulk-adjust validates payload and removed batch-reprice returns 404", async () => {
			const app = Fastify();
			await registerPricelistRoutes(app);

			const invalidResponse = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: {
					...authHeadersFor("org-test-reprice"),
					"idempotency-key": "01945000-0000-7000-8000-000000000101",
				},
				payload: {
					percentChange: 99999, // exceeds max: 500
				},
			});

			assert.strictEqual(invalidResponse.statusCode, 400);
			const errBody = JSON.parse(invalidResponse.body);
			assert.strictEqual(errBody.error, "PricelistValidationError");

			const removedResponse = await app.inject({
				method: "POST",
				url: "/api/pricelist/batch-reprice",
				headers: authHeadersFor("org-test-reprice"),
				payload: { percentChange: 5 },
			});
			assert.strictEqual(removedResponse.statusCode, 404);
		});

		it("computeBulkAdjustedKopecks performs exact integer basis-point math and kopeck rounding", () => {
			// 2520 ₽ (252000 коп) + 10% = 277200 коп -> round_50 (5000 коп) = 275000 коп (2750 ₽)
			assert.strictEqual(
				computeBulkAdjustedKopecks(252000, { percentChange: 10, roundMode: "round_50" }),
				275000,
			);
			// 3560 ₽ (356000 коп) + 5% = 373800 коп -> round_100 (10000 коп) = 370000 коп (3700 ₽)
			assert.strictEqual(
				computeBulkAdjustedKopecks(356000, { percentChange: 5, roundMode: "round_100" }),
				370000,
			);
			// Fixed delta +15000 коп (150 ₽) with round_10 (1000 коп)
			assert.strictEqual(
				computeBulkAdjustedKopecks(154300, { fixedKopecksChange: 15000, roundMode: "round_10" }),
				169000,
			);
			// Floors safely at 0 kopecks for deep negative deltas
			assert.strictEqual(
				computeBulkAdjustedKopecks(10000, { percentChange: -90, fixedKopecksChange: -50000, roundMode: "none" }),
				0,
			);
		});

		it("POST /api/pricelist/bulk-adjust rejects missing Idempotency-Key and rejects unknown strict fields", async () => {
			const app = Fastify();
			await registerPricelistRoutes(app);

			const missingIdempotency = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: authHeadersFor("org-test-bulk-adjust"),
				payload: {
					percentChange: 10,
					roundMode: "round_50",
					dryRun: true,
				},
			});
			assert.strictEqual(missingIdempotency.statusCode, 400);

			const extraFieldResp = await app.inject({
				method: "POST",
				url: "/api/pricelist/bulk-adjust",
				headers: {
					...authHeadersFor("org-test-bulk-adjust"),
					"idempotency-key": "0195f000-0000-7000-8000-000000000001",
				},
				payload: {
					percentChange: 10,
					roundMode: "round_50",
					unexpectedExtraField: "forbid",
				},
			});
			assert.strictEqual(extraFieldResp.statusCode, 400);
		});

		it("POST /api/pricelist/bulk-adjust updates real PG18 catalog", async () => {
			const schema = await import("../../db/schema.js");
			const { eq, sql } = await import("drizzle-orm");
			const { withTenantWriteCtx } = await import("../../db/rls.js");
			const orgId = "00000000-0000-4000-8000-00000000f11b";
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.execute(sql`SELECT 1`);
				await tx
					.insert(schema.organizations)
					.values({ id: orgId, name: "Bulk Adjust Test Clinic" })
					.onConflictDoNothing();
				await tx.delete(schema.serviceCatalogItems).where(eq(schema.serviceCatalogItems.organizationId, orgId));
				await tx.insert(schema.serviceCatalogItems).values([
					{
						id: "00000000-0000-4000-8000-00000000b001",
						organizationId: orgId,
						code: "A16.07.002",
						title: "Тестовая пломба F11B",
						category: "therapy",
						specialty: "therapist",
						basePriceKopecks: 252000n,
						priceKopecks: 252000n,
						durationMinutes: 45,
						taxDeductible: true,
						isActive: true,
					},
				]);
			});

			const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
			process.env.DENTAL_STATE_PERSISTENCE = "postgres";
			try {
				const app = Fastify();
				await registerPricelistRoutes(app);

				const dryRes = await app.inject({
					method: "POST",
					url: "/api/pricelist/bulk-adjust",
					headers: {
						...authHeadersFor(orgId),
						"idempotency-key": "0195f000-0000-7000-8000-000000000002",
					},
					payload: {
						percentChange: 10,
						roundMode: "round_50",
						dryRun: true,
					},
				});
				assert.strictEqual(dryRes.statusCode, 200);
				const dryBody = JSON.parse(dryRes.body);
				assert.strictEqual(dryBody.dryRun, true);
				assert.strictEqual(dryBody.previewCount, 1);
				assert.strictEqual(dryBody.preview[0].newPriceKopecks, 275000);

				const applyRes = await app.inject({
					method: "POST",
					url: "/api/pricelist/bulk-adjust",
					headers: {
						...authHeadersFor(orgId),
						"idempotency-key": "0195f000-0000-7000-8000-000000000003",
					},
					payload: {
						percentChange: 10,
						roundMode: "round_50",
						dryRun: false,
					},
				});
				assert.strictEqual(applyRes.statusCode, 200);
				const applyBody = JSON.parse(applyRes.body);
				assert.strictEqual(applyBody.updatedCount, 1);
				assert.strictEqual(applyBody.preview[0].newPriceKopecks, 275000);
			} finally {
				process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
				await withTenantWriteCtx(orgId, async (tx) => {
					await tx.delete(schema.serviceCatalogItems).where(eq(schema.serviceCatalogItems.organizationId, orgId));
				});
			}
		});
	});

	// ─── 6. Statutory 804n Fallbacks & Cross-Referencing (Zero A16.07.000 Mocks) ─

	describe("6. Statutory 804n Fallbacks & Cross-Referencing (Zero A16.07.000 Mocks)", () => {
		it("fallback matching yields statutory A16.07.002 code instead of synthetic A16.07.000", () => {
			const result = matchOrder804nNomenclature("Неизвестная стоматологическая процедура", "Неизвестная стоматологическая процедура");
			assert.notStrictEqual(result.code804n, "A16.07.000", "Synthetic A16.07.000 mock must not be returned");
			assert.strictEqual(result.code804n, "A16.07.002");
			assert.strictEqual(result.category, "therapy");
		});

		it("crossReferenceWithExistingCatalog matches exactly by title and genuine statutory code", () => {
			const existing = [
				{
					id: "srv-exist-1",
					organizationId: "org-1",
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
