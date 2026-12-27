/**
 * apps/api/src/tests/compliance/priceFreezeFixerAudit.test.ts
 *
 * RED TEAM FIXER REGRESSION AUDIT [FIXER-PRICEFREEZE-01]:
 * 1. SEV-1: Tooth-only matching defect eradicated in buildPlanItemsForValidation.
 * 2. SEV-2: code804n and toothNumber properly frozen and matched.
 * 3. SEV-2: Multi-tenant tenant isolation in CommerceML reconciliationStore.
 * 4. SEV-2: Fastify XML parser for inbound 1C CommerceML sync (no 415 error).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import Fastify from "fastify";
import { db } from "../../db/client.js";
import { organizations, users } from "../../db/schema.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { validatePlanToInvoice } from "@dental/shared";
import { buildPlanItemsForValidation } from "../../routes/invoiceRoutes/helpers/planItemsValidationBuilder.js";
import type { CatalogRow, TreatmentPlanItemRow } from "../../routes/invoiceRoutes/types.js";
import {
	checkDoublePosting,
	clearReconciliationStoreForTests,
	isSyncHashProcessed,
	markSyncHashProcessed,
	registerExportedPackage,
} from "../../services/finance/commerceMl/modules/reconciliationStore.js";
import { registerCommerceMlRoutes } from "../../routes/commerceMl.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const ORG_ALPHA = fixtureUuid("priceFreezeAlpha", 1);
const ORG_BETA = fixtureUuid("priceFreezeBeta", 1);
const STAFF_ID = fixtureUuid("priceFreezeAlpha", 2);

describe("RED TEAM FIXER AUDIT [FIXER-PRICEFREEZE-01]", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ALPHA, ORG_BETA]);
		await withFixtureTenant(ORG_ALPHA, async () => {
			await db.insert(organizations).values({
				id: ORG_ALPHA,
				name: "Клиника Альфа (PriceFreeze Audit)",
				loginId: `pf_alpha_${Date.now()}`,
			}).onConflictDoNothing();
			await db.insert(users).values({
				id: STAFF_ID,
				organizationId: ORG_ALPHA,
				fullName: "Бухгалтер 1С Альфа",
				role: "accountant",
			}).onConflictDoNothing();
		});
		await withFixtureTenant(ORG_BETA, async () => {
			await db.insert(organizations).values({
				id: ORG_BETA,
				name: "Клиника Бета (PriceFreeze Audit)",
				loginId: `pf_beta_${Date.now()}`,
			}).onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ALPHA, ORG_BETA]);
	});
	it("SEV-1 FIXED: tooth-only match does NOT override price of unrelated service on same tooth", () => {
		const targetPlanDbItems: TreatmentPlanItemRow[] = [
			{
				id: "plan-item-crown-36",
				organizationId: ORG_ALPHA,
				planId: "plan-1",
				stageId: null,
				toothNumber: 36,
				priceId: "srv-crown-zirconia::Коронка диоксид циркония",
				name: "Коронка диоксид циркония",
				quantity: 1,
				price: "38000.00",
				discount: "0.00",
				priceKopecks: 3800000n,
				discountKopecks: 0n,
				phase: 1,
				isBundle: false,
				commissionAmount: "0.00",
				commissionKopecks: 0n,
				doctorId: null,
				createdAt: new Date("2026-01-01T00:00:00.000Z"),
			},
		];

		const catalogRows: CatalogRow[] = [
			{
				id: "srv-xray-36",
				organizationId: ORG_ALPHA,
				code: "A06.07.001",
				title: "Прицельный снимок визиографа",
				aliases: [],
				category: "imaging",
				specialty: "universal",
				basePriceRub: 350,
				durationMinutes: 15,
				taxDeductible: true,
				active: true,
				priceKopecks: 35000,
			},
			{
				id: "srv-crown-zirconia",
				organizationId: ORG_ALPHA,
				code: "A16.07.004",
				title: "Коронка диоксид циркония",
				aliases: [],
				category: "prosthetics",
				specialty: "orthopedist",
				basePriceRub: 42000, // Каталожная цена выросла до 42 000 ₽
				durationMinutes: 60,
				taxDeductible: true,
				active: true,
				priceKopecks: 4200000,
			},
		];

		// Врач выписывает прицельный снимок (350 ₽) на зубе 36
		const invoiceItems = [
			{
				itemId: "item-xray",
				serviceId: "srv-xray-36",
				nameRu: "Прицельный снимок визиографа",
				toothNumber: 36,
				quantity: 1,
				surfaces: [] as string[],
				resolutionPolicy: "LOCK_ORIGINAL_PRICE" as const,
			},
		];

		const result = buildPlanItemsForValidation({
			items: invoiceItems,
			catalogRows,
			freezeToken: null,
			targetPlanDbItems,
			targetPlan: null,
			isPriceLockedFinal: false,
			isAdminOverrideVerified: false,
		});

		assert.equal(result.length, 1);
		// Прицельный снимок ОБЯЗАН остаться 350 ₽ (35 000 копеек), а НЕ 38 000 ₽ (3 800 000 копеек)!
		assert.equal(
			result[0]?.planUnitPriceKopecks,
			35000,
			`SEV-1 Defect! X-ray price must be 350 ₽ (35000 kop), but got ${result[0]?.planUnitPriceKopecks} kop!`,
		);
	});

	it("SEV-1 VERIFICATION: identical service on matching tooth correctly receives plan locked price", () => {
		const targetPlanDbItems: TreatmentPlanItemRow[] = [
			{
				id: "plan-item-crown-36",
				organizationId: ORG_ALPHA,
				planId: "plan-1",
				stageId: null,
				toothNumber: 36,
				priceId: "srv-crown-zirconia::Коронка диоксид циркония",
				name: "Коронка диоксид циркония",
				quantity: 1,
				price: "38000.00",
				discount: "0.00",
				priceKopecks: 3800000n,
				discountKopecks: 0n,
				phase: 1,
				isBundle: false,
				commissionAmount: "0.00",
				commissionKopecks: 0n,
				doctorId: null,
				createdAt: new Date("2026-01-01T00:00:00.000Z"),
			},
		];

		const catalogRows: CatalogRow[] = [
			{
				id: "srv-crown-zirconia",
				organizationId: ORG_ALPHA,
				code: "A16.07.004",
				title: "Коронка диоксид циркония",
				aliases: [],
				category: "prosthetics",
				specialty: "orthopedist",
				basePriceRub: 42000, // Каталожная цена выросла до 42 000 ₽
				durationMinutes: 60,
				taxDeductible: true,
				active: true,
				priceKopecks: 4200000,
			},
		];

		// Врач выписывает коронку на зубе 36
		const invoiceItems = [
			{
				itemId: "plan-item-crown-36",
				serviceId: "srv-crown-zirconia",
				nameRu: "Коронка диоксид циркония",
				toothNumber: 36,
				quantity: 1,
				surfaces: [] as string[],
				resolutionPolicy: "LOCK_ORIGINAL_PRICE" as const,
			},
		];

		const result = buildPlanItemsForValidation({
			items: invoiceItems,
			catalogRows,
			freezeToken: null,
			targetPlanDbItems,
			targetPlan: null,
			isPriceLockedFinal: true,
			isAdminOverrideVerified: false,
		});

		assert.equal(result.length, 1);
		// Коронка на зубе 36 получает утвержденную цену плана 38 000 ₽
		assert.equal(result[0]?.planUnitPriceKopecks, 3800000);
	});

	it("W6 REGRESSION: missing code804n without catalog match stays empty (NEVER fabricated A16.07.001)", () => {
		const catalogWithExtraction: CatalogRow[] = [
			{
				id: "srv-deciduous-extract",
				organizationId: ORG_ALPHA,
				code: "A16.07.001",
				title: "Удаление временного зуба",
				aliases: [],
				category: "surgery",
				specialty: "surgeon",
				basePriceRub: 1800,
				durationMinutes: 20,
				taxDeductible: true,
				active: true,
				priceKopecks: 180000,
			},
			{
				id: "srv-empty-code",
				organizationId: ORG_ALPHA,
				code: "",
				title: "Посторонняя услуга с пустым кодом",
				aliases: [],
				category: "therapy",
				specialty: "universal",
				basePriceRub: 999,
				durationMinutes: 15,
				taxDeductible: true,
				active: true,
				priceKopecks: 99900,
			},
		];

		const built = buildPlanItemsForValidation({
			items: [
				{
					itemId: "item-no-code",
					nameRu: "Индивидуальная коронка без кода",
					toothNumber: 11,
					quantity: 1,
					unitPriceRub: 25000,
					surfaces: [] as string[],
					resolutionPolicy: "LOCK_ORIGINAL_PRICE" as const,
				},
			],
			catalogRows: catalogWithExtraction,
			freezeToken: null,
			targetPlanDbItems: [],
			targetPlan: null,
			isPriceLockedFinal: false,
			isAdminOverrideVerified: false,
		});

		assert.equal(built[0]?.code804n, "", "Missing code804n must NEVER silently become A16.07.001");
		const report = validatePlanToInvoice({
			planId: "plan-no-code",
			patientId: "pat-1",
			planCreatedAtIso: new Date().toISOString(),
			items: built,
			catalog: catalogWithExtraction.map((c) => ({
				id: c.id,
				code804n: c.code,
				title: c.title,
				category: c.category,
				basePriceKopecks: c.priceKopecks,
				active: c.active,
			})),
		});
		assert.equal(report.items[0]?.discrepancyType, "SERVICE_NOT_FOUND");
		assert.equal(report.items[0]?.isFoundInCatalog, false);
		assert.equal(report.items[0]?.code804n, "");
	});

	it("SEV-2 FIXED: CommerceML reconciliationStore multi-tenant isolation by organizationId in PG18", async () => {
		await clearReconciliationStoreForTests(ORG_ALPHA);
		await clearReconciliationStoreForTests(ORG_BETA);
		const commonHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

		// Клиника Альфа обработала синхронизацию
		await markSyncHashProcessed(ORG_ALPHA, commonHash);
		assert.equal(await isSyncHashProcessed(ORG_ALPHA, commonHash), true);
		// Клиника Бета НЕ должна блокироваться из-за хэша Альфы!
		assert.equal(await isSyncHashProcessed(ORG_BETA, commonHash), false);

		// Клиника Альфа зарегистрировала экспорт пакета
		await registerExportedPackage(ORG_ALPHA, commonHash, {
			exportedAtIso: "2026-11-14T10:00:00.000Z",
			packageId: "pkg-alpha-01",
		});

		const checkAlpha = await checkDoublePosting(ORG_ALPHA, commonHash);
		assert.equal(checkAlpha.isDoublePosting, true);

		const checkBeta = await checkDoublePosting(ORG_BETA, commonHash);
		assert.equal(checkBeta.isDoublePosting, false);
	});

	it("SEV-2 FIXED: Fastify handles application/xml and text/xml without 415 and parses XML real tags", async () => {
		const app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerCommerceMlRoutes(app);
		await app.ready();

		const xmlPayload = `<?xml version="1.0" encoding="windows-1251"?>
<КоммерческаяИнформация ВерсияСхемы="2.09" ДатаФормирования="2026-11-14">
	<ПакетДокументов>
		<Документ>
			<Ид>doc-1c-001</Ид>
			<Номер>1С-001</Номер>
		</Документ>
	</ПакетДокументов>
</КоммерческаяИнформация>`;

		const token = signToken(
			{
				organizationId: ORG_ALPHA,
				role: "accountant",
				userId: STAFF_ID,
			},
			authTokenSecret(),
		);

		const response = await app.inject({
			method: "POST",
			url: "/api/v1/integrations/1c/commerceml/sync",
			headers: {
				"content-type": "application/xml",
				"x-dente-staff-token": token,
				"idempotency-key": randomUUID(),
			},
			payload: xmlPayload,
		});

		assert.notEqual(
			response.statusCode,
			415,
			`Endpoint must NOT fail with 415 Unsupported Media Type! Got: ${response.statusCode}`,
		);
		assert.equal(response.statusCode, 200);
		const json = response.json();
		assert.equal(json.success, true);
		assert.equal(json.processedDocumentsCount, 1);
		await app.close();
	});
});
