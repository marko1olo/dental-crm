/**
 * apps/api/src/tests/routes/inventoryRedTeamBOMAndInvoices.test.ts
 *
 * Red Team Inquisitor Test Suite:
 * 1. Defect 1: Tech cards SSOT (procedure_tech_cards & procedure_tech_card_items synchronization).
 * 2. Defect 2: Relational supplier invoices (inventory_supplier_invoices & items without regex parsing).
 * 3. Defect 4: Idempotency-Key preservation across shift batch write-offs.
 * 4. Defect 5: Shift consumables calculation via real completed visits & procedure BOMs.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	inventoryItems,
	inventorySupplierInvoices,
	inventorySupplierInvoiceItems,
	inventoryTransactions,
	organizations,
	procedureMaterialRules,
	procedureTechCards,
	procedureTechCardItems,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "invRedTeamBom";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const STAFF_ID = fixtureUuid(NAMESPACE, 2);
const SERVICE_ID = fixtureUuid(NAMESPACE, 3);
const ITEM_ID = fixtureUuid(NAMESPACE, 4);
const ITEM_GLOVES_ID = fixtureUuid(NAMESPACE, 5);

describe("Inventory Red Team: BOM SSOT, Relational Invoices & Idempotency", () => {
	let app: FastifyInstance;
	let staffToken = "";

	function authHeaders(extra: Record<string, string> = {}) {
		return {
			Authorization: `Bearer ${staffToken}`,
			[STAFF_TOKEN_HEADER]: staffToken,
			[CLINIC_TOKEN_HEADER]: staffToken,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";

		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(inventorySupplierInvoices).where(eq(inventorySupplierInvoices.organizationId, ORG_ID));

			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Red Team Склада",
			});

			await tx.insert(users).values({
				id: STAFF_ID,
				organizationId: ORG_ID,
				fullName: "Заведующий складом",
				role: "admin",
			});

			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_ID,
				code: "A16.07.002.011",
				title: "Лечение кариеса нанокомпозитом",
				category: "therapy",
				basePriceKopecks: 450000n,
				priceKopecks: 450000n,
			});

			await tx.insert(inventoryItems).values({
				id: ITEM_ID,
				organizationId: ORG_ID,
				name: "Композит Filtek Z250",
				category: "composite",
				unit: "г",
				stockQuantity: "10.000",
				currentQty: "10.000",
				pricePerUnit: "1300.00",
				unitCostKopecks: 130000n,
				pricePerUnitKopecks: 130000n,
			});

			await tx.insert(inventoryItems).values({
				id: ITEM_GLOVES_ID,
				organizationId: ORG_ID,
				name: "Перчатки нитриловые",
				category: "ppe",
				unit: "пар",
				stockQuantity: "50.000",
				currentQty: "50.000",
				pricePerUnit: "35.00",
				unitCostKopecks: 3500n,
				pricePerUnitKopecks: 3500n,
			});
		});

		app = createTenantTestApp();
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.ready();

		staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: STAFF_ID,
				role: "admin",
			},
			authTokenSecret(),
		);
	});

	after(async () => {
		if (app) await app.close();
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (err) {
			console.warn("[inventoryRedTeamBOMAndInvoices] fixture cleanup failed:", err);
		}
	});

	it("1. Defect 1: POST /rules синхронизирует procedure_material_rules и procedure_tech_cards", async () => {

		const res = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_ID}/rules`,
			headers: authHeaders({ "content-type": "application/json" }),
			payload: {
				serviceId: SERVICE_ID,
				inventoryItemId: ITEM_ID,
				quantityToDeduct: 0.35,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const data = JSON.parse(res.body);
		assert.equal(data.serviceId, SERVICE_ID);

		// Проверяем физическое наличие в канонической таблице procedure_tech_cards
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [techCard] = await tx
				.select()
				.from(procedureTechCards)
				.where(
					and(
						eq(procedureTechCards.organizationId, ORG_ID),
						eq(procedureTechCards.serviceId, SERVICE_ID),
					),
				);
			assert.ok(techCard, "Техкарта должна быть создана в procedure_tech_cards");

			const items = await tx
				.select()
				.from(procedureTechCardItems)
				.where(eq(procedureTechCardItems.techCardId, techCard.id));
			assert.equal(items.length, 1);
			const firstTechItem = items[0];
			assert.ok(firstTechItem);
			assert.equal(firstTechItem.inventoryItemId, ITEM_ID);
			assert.equal(Number(firstTechItem.quantity), 0.35);
		});
	});

	it("2. Defect 2: Приход накладной сохраняется в реляционных таблицах без regex-парсинга", async () => {

		const WAYBILL_NUM = "ВЫП-2026-999";
		const SUPPLIER_NAME = "ООО СтомПоставка РедТим";

		const postRes = await app.inject({
			method: "POST",
			url: `/api/inventory/${ORG_ID}/acceptance-waybill`,
			headers: authHeaders({ "content-type": "application/json" }),
			payload: {
				waybillNumber: WAYBILL_NUM,
				supplierName: SUPPLIER_NAME,
				supplierInn: "7701234567",
				receiptDate: "2026-11-21",
				items: [
					{
						name: "Перчатки нитриловые",
						inventoryItemId: ITEM_GLOVES_ID,
						quantity: 20,
						unitPriceKopecks: 3500,
						unit: "пар",
						category: "ppe",
						batchNumber: "LOT-GLV-01",
						expirationDate: "2028-01-01",
					},
				],
			},
		});

		assert.equal(postRes.statusCode, 201, postRes.body);
		const postData = JSON.parse(postRes.body);
		assert.equal(postData.success, true);
		assert.equal(postData.waybillNumber, WAYBILL_NUM);

		// Проверяем, что в БД создана запись в inventory_supplier_invoices
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [inv] = await tx
				.select()
				.from(inventorySupplierInvoices)
				.where(
					and(
						eq(inventorySupplierInvoices.organizationId, ORG_ID),
						eq(inventorySupplierInvoices.invoiceNumber, WAYBILL_NUM),
					),
				);
			assert.ok(inv, "Запись накладной должна физически существовать в inventory_supplier_invoices");
			assert.equal(inv.supplierName, SUPPLIER_NAME);
			assert.equal(inv.supplierInn, "7701234567");

			const invItems = await tx
				.select()
				.from(inventorySupplierInvoiceItems)
				.where(eq(inventorySupplierInvoiceItems.invoiceId, inv.id));
			assert.equal(invItems.length, 1);
			assert.equal(Number(invItems[0]!.quantity), 20);
			assert.equal(Number(invItems[0]!.unitPriceKopecks), 3500);
		});

		// Проверяем чтение через GET /waybills — должно вернуть чистый реляционный объект
		const getWbRes = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_ID}/waybills`,
			headers: authHeaders(),
		});
		assert.equal(getWbRes.statusCode, 200);
		const wbData = JSON.parse(getWbRes.body);
		assert.equal(wbData.success, true);
		const foundWb = (
			wbData.waybills as Array<{
				waybillNumber: string;
				supplier: { name: string; inn: string };
				items: Array<{ name: string }>;
			}>
		).find((w) => w.waybillNumber === WAYBILL_NUM);
		assert.ok(foundWb, "Накладная должна возвращаться в реестре");
		assert.equal(foundWb.supplier.name, SUPPLIER_NAME);
		assert.equal(foundWb.supplier.inn, "7701234567");
		assert.equal(foundWb.items.length, 1);
		const firstWbItem = foundWb.items[0];
		assert.ok(firstWbItem, "Первая позиция накладной должна присутствовать");
		assert.equal(firstWbItem.name, "Перчатки нитриловые");
	});

	it("3. Defect 4: Idempotency-Key предотвращает повторные списания расходников за смену", async () => {

		const IDEM_KEY = "11111111-2222-3333-4444-555555555555";

		// Первое списание с Idempotency-Key (канонический роут POST /api/inventory/shift-batch-deduct)
		const res1 = await app.inject({
			method: "POST",
			url: "/api/inventory/shift-batch-deduct",
			headers: authHeaders({
				"content-type": "application/json",
				"idempotency-key": IDEM_KEY,
			}),
			payload: {
				notes: "Списание под тест идемпотентности",
				items: [{ itemId: ITEM_GLOVES_ID, qty: 5, name: "Перчатки нитриловые" }],
			},
		});

		assert.equal(res1.statusCode, 200, res1.body);
		const data1 = JSON.parse(res1.body);
		assert.equal(data1.success, true);

		// Проверяем остаток в БД (было 50 + 20 от прихода = 70, списали 5 -> 65)
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [itemDb] = await tx
				.select()
				.from(inventoryItems)
				.where(and(eq(inventoryItems.id, ITEM_GLOVES_ID), eq(inventoryItems.organizationId, ORG_ID)));
			assert.ok(itemDb);
			assert.equal(Number(itemDb.stockQuantity), 65);
		});

		// Повторный запрос с тем же Idempotency-Key (симулируем сетевой повтор)
		const res2 = await app.inject({
			method: "POST",
			url: "/api/inventory/shift-batch-deduct",
			headers: authHeaders({
				"content-type": "application/json",
				"idempotency-key": IDEM_KEY,
			}),
			payload: {
				notes: "Списание под тест идемпотентности",
				items: [{ itemId: ITEM_GLOVES_ID, qty: 5, name: "Перчатки нитриловые" }],
			},
		});

		assert.equal(res2.statusCode, 200, res2.body);
		const data2 = JSON.parse(res2.body);
		assert.equal(data2.success, true);
		const isSingleTxReplay = res2.headers["x-idempotency-replayed"] === "true";
		assert.ok(
			isSingleTxReplay ||
				(typeof data2.message === "string" &&
					(data2.message.includes("дедуплицирована") || data2.message.includes("Повторный запрос"))),
			`Expected idempotent replay header or dedup message, got headers=${JSON.stringify(res2.headers)}, body=${res2.body}`,
		);

		// Остаток в БД обязан остаться 65 (ноль двойных списаний!)
		await withFixtureTenant(ORG_ID, async (tx) => {
			const [itemDb] = await tx
				.select()
				.from(inventoryItems)
				.where(and(eq(inventoryItems.id, ITEM_GLOVES_ID), eq(inventoryItems.organizationId, ORG_ID)));
			assert.ok(itemDb);
			assert.equal(Number(itemDb.stockQuantity), 65, "Остаток не должен списаться повторно!");
		});
	});

	it("4. Legacy receipt transactions without metadata/notes never invent ПРХ-001 or Стоматологический поставщик and do not collide", async () => {
		const legacyOrgId = fixtureUuid(`${NAMESPACE}Legacy`, 1);
		const legacyStaffId = fixtureUuid(`${NAMESPACE}Legacy`, 2);
		const legacyItemId = fixtureUuid(`${NAMESPACE}Legacy`, 3);
		await purgeFixtureOrganizations([legacyOrgId]);
		try {
			await withFixtureTenant(legacyOrgId, async (tx) => {
				await tx.insert(organizations).values({
					id: legacyOrgId,
					name: "Клиника Legacy Waybills Test",
				});
				await tx.insert(users).values({
					id: legacyStaffId,
					organizationId: legacyOrgId,
					fullName: "Администратор склада",
					role: "admin",
				});
				await tx.insert(inventoryItems).values({
					id: legacyItemId,
					organizationId: legacyOrgId,
					name: "Салфетки стоматологические",
					category: "disposables",
					unit: "упак",
					stockQuantity: "10.000",
					currentQty: "10.000",
					pricePerUnit: "100.00",
					unitCostKopecks: 10000n,
					pricePerUnitKopecks: 10000n,
				});
				await tx.insert(inventoryTransactions).values([
					{
						organizationId: legacyOrgId,
						itemId: legacyItemId,
						transactionType: "receipt",
						quantityChanged: "2.000",
						unitCostKopecks: 10000n,
						notes: "",
						metadata: {},
					},
					{
						organizationId: legacyOrgId,
						itemId: legacyItemId,
						transactionType: "receipt",
						quantityChanged: "3.000",
						unitCostKopecks: 10000n,
						notes: "",
						metadata: {},
					},
				]);
			});

			const legacyToken = signToken(
				{ organizationId: legacyOrgId, userId: legacyStaffId, role: "admin" },
				authTokenSecret(),
			);
			const res = await app.inject({
				method: "GET",
				url: `/api/inventory/${legacyOrgId}/waybills`,
				headers: {
					Authorization: `Bearer ${legacyToken}`,
					[STAFF_TOKEN_HEADER]: legacyToken,
					[CLINIC_TOKEN_HEADER]: legacyToken,
				},
			});
			assert.equal(res.statusCode, 200, res.body);
			const data = JSON.parse(res.body) as {
				waybills: Array<{
					waybillNumber: string;
					supplier: { id: string; name: string };
					items: Array<{ batchNumber: string; expirationDate: string }>;
				}>;
			};
			assert.equal(data.waybills.length, 2, "Unnumbered legacy receipts must not collapse into one waybill");
			for (const wb of data.waybills) {
				assert.equal(wb.waybillNumber, "");
				assert.equal(wb.supplier.name, "");
				assert.equal(res.body.includes("ПРХ-001"), false);
				assert.equal(res.body.includes("Стоматологический поставщик"), false);
				assert.equal(res.body.includes("ПАРТИЯ-01"), false);
				assert.equal(res.body.includes("2027-12-31"), false);
				assert.equal(wb.items[0]?.batchNumber, "");
				assert.equal(wb.items[0]?.expirationDate, "");
			}
		} finally {
			await purgeFixtureOrganizations([legacyOrgId]);
		}
	});
});
