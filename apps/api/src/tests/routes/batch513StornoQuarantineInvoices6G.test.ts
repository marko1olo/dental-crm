import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { addCalendarMonthsYmd, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	inventoryItems,
	inventorySupplierInvoiceItems,
	inventorySupplierInvoices,
	inventoryTransactions,
	organizations,
	patients,
	stockBatches,
	users,
	visits,
} from "../../db/schema.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { resolveRestoredBatchStatus, restoreStockAndBatchesForMaterial } from "../../routes/inventory/storno/stornoBatchRestoration.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { fefoStockService } from "../../services/inventory/fefoStockService.js";
import {
	ensureInventoryItemForDeduction,
	InventoryItemNotFoundError,
} from "../../services/inventory/fefoModules/softOverdraftHandler.js";
import {
	resolveSaluteSpeechConfig,
	resolveYandexSpeechKitConfig,
	transcribeSaluteSpeech,
	transcribeYandexSpeechKit,
} from "../../speech/gateway/rfSttProviders.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch513Storno_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const STAFF_A = fixtureUuid(NS, 2);
const PATIENT_A = fixtureUuid(NS, 3);
const VISIT_QUARANTINE = fixtureUuid(NS, 4);
const VISIT_EXPIRED = fixtureUuid(NS, 5);
const VISIT_RECALLED = fixtureUuid(NS, 6);
const VISIT_DEPLETED_OK = fixtureUuid(NS, 7);
const VISIT_DEPLETED_PAST = fixtureUuid(NS, 8);
const ITEM_STORNO = fixtureUuid(NS, 10);
const ITEM_FALLBACK_Q = fixtureUuid(NS, 11);
const ITEM_PACK = fixtureUuid(NS, 12);
const ITEM_SOFT_ZERO = fixtureUuid(NS, 13);

const ORG_B = fixtureUuid(NS, 20);
const STAFF_B = fixtureUuid(NS, 21);
const ITEM_FOREIGN = fixtureUuid(NS, 22);

const BATCH_QUARANTINE = fixtureUuid(NS, 30);
const BATCH_EXPIRED = fixtureUuid(NS, 31);
const BATCH_RECALLED = fixtureUuid(NS, 32);
const BATCH_DEPLETED_OK = fixtureUuid(NS, 33);
const BATCH_DEPLETED_PAST = fixtureUuid(NS, 34);
const BATCH_FALLBACK_Q = fixtureUuid(NS, 35);

const ORG_LIMIT = fixtureUuid(NS, 40);
const STAFF_LIMIT = fixtureUuid(NS, 41);

const INV_OVERFLOW = fixtureUuid(NS, 50);

const MISSING_UUID = fixtureUuid(NS, 99);

describe("Batch513 (Audit34-RO #7, #9, #11): Storno quarantine, waybill 2-step limit, idempotency, 500 error masking, soft overdraft PK guard & RF STT model", () => {
	let app: FastifyInstance;
	let tokenA = "";
	let tokenB = "";
	let tokenLimit = "";

	const TODAY_MSK = getClinicTodayYmd("Europe/Moscow");
	const FUTURE_DATE = addCalendarMonthsYmd(TODAY_MSK, 12);
	const PAST_DATE = addCalendarMonthsYmd(TODAY_MSK, -2);

	function headers(token: string, extra: Record<string, string> = {}) {
		return {
			Authorization: `Bearer ${token}`,
			[STAFF_TOKEN_HEADER]: token,
			[CLINIC_TOKEN_HEADER]: token,
			"content-type": "application/json",
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_LIMIT]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Клиника Б513 А" });
			await tx.insert(users).values({
				id: STAFF_A,
				organizationId: ORG_A,
				fullName: "Врач Б513",
				role: "chief_doctor",
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент Б513",
			});
			await tx.insert(visits).values([
				{ id: VISIT_QUARANTINE, organizationId: ORG_A, patientId: PATIENT_A, status: "draft" },
				{ id: VISIT_EXPIRED, organizationId: ORG_A, patientId: PATIENT_A, status: "draft" },
				{ id: VISIT_RECALLED, organizationId: ORG_A, patientId: PATIENT_A, status: "draft" },
				{ id: VISIT_DEPLETED_OK, organizationId: ORG_A, patientId: PATIENT_A, status: "draft" },
				{ id: VISIT_DEPLETED_PAST, organizationId: ORG_A, patientId: PATIENT_A, status: "draft" },
			]);
			await tx.insert(inventoryItems).values([
				{
					id: ITEM_STORNO,
					organizationId: ORG_A,
					name: "Композит сторно Б513",
					unit: "шт",
					stockQuantity: "10",
					currentQty: "10",
					unitCostKopecks: 15_000n,
					pricePerUnitKopecks: 15_000n,
				},
				{
					id: ITEM_FALLBACK_Q,
					organizationId: ORG_A,
					name: "Цемент карантин Б513",
					unit: "шт",
					stockQuantity: "2",
					currentQty: "2",
					unitCostKopecks: 10_000n,
					pricePerUnitKopecks: 10_000n,
				},
				{
					id: ITEM_PACK,
					organizationId: ORG_A,
					name: "Пачка деления Б513",
					unit: "шт",
					stockQuantity: "0",
					currentQty: "0",
					unitCostKopecks: 0n,
					pricePerUnitKopecks: 0n,
				},
				{
					id: ITEM_SOFT_ZERO,
					organizationId: ORG_A,
					name: "Позиция нулевого остатка Б513",
					unit: "шт",
					stockQuantity: "0",
					currentQty: "0",
					unitCostKopecks: 5_000n,
					pricePerUnitKopecks: 5_000n,
				},
			]);
			await tx.insert(stockBatches).values([
				{
					id: BATCH_QUARANTINE,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO,
					batchNumber: "Q-01",
					expirationDate: FUTURE_DATE,
					initialQty: "5",
					remainingQty: "0",
					purchasePricePerUnitKopecks: 15_000n,
					status: "quarantine",
				},
				{
					id: BATCH_EXPIRED,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO,
					batchNumber: "EXP-01",
					expirationDate: PAST_DATE,
					initialQty: "5",
					remainingQty: "0",
					purchasePricePerUnitKopecks: 15_000n,
					status: "expired",
				},
				{
					id: BATCH_RECALLED,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO,
					batchNumber: "REC-01",
					expirationDate: FUTURE_DATE,
					initialQty: "5",
					remainingQty: "0",
					purchasePricePerUnitKopecks: 15_000n,
					status: "recalled",
				},
				{
					id: BATCH_DEPLETED_OK,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO,
					batchNumber: "DEP-OK",
					expirationDate: FUTURE_DATE,
					initialQty: "5",
					remainingQty: "0",
					purchasePricePerUnitKopecks: 15_000n,
					status: "depleted",
				},
				{
					id: BATCH_DEPLETED_PAST,
					organizationId: ORG_A,
					inventoryItemId: ITEM_STORNO,
					batchNumber: "DEP-PAST",
					expirationDate: PAST_DATE,
					initialQty: "5",
					remainingQty: "0",
					purchasePricePerUnitKopecks: 15_000n,
					status: "depleted",
				},
				{
					id: BATCH_FALLBACK_Q,
					organizationId: ORG_A,
					inventoryItemId: ITEM_FALLBACK_Q,
					batchNumber: "FB-Q",
					expirationDate: FUTURE_DATE,
					initialQty: "4",
					remainingQty: "2",
					purchasePricePerUnitKopecks: 10_000n,
					status: "quarantine",
				},
			]);
			await tx.insert(inventoryTransactions).values([
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO,
					inventoryItemId: ITEM_STORNO,
					batchId: BATCH_QUARANTINE,
					visitId: VISIT_QUARANTINE,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 15_000n,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO,
					inventoryItemId: ITEM_STORNO,
					batchId: BATCH_EXPIRED,
					visitId: VISIT_EXPIRED,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 15_000n,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO,
					inventoryItemId: ITEM_STORNO,
					batchId: BATCH_RECALLED,
					visitId: VISIT_RECALLED,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 15_000n,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO,
					inventoryItemId: ITEM_STORNO,
					batchId: BATCH_DEPLETED_OK,
					visitId: VISIT_DEPLETED_OK,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 15_000n,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_STORNO,
					inventoryItemId: ITEM_STORNO,
					batchId: BATCH_DEPLETED_PAST,
					visitId: VISIT_DEPLETED_PAST,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
					unitCostKopecks: 15_000n,
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Клиника Б513 Б" });
			await tx.insert(users).values({
				id: STAFF_B,
				organizationId: ORG_B,
				fullName: "Врач Б513 Б",
				role: "chief_doctor",
			});
			await tx.insert(inventoryItems).values({
				id: ITEM_FOREIGN,
				organizationId: ORG_B,
				name: "Чужой материал Б513",
				unit: "шт",
				stockQuantity: "10",
				currentQty: "10",
				unitCostKopecks: 1_000n,
				pricePerUnitKopecks: 1_000n,
			});
		});

		await withFixtureTenant(ORG_LIMIT, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_LIMIT, name: "Клиника Лимита Б513" });
			await tx.insert(users).values({
				id: STAFF_LIMIT,
				organizationId: ORG_LIMIT,
				fullName: "Завсклад Лимита Б513",
				role: "chief_doctor",
			});
			const baseMs = Date.parse("2026-12-01T10:00:00.000Z");
			for (let invIdx = 0; invIdx < 12; invIdx++) {
				const invoiceId = fixtureUuid(NS, 100 + invIdx);
				const itemsCount = 20; // 12 * 20 = 240 joined rows > old LIMIT 200
				const unitPrice = 1_000n;
				const totalKop = BigInt(itemsCount) * unitPrice;
				await tx.insert(inventorySupplierInvoices).values({
					id: invoiceId,
					organizationId: ORG_LIMIT,
					invoiceNumber: `WB-LIM-${String(invIdx + 1).padStart(2, "0")}`,
					supplierName: "ООО Поставщик Лимит",
					invoiceDate: "2026-12-01",
					status: "posted",
					totalAmountKopecks: totalKop,
					vatAmountKopecks: 0n,
					createdAt: new Date(baseMs + invIdx * 60_000),
				});
				const itemRows = Array.from({ length: itemsCount }, (_, j) => ({
					invoiceId,
					itemName: `Позиция ${invIdx + 1}-${j + 1}`,
					unit: "шт",
					quantity: "1.0000",
					unitPriceKopecks: unitPrice,
					vatRate: 0,
					lineTotalKopecks: unitPrice,
				}));
				await tx.insert(inventorySupplierInvoiceItems).values(itemRows);
			}
		});

		app = createTenantTestApp();
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.ready();

		tokenA = signToken({ organizationId: ORG_A, userId: STAFF_A, role: "chief_doctor" }, authTokenSecret());
		tokenB = signToken({ organizationId: ORG_B, userId: STAFF_B, role: "chief_doctor" }, authTokenSecret());
		tokenLimit = signToken({ organizationId: ORG_LIMIT, userId: STAFF_LIMIT, role: "chief_doctor" }, authTokenSecret());
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_LIMIT]);
	});

	it("1. resolveRestoredBatchStatus preserves quarantine/expired/recalled and respects clinicTimezone", () => {
		const tzNow = new Date("2026-12-31T15:00:00.000Z"); // 2026-12-31 18:00 MSK, 2027-01-01 01:00 VLAT
		assert.equal(resolveRestoredBatchStatus({ status: "quarantine", expirationDate: "2029-01-01" }, 2, "Europe/Moscow", tzNow), "quarantine");
		assert.equal(resolveRestoredBatchStatus({ status: "expired", expirationDate: "2029-01-01" }, 2, "Europe/Moscow", tzNow), "expired");
		assert.equal(resolveRestoredBatchStatus({ status: "recalled", expirationDate: "2029-01-01" }, 2, "Europe/Moscow", tzNow), "recalled");
		assert.equal(resolveRestoredBatchStatus({ status: "depleted", expirationDate: "2026-12-31" }, 2, "Europe/Moscow", tzNow), "active");
		assert.equal(resolveRestoredBatchStatus({ status: "depleted", expirationDate: "2026-12-31" }, 2, "Asia/Vladivostok", tzNow), "expired");
		assert.equal(resolveRestoredBatchStatus({ status: "depleted", expirationDate: "2029-01-01" }, 0, "Europe/Moscow", tzNow), "depleted");
	});

	it("2. Storno never resurrects quarantine/expired/recalled batches in PG18 (preferred + fallback paths)", async () => {
		for (const visitId of [VISIT_QUARANTINE, VISIT_EXPIRED, VISIT_RECALLED, VISIT_DEPLETED_OK, VISIT_DEPLETED_PAST]) {
			const res = await app.inject({
				method: "POST",
				url: "/api/inventory/storno",
				headers: headers(tokenA, { "Idempotency-Key": generateUuidV7() }),
				payload: { visitId, reason: "Проверка статуса партии Б513" },
			});
			assert.equal(res.statusCode, 200, `${visitId}: ${res.body}`);
		}

		await withFixtureTenant(ORG_A, async (tx) => {
			const [fbItem] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_FALLBACK_Q)).limit(1);
			assert.ok(fbItem);
			await restoreStockAndBatchesForMaterial(tx, {
				organizationId: ORG_A,
				targetItem: fbItem,
				material: { inventoryItemId: ITEM_FALLBACK_Q, name: fbItem.name, quantity: 1 },
				safeVisitId: null,
				effectiveUserId: STAFF_A,
				preferredBatchesByItem: new Map(),
				prelockedMap: new Map([[ITEM_FALLBACK_Q, fbItem]]),
			});

			const batches = await tx.select().from(stockBatches).where(eq(stockBatches.organizationId, ORG_A));
			const byId = new Map(batches.map((b) => [b.id, b]));
			assert.equal(byId.get(BATCH_QUARANTINE)?.status, "quarantine");
			assert.equal(Number(byId.get(BATCH_QUARANTINE)?.remainingQty), 2);
			assert.equal(byId.get(BATCH_EXPIRED)?.status, "expired");
			assert.equal(Number(byId.get(BATCH_EXPIRED)?.remainingQty), 2);
			assert.equal(byId.get(BATCH_RECALLED)?.status, "recalled");
			assert.equal(Number(byId.get(BATCH_RECALLED)?.remainingQty), 2);
			assert.equal(byId.get(BATCH_DEPLETED_OK)?.status, "active");
			assert.equal(Number(byId.get(BATCH_DEPLETED_OK)?.remainingQty), 2);
			assert.equal(byId.get(BATCH_DEPLETED_PAST)?.status, "expired");
			assert.equal(Number(byId.get(BATCH_DEPLETED_PAST)?.remainingQty), 2);
			assert.equal(byId.get(BATCH_FALLBACK_Q)?.status, "quarantine");
			assert.equal(Number(byId.get(BATCH_FALLBACK_Q)?.remainingQty), 2);
			const fallbackRestoredBatches = batches.filter(
				(b) => b.inventoryItemId === ITEM_FALLBACK_Q && b.id !== BATCH_FALLBACK_Q,
			);
			assert.equal(fallbackRestoredBatches.length, 1);
			assert.equal(fallbackRestoredBatches[0]?.status, "active");
			assert.equal(Number(fallbackRestoredBatches[0]?.remainingQty), 1);
		});
	});

	it("3. GET /waybills uses 2-step loading so 12 invoices x 20 items (240 joined rows) never truncate items or totals", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_LIMIT}/waybills`,
			headers: headers(tokenLimit),
		});
		assert.equal(res.statusCode, 200, res.body);
		const json = res.json<{
			total: number;
			waybills: Array<{
				waybillNumber: string;
				items: Array<unknown>;
				totals: { totalPositions: number; totalQuantity: number; totalCostKopecks: number };
			}>;
		}>();
		assert.equal(json.total, 12);
		assert.equal(json.waybills.length, 12);
		assert.equal(json.waybills[0]?.waybillNumber, "WB-LIM-12");
		assert.equal(json.waybills[11]?.waybillNumber, "WB-LIM-01");
		for (const wb of json.waybills) {
			assert.equal(wb.items.length, 20, `${wb.waybillNumber} must keep all 20 items`);
			assert.equal(wb.totals.totalPositions, 20);
			assert.equal(wb.totals.totalQuantity, 20);
			assert.equal(wb.totals.totalCostKopecks, 20_000);
		}
	});

	it("4. acceptance-waybill replays body idempotencyKey/clientMutationId, preserves pack division remainder, and returns 500 without raw error leaks", async () => {
		const bodyKey = generateUuidV7();
		const firstRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: headers(tokenA),
			payload: {
				waybillNumber: "WB-B513-PACK-1",
				supplierName: "ООО Пакет Б513",
				receiptDate: TODAY_MSK,
				idempotencyKey: bodyKey,
				items: [
					{
						inventoryItemId: ITEM_PACK,
						name: "Пачка деления Б513",
						unit: "упак",
						packageMultiplier: 3,
						quantity: 1,
						unitPriceKopecks: 100,
						vatRate: 0,
					},
				],
			},
		});
		assert.equal(firstRes.statusCode, 201, firstRes.body);
		const firstJson = firstRes.json<{
			items: Array<{ packRoundingRemainderKopecks: number; batchId: string }>;
		}>();
		assert.equal(firstJson.items[0]?.packRoundingRemainderKopecks, 1);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [batch] = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.id, firstJson.items[0]!.batchId))
				.limit(1);
			assert.equal(batch?.purchasePricePerUnitKopecks, 33n);

			const [txRow] = await tx
				.select()
				.from(inventoryTransactions)
				.where(eq(inventoryTransactions.batchId, firstJson.items[0]!.batchId))
				.limit(1);
			assert.equal(txRow?.metadata?.packRoundingRemainderKopecks, "1");
			assert.equal(txRow?.metadata?.lineSubtotalKopecks, "100");
		});

		// 4a. HTTP replay with identical body.idempotencyKey does not double-receive stock
		const httpReplayRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: headers(tokenA),
			payload: {
				waybillNumber: "WB-B513-PACK-1",
				supplierName: "ООО Пакет Б513",
				receiptDate: TODAY_MSK,
				idempotencyKey: bodyKey,
				items: [
					{
						inventoryItemId: ITEM_PACK,
						name: "Пачка деления Б513",
						unit: "упак",
						packageMultiplier: 3,
						quantity: 1,
						unitPriceKopecks: 100,
						vatRate: 0,
					},
				],
			},
		});
		assert.equal(httpReplayRes.statusCode, 201, httpReplayRes.body);

		// 4b. HTTP mismatched payload reusing body.clientMutationId is blocked by idempotencyPlugin with 409 Conflict
		const conflictReplayRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: headers(tokenA),
			payload: {
				waybillNumber: "WB-B513-PACK-DIFF",
				supplierName: "ООО Другой Поставщик",
				receiptDate: TODAY_MSK,
				clientMutationId: bodyKey,
				items: [
					{
						inventoryItemId: ITEM_PACK,
						name: "Пачка деления Б513",
						unit: "упак",
						packageMultiplier: 3,
						quantity: 1,
						unitPriceKopecks: 100,
						vatRate: 0,
					},
				],
			},
		});
		assert.equal(conflictReplayRes.statusCode, 409, conflictReplayRes.body);

		// 4c. Fresh HTTP Idempotency-Key header + reused body.clientMutationId exercises handler-level PG18 replay guard
		const replayRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: headers(tokenA, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				waybillNumber: "WB-B513-PACK-DIFF",
				supplierName: "ООО Другой Поставщик",
				receiptDate: TODAY_MSK,
				clientMutationId: bodyKey,
				items: [
					{
						inventoryItemId: ITEM_PACK,
						name: "Пачка деления Б513",
						unit: "упак",
						packageMultiplier: 3,
						quantity: 1,
						unitPriceKopecks: 100,
						vatRate: 0,
					},
				],
			},
		});
		assert.equal(replayRes.statusCode, 201, replayRes.body);
		const replayJson = replayRes.json<{ alreadyProcessed: boolean; waybillNumber: string; totalCostKopecks: number }>();
		assert.equal(replayJson.alreadyProcessed, true);
		assert.equal(replayJson.waybillNumber, "WB-B513-PACK-1");
		assert.equal(replayJson.totalCostKopecks, 100);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, ITEM_PACK)).limit(1);
			assert.equal(Number(item?.stockQuantity), 3, "Replay must not double-receive stock");
		});

		// DB overflow error returns 500 with friendly RU message (no raw error.message)
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(inventorySupplierInvoices).values({
				id: INV_OVERFLOW,
				organizationId: ORG_A,
				invoiceNumber: "WB-B513-OVF",
				supplierName: "ООО Оверфлоу",
				invoiceDate: TODAY_MSK,
				status: "posted",
				totalAmountKopecks: 9_007_199_254_740_999n,
				vatAmountKopecks: 0n,
			});
		});
		const ovfRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: headers(tokenA, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				waybillNumber: "WB-B513-OVF",
				supplierName: "ООО Оверфлоу",
				receiptDate: TODAY_MSK,
				items: [{ name: "Тест оверфлоу", quantity: 1, unitPriceKopecks: 100 }],
			},
		});
		assert.equal(ovfRes.statusCode, 500, ovfRes.body);
		assert.equal(/out of safe integer range/i.test(ovfRes.body), false);
		assert.match(ovfRes.body, /Не удалось оприходовать накладную/);

		// Malformed UUID syntax (22P02) returns 400 friendly RU without raw PG text
		const badUuidRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_A}/acceptance-waybill`,
			headers: headers(tokenA, { "Idempotency-Key": generateUuidV7() }),
			payload: {
				waybillNumber: "WB-B513-BADUUID",
				supplierName: "ООО Тест UUID",
				receiptDate: TODAY_MSK,
				warehouseId: "not-a-valid-uuid",
				items: [{ name: "Тест UUID", quantity: 1, unitPriceKopecks: 100 }],
			},
		});
		assert.equal(badUuidRes.statusCode, 400, badUuidRes.body);
		assert.equal(/invalid input syntax/i.test(badUuidRes.body), false);
		assert.match(badUuidRes.body, /некорректный формат/);
	});

	it("5. ensureInventoryItemForDeduction rejects foreign/missing PK without creating phantom cards while preserving Soft Negative Stock", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			await assert.rejects(
				() => ensureInventoryItemForDeduction(tx, ORG_A, ITEM_FOREIGN),
				(err: unknown) => err instanceof InventoryItemNotFoundError && err.statusCode === 404,
			);
			await assert.rejects(
				() => ensureInventoryItemForDeduction(tx, ORG_A, MISSING_UUID),
				(err: unknown) => err instanceof InventoryItemNotFoundError && err.statusCode === 404,
			);
			await assert.rejects(
				() => ensureInventoryItemForDeduction(tx, ORG_A, "not-a-uuid"),
				(err: unknown) => err instanceof InventoryItemNotFoundError && err.statusCode === 404,
			);

			const orgAItems = await tx
				.select({ id: inventoryItems.id, name: inventoryItems.name })
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, ORG_A));
			assert.equal(orgAItems.some((i) => i.name.startsWith("Материал ")), false);
			assert.equal(orgAItems.some((i) => i.id === MISSING_UUID), false);

			// Existing org item with 0 stock still supports Soft Negative Stock
			const deducted = await fefoStockService.deductFefo(tx, {
				organizationId: ORG_A,
				inventoryItemId: ITEM_SOFT_ZERO,
				requiredQty: 2,
				allowOverdraft: true,
			});
			assert.equal(deducted.isNegativeStock, true);
			assert.equal(deducted.deficitQty, 2);
		});

		// Foreign org item stays untouched
		await withFixtureTenant(ORG_B, async (tx) => {
			const [foreignRow] = await tx
				.select({ stockQuantity: inventoryItems.stockQuantity })
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, ORG_B), eq(inventoryItems.id, ITEM_FOREIGN)))
				.limit(1);
			assert.equal(Number(foreignRow?.stockQuantity), 10);
		});
		assert.ok(tokenB);
	});

	it("6. rfSttProviders reads configured/response model instead of hardcoded speechkit-v1 / salutespeech-v1", async () => {
		const prevEnv = {
			YANDEX_SPEECHKIT_API_KEY: process.env.YANDEX_SPEECHKIT_API_KEY,
			YANDEX_SPEECHKIT_MODEL: process.env.YANDEX_SPEECHKIT_MODEL,
			SALUTESPEECH_ACCESS_TOKEN: process.env.SALUTESPEECH_ACCESS_TOKEN,
			SALUTESPEECH_MODEL: process.env.SALUTESPEECH_MODEL,
		};
		const prevFetch = globalThis.fetch;

		try {
			process.env.YANDEX_SPEECHKIT_API_KEY = "synthetic-yandex-key";
			process.env.YANDEX_SPEECHKIT_MODEL = "general:rc";
			process.env.SALUTESPEECH_ACCESS_TOKEN = "synthetic-salute-token";
			process.env.SALUTESPEECH_MODEL = "general";

			assert.equal(resolveYandexSpeechKitConfig()?.model, "general:rc");
			assert.equal(resolveSaluteSpeechConfig()?.model, "general");

			let callCount = 0;
			globalThis.fetch = async () => {
				callCount++;
				if (callCount === 1) {
					return new Response(JSON.stringify({ result: "Тест Яндекс", modelVersion: "yc-asr-2026" }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}
				if (callCount === 2) {
					return new Response(JSON.stringify({ result: ["Тест", "Сбер"] }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				}
				return new Response(JSON.stringify({ result: "Без модели", model: "salute-custom-v2" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			};

			const ycRes = await transcribeYandexSpeechKit({
				audio: Buffer.from("fake-audio"),
				mimeType: "audio/ogg;codecs=opus",
				language: "ru-RU",
			});
			assert.equal(ycRes.text, "Тест Яндекс");
			assert.equal(ycRes.model, "yc-asr-2026");

			const saluteFallbackEnv = await transcribeSaluteSpeech({
				audio: Buffer.from("fake-audio"),
				mimeType: "audio/ogg;codecs=opus",
			});
			assert.equal(saluteFallbackEnv.text, "Тест Сбер");
			assert.equal(saluteFallbackEnv.model, "general");

			const saluteResponseModel = await transcribeSaluteSpeech({
				audio: Buffer.from("fake-audio"),
				mimeType: "audio/ogg;codecs=opus",
			});
			assert.equal(saluteResponseModel.model, "salute-custom-v2");
		} finally {
			globalThis.fetch = prevFetch;
			for (const [k, v] of Object.entries(prevEnv)) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
		}
	});
});
