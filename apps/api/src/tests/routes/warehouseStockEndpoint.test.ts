import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { inventoryQuery } from "../../db/inventoryQuery.js";
import type { inventoryItems } from "../../db/schema/inventory.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * Red Team verification suite for canonical `/api/inventory` catalog & batch endpoints:
 * - GET /api/inventory/:organizationId (401 unauth, 403 cross-tenant, 200 own org)
 * - GET /api/inventory/current (session-scoped tenant isolation)
 * - GET /api/inventory/batches & GET /api/inventory/batches/expiring
 * - Deleted aliases (`/:orgId/items`, `/:orgId/batches`, old warehouse prefix) return 404.
 *
 * Uses signed clinic tokens via `createTenantTestApp()` instead of removed dev header bypasses.
 */

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function makeInventoryRow(
	overrides: Partial<typeof inventoryItems.$inferSelect> & {
		id: string;
		organizationId: string;
		name: string;
	},
): typeof inventoryItems.$inferSelect {
	const now = new Date("2026-12-01T10:00:00.000Z");
	return {
		category: "anesthesia",
		sku: null,
		unit: "carpule",
		packageMultiplier: "1",
		stockQuantity: "50",
		currentQty: "50",
		minQty: "5",
		criticalThreshold: "5",
		pricePerUnit: "0.00",
		pricePerUnitKopecks: 0n,
		unitCostKopecks: 0n,
		notes: null,
		lotNumber: null,
		expirationDate: null,
		barcode: null,
		isOverhead: false,
		createdAt: now,
		updatedAt: now,
		...overrides,
	};
}

describe("Inventory Endpoints SSOT & Tenant Isolation (/api/inventory)", () => {
	let app: FastifyInstance;
	let orgAHeaders: Record<string, string>;
	let orgBHeaders: Record<string, string>;

	beforeEach(async () => {
		const secret = authTokenSecret();
		orgAHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret),
		};
		orgBHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B }, secret),
		};

		mock.method(inventoryQuery, "getInventoryItems", async (orgId: string) => {
			if (orgId === ORG_A) {
				return [
					makeInventoryRow({
						id: "item-a-1",
						organizationId: ORG_A,
						name: "Анестетик Артикаин (Клиника А)",
						sku: "ART-01",
						category: "anesthesia",
						unit: "carpule",
						currentQty: "50",
						stockQuantity: "50",
					}),
				];
			}
			if (orgId === ORG_B) {
				return [
					makeInventoryRow({
						id: "item-b-1",
						organizationId: ORG_B,
						name: "Иглы карпульные (Клиника Б)",
						sku: "NDL-01",
						category: "consumables",
						unit: "pcs",
						currentQty: "100",
						stockQuantity: "100",
					}),
				];
			}
			return [];
		});

		mock.method(inventoryQuery, "getWarehouseLocationSummariesByItemIds", async () => new Map());

		mock.method(inventoryQuery, "getStockBatches", async (orgId: string) => {
			const now = new Date("2026-12-01T10:00:00.000Z");
			if (orgId === ORG_A) {
				return [
					{
						id: "batch-a-1",
						organizationId: ORG_A,
						inventoryItemId: "item-a-1",
						itemName: "Анестетик Артикаин (Клиника А)",
						itemCategory: "anesthesia",
						itemUnit: "carpule",
						warehouseId: null,
						batchNumber: "LOT-2026-A1",
						expirationDate: "2027-06-30",
						manufactureDate: null,
						initialQty: "50",
						remainingQty: "50",
						purchasePricePerUnit: null,
						status: "active",
						barcode: null,
						createdAt: now,
						updatedAt: now,
					},
				];
			}
			if (orgId === ORG_B) {
				return [
					{
						id: "batch-b-1",
						organizationId: ORG_B,
						inventoryItemId: "item-b-1",
						itemName: "Иглы карпульные (Клиника Б)",
						itemCategory: "consumables",
						itemUnit: "pcs",
						warehouseId: null,
						batchNumber: "LOT-2026-B1",
						expirationDate: "2027-12-31",
						manufactureDate: null,
						initialQty: "100",
						remainingQty: "100",
						purchasePricePerUnit: null,
						status: "active",
						barcode: null,
						createdAt: now,
						updatedAt: now,
					},
				];
			}
			return [];
		});

		mock.method(inventoryQuery, "getExpiringBatches", async (orgId: string) => {
			if (orgId === ORG_A) {
				return [
					{
						id: "batch-a-expiring",
						inventoryItemId: "item-a-1",
						itemName: "Анестетик Артикаин (Клиника А)",
						itemUnit: "carpule",
						batchNumber: "LOT-EXP-A",
						purchasePricePerUnit: null,
						expirationDate: "2026-11-01",
						remainingQty: "10",
						status: "active",
					},
				];
			}
			return [];
		});

		app = createTenantTestApp();
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await app.ready();
	});

	afterEach(async () => {
		await app.close();
		mock.restoreAll();
	});

	test("GET /api/inventory/:organizationId: отклоняет запрос без аутентификации (401)", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_A}`,
		});
		assert.equal(res.statusCode, 401);
	});

	test("GET /api/inventory/:organizationId: блокирует доступ к чужому складу (403)", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_B}`,
			headers: orgAHeaders,
		});
		assert.equal(res.statusCode, 403);
	});

	test("GET /api/inventory/:orgId отдаёт номенклатуру; удалённый алиас /:orgId/items возвращает 404", async () => {
		const resA = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_A}`,
			headers: orgAHeaders,
		});
		assert.equal(resA.statusCode, 200);
		const itemsA = resA.json<Array<{ id: string; name: string; organizationId: string }>>();
		assert.equal(itemsA.length, 1);
		assert.equal(itemsA[0]?.id, "item-a-1");
		assert.equal(itemsA[0]?.organizationId, ORG_A);

		const resAlias = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_A}/items`,
			headers: orgAHeaders,
		});
		assert.equal(resAlias.statusCode, 404);
	});

	test("GET /api/inventory/current: автоопределение orgId из подписанного токена изолирует номенклатуру", async () => {
		const resA = await app.inject({
			method: "GET",
			url: "/api/inventory/current",
			headers: orgAHeaders,
		});
		assert.equal(resA.statusCode, 200);
		const itemsA = resA.json<Array<{ id: string }>>();
		assert.equal(itemsA.length, 1);
		assert.equal(itemsA[0]?.id, "item-a-1");

		const resB = await app.inject({
			method: "GET",
			url: "/api/inventory/current",
			headers: orgBHeaders,
		});
		assert.equal(resB.statusCode, 200);
		const itemsB = resB.json<Array<{ id: string }>>();
		assert.equal(itemsB.length, 1);
		assert.equal(itemsB[0]?.id, "item-b-1");
	});

	test("GET /api/inventory/batches отдаёт партии через inventoryQuery; удалённый /:orgId/batches возвращает 404", async () => {
		const resParam = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_A}/batches`,
			headers: orgAHeaders,
		});
		assert.equal(resParam.statusCode, 404);

		const resAuto = await app.inject({
			method: "GET",
			url: "/api/inventory/batches",
			headers: orgAHeaders,
		});
		assert.equal(resAuto.statusCode, 200);
		const batchesAuto = resAuto.json<Array<{ id: string; batchNumber: string }>>();
		assert.equal(batchesAuto.length, 1);
		assert.equal(batchesAuto[0]?.id, "batch-a-1");
		assert.equal(batchesAuto[0]?.batchNumber, "LOT-2026-A1");
	});

	test("GET /api/inventory/batches/expiring: мониторинг сроков годности FEFO", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/inventory/batches/expiring?daysAhead=30",
			headers: orgAHeaders,
		});
		assert.equal(res.statusCode, 200);
		const expiring = res.json<Array<{ id: string; batchNumber: string }>>();
		assert.equal(expiring.length, 1);
		assert.equal(expiring[0]?.id, "batch-a-expiring");
		assert.equal(expiring[0]?.batchNumber, "LOT-EXP-A");
	});

	test("GET /api/inventory/stock: отклоняет не-UUID значение вместо organizationId (403)", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/inventory/stock",
			headers: orgAHeaders,
		});
		assert.equal(res.statusCode, 403);
	});
});
