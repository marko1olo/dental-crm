/**
 * batch563Audit44WarehouseSupplyForecast6G.test.ts
 *
 * Live PostgreSQL 18 6G verification suite for Batch563 (Audit44-RO / ROT-AUDIT44-07):
 * 1. procurementForecastService: clinicId filter (chairs.clinicId) + 404 on foreign clinicId,
 *    excludes "proposed" 3-tier plan items, keeps fractional 0.25 qty, BigInt PO totals,
 *    90d/30d/14d PO note, and 400 NoActiveSupplier instead of silent default supplier creation.
 * 2. supplyEdoRoutes: DEFAULT_LEAD_TIME_DAYS = 5, preserves explicit leadTimeDays = 0,
 *    deterministic GET /suppliers and GET /sku-mappings limits/order.
 * 3. inventoryConsumptionSql: honors metadata.reversedTransactionId cutoff when visitId is null.
 * 4. stornoBatchRestoration & stornoOperationHandlers: 404 InventoryItemNotMatched instead of
 *    creating phantom "Сторнированный материал", fallback skips quarantine/expired/recalled,
 *    idempotent replay returns restoredItems, mismatched replay returns 409 IdempotencyKeyConflict.
 * 5. writeOffBatchDeduction: .max(500) bounds, rejects non-UUID Idempotency-Key as visitId,
 *    returns 404 ClinicNotFound on foreign clinicId.
 * 6. invoiceStatusAndApproval: 409 WaybillIdempotencyConflict when matched invoice missing on replay,
 *    Weighted Moving Average card unitCostKopecks and zero-price promotional sample preservation.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	appointments,
	chairs,
	clinics,
	inventoryItems,
	inventorySuppliers,
	inventoryTransactions,
	organizations,
	patients,
	procedureMaterialRules,
	purchaseOrders,
	serviceCatalogItems,
	stockBatches,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerSupplyEdoRoutes } from "../../routes/supplyEdo/supplyEdoRoutes.js";
import { handleStornoRequest } from "../../routes/inventory/storno/stornoOperationHandlers.js";
import { restoreStockAndBatchesForMaterial } from "../../routes/inventory/storno/stornoBatchRestoration.js";
import { registerBatchDeductionRoutes } from "../../routes/inventory/writeOffModules/writeOffBatchDeduction.js";
import { registerSupplierInvoiceReceiptExecution } from "../../routes/inventory/supplierInvoices/invoiceStatusAndApproval.js";
import { aggregateNetInventoryConsumption } from "../../services/inventory/inventoryConsumptionSql.js";
import {
	computeProcurementForecast,
	generateSuggestedPurchaseOrders,
} from "../../services/supplyEdo/procurementForecastService.js";
import { SupplyEdoDomainError } from "../../services/supplyEdo/supplyEdoErrors.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp, createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch563_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A1 = fixtureUuid(NS, 11);
const CLINIC_A2 = fixtureUuid(NS, 12);
const CLINIC_B1 = fixtureUuid(NS, 13);
const CHAIR_A1 = fixtureUuid(NS, 21);
const CHAIR_A2 = fixtureUuid(NS, 22);
const OWNER_A = fixtureUuid(NS, 31);
const SESSION_A = fixtureUuid(NS, 32);
const PATIENT_A1 = fixtureUuid(NS, 41);
const PATIENT_A2 = fixtureUuid(NS, 42);
const SVC_BOND = fixtureUuid(NS, 51);
const ITEM_FORECAST = fixtureUuid(NS, 61);
const ITEM_OLD_REV = fixtureUuid(NS, 62);
const ITEM_STORNO_FB = fixtureUuid(NS, 63);
const ITEM_STORNO_OK = fixtureUuid(NS, 64);
const ITEM_WMA = fixtureUuid(NS, 65);
const BATCH_QUARANTINE = fixtureUuid(NS, 71);
const BATCH_EXPIRED = fixtureUuid(NS, 72);
const BATCH_RECALLED = fixtureUuid(NS, 73);
const VISIT_STORNO_1 = fixtureUuid(NS, 81);
const VISIT_STORNO_2 = fixtureUuid(NS, 82);
const TX_OLD_DEDUCT = fixtureUuid(NS, 91);
const TX_RECENT_DEDUCT = fixtureUuid(NS, 92);

describe("Batch563 (Audit44-RO / ROT-AUDIT44-07): Warehouse, Forecast, Storno, WriteOff & Waybill 6G (PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	const TODAY = getClinicTodayYmd("Europe/Moscow");

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б563 А",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A1, organizationId: ORG_A, name: "Филиал А1", timezone: "Europe/Moscow" },
				{ id: CLINIC_A2, organizationId: ORG_A, name: "Филиал А2", timezone: "Europe/Moscow" },
			]);
			await tx.insert(chairs).values([
				{ id: CHAIR_A1, organizationId: ORG_A, clinicId: CLINIC_A1, name: "Кресло А1", isActive: true },
				{ id: CHAIR_A2, organizationId: ORG_A, clinicId: CLINIC_A2, name: "Кресло А2", isActive: true },
			]);
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Б563",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{ id: PATIENT_A1, organizationId: ORG_A, fullName: "Пациент Первый Б563" },
				{ id: PATIENT_A2, organizationId: ORG_A, fullName: "Пациент Второй Б563" },
			]);
			await tx.insert(visits).values([
				{ id: VISIT_STORNO_1, organizationId: ORG_A, patientId: PATIENT_A1, status: "draft" },
				{ id: VISIT_STORNO_2, organizationId: ORG_A, patientId: PATIENT_A1, status: "draft" },
			]);
			await tx.insert(serviceCatalogItems).values({
				id: SVC_BOND,
				organizationId: ORG_A,
				code: "B563-SVC-01",
				title: "Пломбирование тестовое Б563",
				priceKopecks: 500_000n,
				category: "therapy",
			});
			await tx.insert(inventoryItems).values([
				{
					id: ITEM_FORECAST,
					organizationId: ORG_A,
					name: "Адгезив прогноз Б563",
					unit: "мл",
					stockQuantity: "0",
					currentQty: "0",
					minQty: "0",
					criticalThreshold: null,
					unitCostKopecks: 100_000n,
					pricePerUnitKopecks: 100_000n,
				},
				{
					id: ITEM_OLD_REV,
					organizationId: ORG_A,
					name: "Композит сторно-мета Б563",
					unit: "г",
					stockQuantity: "10",
					currentQty: "10",
					unitCostKopecks: 5_000n,
					pricePerUnitKopecks: 5_000n,
				},
				{
					id: ITEM_STORNO_FB,
					organizationId: ORG_A,
					name: "Штифт сторно-карантин Б563",
					unit: "шт",
					stockQuantity: "6",
					currentQty: "6",
					unitCostKopecks: 20_000n,
					pricePerUnitKopecks: 20_000n,
				},
				{
					id: ITEM_STORNO_OK,
					organizationId: ORG_A,
					name: "Абатмент сторно-повтор Б563",
					unit: "шт",
					stockQuantity: "5",
					currentQty: "5",
					unitCostKopecks: 50_000n,
					pricePerUnitKopecks: 50_000n,
				},
				{
					id: ITEM_WMA,
					organizationId: ORG_A,
					name: "Композит WMA Б563",
					unit: "шт",
					stockQuantity: "10",
					currentQty: "10",
					unitCostKopecks: 1_000n,
					pricePerUnitKopecks: 1_000n,
				},
			]);
			await tx.insert(procedureMaterialRules).values({
				organizationId: ORG_A,
				serviceId: SVC_BOND,
				inventoryItemId: ITEM_FORECAST,
				quantityToDeduct: "0.2500",
				requiredQty: "0.2500",
				unit: "мл",
			});

			const in3Days = new Date(Date.now() + 3 * 86_400_000);
			const in3DaysEnd = new Date(in3Days.getTime() + 3_600_000);
			const in3DaysLater = new Date(in3Days.getTime() + 7_200_000);
			const in3DaysLaterEnd = new Date(in3DaysLater.getTime() + 3_600_000);
			await tx.insert(appointments).values([
				{
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorUserId: OWNER_A,
					chairId: CHAIR_A1,
					status: "confirmed",
					startsAt: in3Days,
					endsAt: in3DaysEnd,
					isTrainingSandbox: false,
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorUserId: OWNER_A,
					chairId: CHAIR_A2,
					status: "confirmed",
					startsAt: in3DaysLater,
					endsAt: in3DaysLaterEnd,
					isTrainingSandbox: false,
				},
			]);

			// PG18 CHECK `treatment_items_quantity_whole` enforces integer treatmentItems.quantity;
			// fractional BOM consumption (0.25 ml) comes from procedure_material_rules.quantity_per_service!
			// Patient A1 (clinic A1): approved 1 * 0.25 ml + 3 proposed tariffs (must be excluded!)
			// Patient A2 (clinic A2): approved 4 * 0.25 ml = 1.0 ml (must NOT leak when filtering clinicId=CLINIC_A1)
			await tx.insert(treatmentItems).values([
				{
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					serviceId: SVC_BOND,
					title: "Пломба согласованная (BOM 0.25 мл)",
					quantity: "1",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					status: "approved",
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					serviceId: SVC_BOND,
					title: "Альтернатива Эконом",
					quantity: "2",
					priceKopecks: 300_000n,
					unitPriceKopecks: 300_000n,
					status: "proposed",
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					serviceId: SVC_BOND,
					title: "Альтернатива Оптимум",
					quantity: "2",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					status: "proposed",
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					serviceId: SVC_BOND,
					title: "Альтернатива Премиум",
					quantity: "2",
					priceKopecks: 800_000n,
					unitPriceKopecks: 800_000n,
					status: "proposed",
				},
				{
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					serviceId: SVC_BOND,
					title: "Филиал А2 утверждённая",
					quantity: "4",
					priceKopecks: 500_000n,
					unitPriceKopecks: 500_000n,
					status: "approved",
				},
			]);

			// Unlinked manual storno referencing an OLD write-off via metadata.reversedTransactionId
			const oldAt = new Date(Date.now() - 45 * 86_400_000);
			const nowAt = new Date();
			await tx.insert(inventoryTransactions).values([
				{
					id: TX_OLD_DEDUCT,
					organizationId: ORG_A,
					itemId: ITEM_OLD_REV,
					inventoryItemId: ITEM_OLD_REV,
					visitId: null,
					transactionType: "manual_writeoff",
					qty: "-5",
					quantityChanged: "-5",
					createdAt: oldAt,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_OLD_REV,
					inventoryItemId: ITEM_OLD_REV,
					visitId: null,
					transactionType: "storno",
					qty: "5",
					quantityChanged: "5",
					metadata: { reversedTransactionId: TX_OLD_DEDUCT },
					createdAt: nowAt,
				},
				{
					id: TX_RECENT_DEDUCT,
					organizationId: ORG_A,
					itemId: ITEM_OLD_REV,
					inventoryItemId: ITEM_OLD_REV,
					visitId: null,
					transactionType: "manual_writeoff",
					qty: "-3",
					quantityChanged: "-3",
					createdAt: nowAt,
				},
				// Storno target visit deductions for replay / conflict tests
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO_OK,
					inventoryItemId: ITEM_STORNO_OK,
					visitId: VISIT_STORNO_1,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 50_000n,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO_OK,
					inventoryItemId: ITEM_STORNO_OK,
					visitId: VISIT_STORNO_2,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 50_000n,
				},
			]);

			// Only quarantine/expired/recalled batches exist for ITEM_STORNO_FB
			await tx.insert(stockBatches).values([
				{
					id: BATCH_QUARANTINE,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO_FB,
					batchNumber: "Q-563",
					expirationDate: "2029-01-01",
					initialQty: "2",
					remainingQty: "2",
					purchasePricePerUnitKopecks: 20_000n,
					status: "quarantine",
				},
				{
					id: BATCH_EXPIRED,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO_FB,
					batchNumber: "E-563",
					expirationDate: "2025-01-01",
					initialQty: "2",
					remainingQty: "2",
					purchasePricePerUnitKopecks: 20_000n,
					status: "expired",
				},
				{
					id: BATCH_RECALLED,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO_FB,
					batchNumber: "R-563",
					expirationDate: "2029-01-01",
					initialQty: "2",
					remainingQty: "2",
					purchasePricePerUnitKopecks: 20_000n,
					status: "recalled",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника Б563 Б" });
			await tx.insert(clinics).values({
				id: CLINIC_B1,
				organizationId: ORG_B,
				name: "Чужой филиал Б563",
				timezone: "Europe/Moscow",
			});
		});

		const secret = authTokenSecret();
		const clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		const staffSessionA = await issueStaffSession({
			organizationId: ORG_A,
			sessionId: SESSION_A,
			user: { id: OWNER_A, fullName: "Владелец Б563", role: "owner" },
		});
		headersA = {
			Authorization: `Bearer ${staffSessionA.staffToken}`,
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: staffSessionA.staffToken,
			"content-type": "application/json",
		};

		app = await createIdempotentTenantTestApp();
		await registerSupplyEdoRoutes(app);
		await app.register(async (scoped) => {
			await registerBatchDeductionRoutes(scoped);
			registerSupplierInvoiceReceiptExecution(scoped);
		}, { prefix: "/api/inventory" });
		app.post("/test-storno", async (request, reply) =>
			handleStornoRequest(ORG_A, request.body, request, reply),
		);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. procurementForecast excludes 'proposed', keeps fractional 0.25 qty, filters by clinicId (chairs.clinicId), and rejects foreign clinicId with 404", async () => {
		await withTenantReadCtx(ORG_A, async (tx) => {
			const resA1 = await computeProcurementForecast(tx, ORG_A, {
				clinicId: CLINIC_A1,
				onlyDeficit: false,
			});
			assert.equal(resA1.clinicId, CLINIC_A1);
			assert.equal(resA1.inventoryScope, "organization");
			const rowA1 = resA1.items.find((i) => i.inventoryItemId === ITEM_FORECAST);
			assert.ok(rowA1);
			assert.equal(rowA1.upcomingBom14d, 0.25, "Must exclude 3 'proposed' tiers and preserve fractional 0.25 qty");

			const resAll = await computeProcurementForecast(tx, ORG_A, { onlyDeficit: false });
			const rowAll = resAll.items.find((i) => i.inventoryItemId === ITEM_FORECAST);
			assert.ok(rowAll);
			assert.equal(rowAll.upcomingBom14d, 1.25, "Both branches approved items = (1 + 4) * 0.25 = 1.25");

			await assert.rejects(
				() => computeProcurementForecast(tx, ORG_A, { clinicId: CLINIC_B1 }),
				(err: unknown) => err instanceof SupplyEdoDomainError && err.statusCode === 404 && err.code === "ClinicNotFound",
			);
		});

		const foreignHttp = await app.inject({
			method: "GET",
			url: `/api/supply/procurement/forecast?clinicId=${CLINIC_B1}`,
			headers: headersA,
		});
		assert.equal(foreignHttp.statusCode, 404, foreignHttp.body);
		assert.equal(foreignHttp.json<{ error?: string }>().error, "ClinicNotFound");
	});

	it("2. generateSuggestedPurchaseOrders returns 400 NoActiveSupplier with 0 suppliers and uses 90d/30d/14d note once supplier exists", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await assert.rejects(
				() =>
					generateSuggestedPurchaseOrders(tx, ORG_A, OWNER_A, {
						clinicId: CLINIC_A1,
						itemIds: [ITEM_FORECAST],
					}),
				(err: unknown) => err instanceof SupplyEdoDomainError && err.statusCode === 400 && err.code === "NoActiveSupplier",
			);
			const suppliersCount = await tx
				.select({ id: inventorySuppliers.id })
				.from(inventorySuppliers)
				.where(eq(inventorySuppliers.organizationId, ORG_A));
			assert.equal(suppliersCount.length, 0, "Must NOT auto-insert default supplier");
		});

		// Create supplier without leadTimeDays -> defaults to SSOT 5 (not 3)
		const createDefaultRes = await app.inject({
			method: "POST",
			url: "/api/supply/suppliers",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { name: "Поставщик По Умолчанию 5д" },
		});
		assert.equal(createDefaultRes.statusCode, 201, createDefaultRes.body);
		const defaultSup = createDefaultRes.json<{ data: { id: string; leadTimeDays: number } }>().data;
		assert.equal(defaultSup.leadTimeDays, 5);

		// Create supplier with explicit 0 days -> stays 0
		const createZeroRes = await app.inject({
			method: "POST",
			url: "/api/supply/suppliers",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { name: "Экспресс-доставка в день заказа", leadTimeDays: 0 },
		});
		assert.equal(createZeroRes.statusCode, 201, createZeroRes.body);
		assert.equal(createZeroRes.json<{ data: { leadTimeDays: number } }>().data.leadTimeDays, 0);

		const genRes = await app.inject({
			method: "POST",
			url: "/api/supply/purchase-orders/generate-suggested",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { clinicId: CLINIC_A1, itemIds: [ITEM_FORECAST] },
		});
		assert.equal(genRes.statusCode, 200, genRes.body);
		const genData = genRes.json<{ data: { createdOrders: Array<{ id: string; totalKopecks: number }> } }>().data;
		assert.equal(genData.createdOrders.length, 1);
		assert.equal(genData.createdOrders[0]?.totalKopecks, 100_000);

		const [poRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, genData.createdOrders[0]!.id)).limit(1),
		);
		assert.ok(poRow?.notes?.includes("90 дн."));
		assert.ok(poRow?.notes?.includes("30 дн."));
		assert.ok(poRow?.notes?.includes("14 дн."));
	});

	it("3. inventoryConsumptionSql ignores unlinked storno whose metadata.reversedTransactionId predates cutoff", async () => {
		const cutoff30d = new Date(Date.now() - 30 * 86_400_000);
		const agg = await withTenantReadCtx(ORG_A, (tx) =>
			aggregateNetInventoryConsumption(tx, ORG_A, { primaryCutoffDate: cutoff30d }),
		);
		assert.equal(agg.primaryByItemId.get(ITEM_OLD_REV), 3);
	});

	it("4. storno rejects unknown ID/name with 404 (no phantom item), skips quarantine/expired/recalled on fallback, and detects idempotency conflict (409)", async () => {
		const missingId = fixtureUuid(NS, 250);
		const notFoundIdRes = await app.inject({
			method: "POST",
			url: "/test-storno",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { items: [{ inventoryItemId: missingId, quantity: 1 }] },
		});
		assert.equal(notFoundIdRes.statusCode, 404, notFoundIdRes.body);
		assert.equal(notFoundIdRes.json<{ error?: string }>().error, "InventoryItemNotMatched");

		const notFoundNameRes = await app.inject({
			method: "POST",
			url: "/test-storno",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { items: [{ name: "Опечатка Фантомного Материала 563", quantity: 1 }] },
		});
		assert.equal(notFoundNameRes.statusCode, 404, notFoundNameRes.body);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const allItems = await tx.select({ name: inventoryItems.name }).from(inventoryItems).where(eq(inventoryItems.organizationId, ORG_A));
			assert.equal(allItems.some((i) => i.name.includes("Сторнированный") || i.name.includes("Опечатка Фантомного")), false);
		});

		// Fallback restoration must NOT place returned unit into quarantine, expired, or recalled batches
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const [fbItem] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_STORNO_FB)).limit(1);
			assert.ok(fbItem);
			await restoreStockAndBatchesForMaterial(tx, {
				organizationId: ORG_A,
				targetItem: fbItem,
				material: { inventoryItemId: ITEM_STORNO_FB, name: fbItem.name, quantity: 1 },
				safeVisitId: null,
				effectiveUserId: OWNER_A,
				preferredBatchesByItem: new Map(),
				prelockedMap: new Map([[ITEM_STORNO_FB, fbItem]]),
			});
			const fbBatches = await tx.select().from(stockBatches).where(and(eq(stockBatches.organizationId, ORG_A), eq(stockBatches.inventoryItemId, ITEM_STORNO_FB)));
			assert.equal(Number(fbBatches.find((b) => b.id === BATCH_QUARANTINE)?.remainingQty), 2);
			assert.equal(Number(fbBatches.find((b) => b.id === BATCH_EXPIRED)?.remainingQty), 2);
			assert.equal(Number(fbBatches.find((b) => b.id === BATCH_RECALLED)?.remainingQty), 2);
			const freshActive = fbBatches.filter((b) => b.status === "active");
			assert.equal(freshActive.length, 1);
			assert.equal(Number(freshActive[0]?.remainingQty), 1);
		});

		// First verify same-payload replay through HTTP (idempotencyPlugin cache), then exercise handler-level
		// PG18 replay/conflict directly via executor so we test executeStornoMaterialsTx instead of HTTP cache.
		const idemKey = generateUuidV7();
		const firstStorno = await app.inject({
			method: "POST",
			url: "/test-storno",
			headers: { ...headersA, "idempotency-key": idemKey },
			payload: { visitId: VISIT_STORNO_1, items: [{ inventoryItemId: ITEM_STORNO_OK, quantity: 1 }] },
		});
		assert.equal(firstStorno.statusCode, 200, firstStorno.body);

		const sameReplay = await app.inject({
			method: "POST",
			url: "/test-storno",
			headers: { ...headersA, "idempotency-key": idemKey },
			payload: { visitId: VISIT_STORNO_1, items: [{ inventoryItemId: ITEM_STORNO_OK, quantity: 1 }] },
		});
		assert.equal(sameReplay.statusCode, 200, sameReplay.body);
		assert.equal(sameReplay.json<{ stornoCount: number }>().stornoCount, 1);

		const directReplayApp = createTenantTestApp();
		directReplayApp.post("/direct-storno", async (request, reply) =>
			handleStornoRequest(ORG_A, request.body, request, reply),
		);
		await directReplayApp.ready();
		try {
			const directSame = await directReplayApp.inject({
				method: "POST",
				url: "/direct-storno",
				headers: { ...headersA, "idempotency-key": idemKey },
				payload: { visitId: VISIT_STORNO_1, items: [{ inventoryItemId: ITEM_STORNO_OK, quantity: 1 }] },
			});
			assert.equal(directSame.statusCode, 200, directSame.body);
			const directBody = directSame.json<{ alreadyProcessed: boolean; restoredItems: Array<{ inventoryItemId: string; quantityRestored: number }> }>();
			assert.equal(directBody.alreadyProcessed, true);
			assert.equal(directBody.restoredItems.length, 1);
			assert.equal(directBody.restoredItems[0]?.quantityRestored, 1);

			const conflictVisitReplay = await directReplayApp.inject({
				method: "POST",
				url: "/direct-storno",
				headers: { ...headersA, "idempotency-key": idemKey },
				payload: { visitId: VISIT_STORNO_2, items: [{ inventoryItemId: ITEM_STORNO_OK, quantity: 1 }] },
			});
			assert.equal(conflictVisitReplay.statusCode, 409, conflictVisitReplay.body);
			assert.equal(conflictVisitReplay.json<{ error?: string }>().error, "IdempotencyKeyConflict");

			const conflictQtyReplay = await directReplayApp.inject({
				method: "POST",
				url: "/direct-storno",
				headers: { ...headersA, "idempotency-key": idemKey },
				payload: { visitId: VISIT_STORNO_1, items: [{ inventoryItemId: ITEM_STORNO_OK, quantity: 2 }] },
			});
			assert.equal(conflictQtyReplay.statusCode, 409, conflictQtyReplay.body);
			assert.equal(conflictQtyReplay.json<{ error?: string }>().error, "IdempotencyKeyConflict");
		} finally {
			await directReplayApp.close();
		}
	});

	it("5. writeOffBatchDeduction enforces .max(500), rejects non-UUID Idempotency-Key as visitId, and returns 404 for foreign clinicId", async () => {
		const bigItemsRes = await app.inject({
			method: "POST",
			url: "/api/inventory/shift-batch-deduct",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { items: [{ itemId: ITEM_STORNO_OK, qty: 501 }] },
		});
		assert.equal(bigItemsRes.statusCode, 400, bigItemsRes.body);

		const bigCarpulesRes = await app.inject({
			method: "POST",
			url: "/api/inventory/quick-writeoff-carpules",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { carpulesCount: 999 },
		});
		assert.equal(bigCarpulesRes.statusCode, 400, bigCarpulesRes.body);

		const nonUuidKeyRes = await app.inject({
			method: "POST",
			url: "/api/inventory/shift-batch-deduct",
			headers: { ...headersA, "idempotency-key": "not-a-uuid-key-563" },
			payload: { services: [{ serviceId: SVC_BOND, quantity: 1 }] },
		});
		assert.equal(nonUuidKeyRes.statusCode, 400, nonUuidKeyRes.body);

		const foreignClinicRes = await app.inject({
			method: "POST",
			url: "/api/inventory/quick-writeoff-surgery",
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: { clinicId: CLINIC_B1, category: "extraction" },
		});
		assert.equal(foreignClinicRes.statusCode, 404, foreignClinicRes.body);
		assert.equal(foreignClinicRes.json<{ error?: string }>().error, "ClinicNotFound");
	});

	it("6. acceptance-waybill returns 409 WaybillIdempotencyConflict on orphan replay and computes Weighted Moving Average unitCostKopecks", async () => {
		const orphanKey = generateUuidV7();
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_A,
				itemId: ITEM_WMA,
				inventoryItemId: ITEM_WMA,
				transactionType: "receipt",
				qty: "1",
				quantityChanged: "1",
				unitCostKopecks: 1_000n,
				metadata: {
					idempotencyKey: orphanKey,
					waybillNumber: "WB-ORPHAN-563",
					supplierName: "ООО Сирота 563",
				},
			});
		});

		const orphanReplayRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				waybillNumber: "WB-ORPHAN-563-NEW",
				supplierName: "ООО Сирота 563",
				receiptDate: TODAY,
				idempotencyKey: orphanKey,
				items: [{ inventoryItemId: ITEM_WMA, name: "Композит WMA Б563", quantity: 1, unitPriceKopecks: 1_000 }],
			},
		});
		assert.equal(orphanReplayRes.statusCode, 409, orphanReplayRes.body);
		assert.equal(orphanReplayRes.json<{ error?: string }>().error, "WaybillIdempotencyConflict");

		// WMA: 10 units @ 1000 kop + 10 units @ 2000 kop => card unitCostKopecks = 1500n (batch remains 2000n)
		const wmaRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				waybillNumber: "WB-WMA-563-1",
				supplierName: "ООО WMA 563",
				receiptDate: TODAY,
				items: [{ inventoryItemId: ITEM_WMA, name: "Композит WMA Б563", quantity: 10, unitPriceKopecks: 2_000, packageMultiplier: 1 }],
			},
		});
		assert.equal(wmaRes.statusCode, 201, wmaRes.body);
		const wmaBatchId = wmaRes.json<{ items: Array<{ batchId: string }> }>().items[0]!.batchId;

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_WMA)).limit(1);
			assert.equal(item?.unitCostKopecks, 1_500n);
			const [batch] = await tx.select().from(stockBatches).where(eq(stockBatches.id, wmaBatchId)).limit(1);
			assert.equal(batch?.purchasePricePerUnitKopecks, 2_000n);
		});

		// Free promo sample (0 kop) must NOT erase existing positive card unitCostKopecks (1500n)
		const promoRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: { ...headersA, "idempotency-key": generateUuidV7() },
			payload: {
				waybillNumber: "WB-WMA-563-PROMO",
				supplierName: "ООО WMA 563",
				receiptDate: TODAY,
				items: [{ inventoryItemId: ITEM_WMA, name: "Композит WMA Б563", quantity: 1, unitPriceKopecks: 0, packageMultiplier: 1 }],
			},
		});
		assert.equal(promoRes.statusCode, 201, promoRes.body);
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [itemAfterPromo] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_WMA)).limit(1);
			assert.equal(itemAfterPromo?.unitCostKopecks, 1_500n);
		});
	});
});
