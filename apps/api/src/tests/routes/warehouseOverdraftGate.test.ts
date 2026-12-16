/**
 * apps/api/src/tests/routes/warehouseOverdraftGate.test.ts
 *
 * R17 N-1/N-2/K-2: гейт минусового остатка на складских ручных путях.
 *
 * Инварианты:
 * 1. Ручное списание в минус без явного allowOverdraft — отказ 409, остаток не тронут.
 * 2. Овердрафт — осознанное решение: явный флаг + роль со складскими полномочиями.
 *    Разрешённый овердрафт логируется (inventory_overdraft_allowed_by_explicit_flag).
 * 3. Клинические списания не блокируются (Мандат 8n): isClinicalOperation/visitId
 *    сохраняют мягкий овердрафт с транзакцией emergency_overdraft.
 * 4. Инвентаризация (batch-adjust) в минус без флага отклоняется целиком —
 *    атомарно, без частичных применений (K-2).
 * 5. Прямой fallback «увести остаток в минус при InsufficientStockError» удалён.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	inventoryItems,
	inventoryTransactions,
	organizations,
	users,
} from "../../db/schema.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "warehouseOverdraftGate";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const ADMIN_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 3);
const ITEM_FULL_ID = fixtureUuid(NAMESPACE, 4); // остаток 5 — ручные сценарии
const ITEM_INV_ID = fixtureUuid(NAMESPACE, 5); // остаток 3 — инвентаризация
const ITEM_EMPTY_ID = fixtureUuid(NAMESPACE, 6); // остаток 0 — клиника
const ITEM_MIXED_ID = fixtureUuid(NAMESPACE, 7); // остаток 2 — атомарность батча

function isDbDown(error: unknown): boolean {
	if (isDatabaseUnavailable(error)) return true;
	const cause = (error as { cause?: unknown })?.cause;
	if (cause && isDatabaseUnavailable(cause)) return true;
	const message = error instanceof Error ? error.message : String(error);
	return /ECONNREFUSED|connect|5432/i.test(message);
}

describe("Warehouse Overdraft Gate (R17 N-1/N-2/K-2)", () => {
	let app: FastifyInstance;
	let adminToken = "";
	let doctorToken = "";
	let databaseReady = true;

	function authHeaders(token: string, extra: Record<string, string> = {}) {
		return {
			Authorization: `Bearer ${token}`,
			[STAFF_TOKEN_HEADER]: token,
			[CLINIC_TOKEN_HEADER]: token,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";

		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (error) {
			if (!isDbDown(error)) throw error;
			databaseReady = false;
		}

		if (databaseReady) {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Клиника Гейта Овердрафта",
				});

				await tx.insert(users).values([
					{ id: ADMIN_ID, organizationId: ORG_ID, fullName: "Админ Склада", role: "admin" },
					{ id: DOCTOR_ID, organizationId: ORG_ID, fullName: "Врач без складских полномочий", role: "doctor" },
				]);

				await tx.insert(inventoryItems).values([
					{
						id: ITEM_FULL_ID,
						organizationId: ORG_ID,
						name: "Материал с остатком 5",
						category: "materials",
						unit: "шт",
						currentQty: "5.000",
						stockQuantity: "5.000",
						minQty: "1.000",
						criticalThreshold: "1.000",
						unitCostKopecks: 10000n,
					},
					{
						id: ITEM_INV_ID,
						organizationId: ORG_ID,
						name: "Материал для инвентаризации (3)",
						category: "materials",
						unit: "шт",
						currentQty: "3.000",
						stockQuantity: "3.000",
						minQty: "1.000",
						criticalThreshold: "1.000",
						unitCostKopecks: 10000n,
					},
					{
						id: ITEM_EMPTY_ID,
						organizationId: ORG_ID,
						name: "Композит при нуле",
						category: "composites",
						unit: "г",
						currentQty: "0.000",
						stockQuantity: "0.000",
						minQty: "1.000",
						criticalThreshold: "1.000",
						unitCostKopecks: 10000n,
					},
					{
						id: ITEM_MIXED_ID,
						organizationId: ORG_ID,
						name: "Материал для атомарности батча (2)",
						category: "materials",
						unit: "шт",
						currentQty: "2.000",
						stockQuantity: "2.000",
						minQty: "1.000",
						criticalThreshold: "1.000",
						unitCostKopecks: 10000n,
					},
				]);
			});

			adminToken = signToken(
				{ organizationId: ORG_ID, userId: ADMIN_ID, role: "admin" },
				authTokenSecret(),
			);
			doctorToken = signToken(
				{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" },
				authTokenSecret(),
			);

			app = createTenantTestApp();
			await app.register(inventoryRoutes, { prefix: "/api/warehouse" });
			await app.ready();
		}
	});

	after(async () => {
		await app?.close();
		if (!databaseReady) return;
		try {
			await purgeFixtureOrganizations([ORG_ID]);
		} catch (error) {
			if (!isDbDown(error)) throw error;
		}
	});

	async function stockOf(itemId: string): Promise<number | null> {
		return withTenantWriteCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select()
				.from(inventoryItems)
				.where(and(eq(inventoryItems.id, itemId), eq(inventoryItems.organizationId, ORG_ID)))
				.limit(1);
			return row ? Number(row.stockQuantity ?? 0) : null;
		});
	}

	async function hasEmergencyOverdraftTx(itemId: string): Promise<boolean> {
		return withTenantWriteCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select({ id: inventoryTransactions.id })
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.itemId, itemId),
						eq(inventoryTransactions.transactionType, "emergency_overdraft"),
					),
				)
				.limit(1);
			return Boolean(row);
		});
	}

	it("1. Ручное списание в минус без флага — 409 InsufficientStock, остаток не тронут", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "PATCH",
			url: `/api/warehouse/${ITEM_FULL_ID}/stock`,
			headers: authHeaders(adminToken, { "Content-Type": "application/json" }),
			payload: { adjustment: -10 },
		});

		assert.equal(res.statusCode, 409, "Без явного флага минусовой остаток запрещён");
		const body = res.json() as { error?: string; availableStock?: number; requiredStock?: number };
		assert.equal(body.error, "InsufficientStock");
		assert.equal(body.availableStock, 5);
		assert.equal(body.requiredStock, 10);
		assert.equal(await stockOf(ITEM_FULL_ID), 5, "Остаток не должен измениться");
		assert.equal(await hasEmergencyOverdraftTx(ITEM_FULL_ID), false, "Транзакции овердрафта быть не должно");
	});

	it("2. Овердрафт по явному флагу от роли с полномочиями — 200, минус зафиксирован транзакцией emergency_overdraft", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "PATCH",
			url: `/api/warehouse/${ITEM_FULL_ID}/stock`,
			headers: authHeaders(adminToken, { "Content-Type": "application/json" }),
			payload: { adjustment: -10, allowOverdraft: true, reason: "Осознанный овердрафт по акту" },
		});

		assert.equal(res.statusCode, 200);
		const body = res.json() as { isOverdraft?: boolean; stockQuantity?: string };
		assert.equal(body.isOverdraft, true);
		assert.equal(Number(body.stockQuantity), -5);
		assert.equal(await stockOf(ITEM_FULL_ID), -5);
		assert.equal(await hasEmergencyOverdraftTx(ITEM_FULL_ID), true, "Овердрафт обязан оставить след в журнале");
	});

	it("3. Флаг без складских полномочий (врач) — 409, остаток не тронут", async () => {
		if (!databaseReady) return;

		// Возвращаем остаток в 5 после теста 2 (было -5): приход +10
		const refill = await app.inject({
			method: "PATCH",
			url: `/api/warehouse/${ITEM_FULL_ID}/stock`,
			headers: authHeaders(adminToken, { "Content-Type": "application/json" }),
			payload: { adjustment: 10 },
		});
		assert.equal(refill.statusCode, 200);

		const res = await app.inject({
			method: "PATCH",
			url: `/api/warehouse/${ITEM_FULL_ID}/stock`,
			headers: authHeaders(doctorToken, { "Content-Type": "application/json" }),
			payload: { adjustment: -10, allowOverdraft: true },
		});

		assert.equal(res.statusCode, 409, "Врачу ручной овердрафт запрещён — складские полномочия у руководящих ролей");
		const body = res.json() as { error?: string };
		assert.equal(body.error, "InsufficientStock");
		assert.equal(await stockOf(ITEM_FULL_ID), 5, "Остаток не должен измениться");
	});

	it("4. Мандат 8n: клиническое списание при нулевом остатке — 200 с мягким овердрафтом", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "PATCH",
			url: `/api/warehouse/${ITEM_EMPTY_ID}/stock`,
			headers: authHeaders(doctorToken, { "Content-Type": "application/json" }),
			payload: { adjustment: -2, isClinicalOperation: true },
		});

		assert.equal(res.statusCode, 200, "Клиника не блокируется складским дефицитом (Мандат 8n)");
		const body = res.json() as { isOverdraft?: boolean; deficit?: number };
		assert.equal(body.isOverdraft, true);
		assert.equal(body.deficit, 2);
		assert.equal(await stockOf(ITEM_EMPTY_ID), -2);
		assert.equal(await hasEmergencyOverdraftTx(ITEM_EMPTY_ID), true);
	});

	it("5. Инвентаризация в минус без флага — 409, атомарно, без частичных применений (K-2)", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "POST",
			url: "/api/warehouse/stock/batch-adjust",
			headers: authHeaders(adminToken, { "Content-Type": "application/json" }),
			payload: {
				reason: "Инвентаризация АКТ-ИНВ-ГАТ",
				items: [
					{ itemId: ITEM_INV_ID, adjustment: -8 },
					{ itemId: ITEM_MIXED_ID, adjustment: -1 },
				],
			},
		});

		assert.equal(res.statusCode, 409, "Недостача больше остатка без флага отклоняет весь батч");
		const body = res.json() as { error?: string; itemIds?: string[] };
		assert.equal(body.error, "InsufficientStock");
		assert.deepEqual(body.itemIds, [ITEM_INV_ID]);
		assert.equal(await stockOf(ITEM_INV_ID), 3, "Дефицитная позиция не тронута");
		assert.equal(await stockOf(ITEM_MIXED_ID), 2, "Вторая позиция не применена частично (атомарность)");
	});

	it("6. Инвентаризация в минус по явному флагу от роли с полномочиями — 200", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "POST",
			url: "/api/warehouse/stock/batch-adjust",
			headers: authHeaders(adminToken, { "Content-Type": "application/json" }),
			payload: {
				reason: "Инвентаризация АКТ-ИНВ-ГАТ-2",
				allowOverdraft: true,
				items: [{ itemId: ITEM_INV_ID, adjustment: -8 }],
			},
		});

		assert.equal(res.statusCode, 200);
		assert.equal(await stockOf(ITEM_INV_ID), -5);
		assert.equal(await hasEmergencyOverdraftTx(ITEM_INV_ID), true);
	});

	it("7. Инвентаризация с флагом от врача — 403 OverdraftNotPermitted", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "POST",
			url: "/api/warehouse/stock/batch-adjust",
			headers: authHeaders(doctorToken, { "Content-Type": "application/json" }),
			payload: {
				reason: "Попытка врача",
				allowOverdraft: true,
				items: [{ itemId: ITEM_MIXED_ID, adjustment: -5 }],
			},
		});

		assert.equal(res.statusCode, 403);
		const body = res.json() as { error?: string };
		assert.equal(body.error, "OverdraftNotPermitted");
		assert.equal(await stockOf(ITEM_MIXED_ID), 2);
	});

	it("8. Списание в пределах остатка работает как раньше (гейт не мешает нормальным операциям)", async () => {
		if (!databaseReady) return;

		const res = await app.inject({
			method: "PATCH",
			url: `/api/warehouse/${ITEM_MIXED_ID}/stock`,
			headers: authHeaders(adminToken, { "Content-Type": "application/json" }),
			payload: { adjustment: -1 },
		});

		assert.equal(res.statusCode, 200);
		const body = res.json() as { isOverdraft?: boolean };
		assert.notEqual(body.isOverdraft, true, "Списание в пределах остатка — не овердрафт");
		assert.equal(await stockOf(ITEM_MIXED_ID), 1);
	});
});
