import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidUuid } from "@dental/shared";
import { InventoryStockAdjustModal } from "../InventoryStockAdjustModal.js";
import { submitInventoryStockAdjustment } from "../operationsModules/useInventoryAdjustOperations.js";
import type { InventoryItem } from "../inventoryDataMappers.js";

const ITEM_A: InventoryItem = {
	id: "11111111-1111-4111-8111-111111111111",
	name: "Артикаин 4% карпула 1,7 мл",
	stockQuantity: 5,
	criticalThreshold: 10,
	unitCostRub: "120",
	unitCostKopecks: 12000,
	unit: "шт.",
};

const ITEM_B: InventoryItem = {
	id: "22222222-2222-4222-8222-222222222222",
	name: "Композит светоотверждаемый A2",
	stockQuantity: 2,
	criticalThreshold: 3,
	unitCostRub: "2400",
	unitCostKopecks: 240000,
	unit: "шпр.",
};

const ORG_ID = "00000000-0000-4000-8000-000000000001";
const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function jsonRes(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

describe("Warehouse storno & stock adjustment end-to-end (P1)", () => {
	it("storno mode calls POST /api/inventory/storno with UUID Idempotency-Key and NEVER calls PATCH stock", async () => {
		const calls: Array<{ url: string; method: string; idemKey: string | null; body: unknown }> = [];
		globalThis.fetch = async (input, init) => {
			const headers = new Headers(init?.headers);
			calls.push({
				url: String(input),
				method: init?.method ?? "GET",
				idemKey: headers.get("idempotency-key"),
				body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
			});
			return jsonRes({
				success: true,
				alreadyProcessed: false,
				stornoCount: 1,
				message: "Возвращено на склад",
			});
		};

		const result = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "storno",
			adjustAmount: "1.5",
			adjustReason: "Ошибочно списали дважды",
			getHeaders: (extra) => ({ Authorization: "Bearer staff-test-token", ...extra }),
		});

		assert.equal(result.ok, true);
		if (result.ok) {
			assert.equal(result.isDeficit, false);
			assert.equal(result.toastType, "success");
			assert.ok(result.toastMessage.includes("+1.5 шт."));
		}

		assert.equal(calls.length, 1);
		const req = calls[0];
		assert.ok(req);
		assert.ok(req.url.endsWith("/api/inventory/storno"), `Expected /api/inventory/storno, got ${req.url}`);
		assert.equal(req.method, "POST");
		assert.equal(req.url.includes("/stock"), false, "Storno must NEVER hit PATCH .../stock");
		assert.ok(req.idemKey && isValidUuid(req.idemKey), `Expected valid UUID Idempotency-Key, got ${req.idemKey}`);
		assert.deepEqual(req.body, {
			items: [{ inventoryItemId: ITEM_A.id, quantity: 1.5 }],
			reason: "Ошибочно списали дважды",
		});
	});

	it("storno defaults reason when blank and handles idempotent replay honestly", async () => {
		const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
		globalThis.fetch = async (input, init) => {
			calls.push({
				url: String(input),
				body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
			});
			return jsonRes({
				success: true,
				alreadyProcessed: true,
				stornoCount: 0,
				message: "Повторный запрос сторно дедуплицирован",
			});
		};

		const res = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "storno",
			adjustAmount: "2",
			adjustReason: "   ",
			getHeaders: (extra) => ({ ...extra }),
		});

		assert.equal(res.ok, true);
		if (res.ok) {
			assert.equal(res.alreadyProcessed, true);
			assert.equal(res.toastType, "info");
		}
		assert.equal(calls[0]?.body.reason, "Отмена ошибочного списания");
	});

	it("storno surfaces 409, 500, zero-count, and network failures without fake success or PATCH fallback", async () => {
		const methods: string[] = [];

		// 1) 409 Conflict
		globalThis.fetch = async (_input, init) => {
			methods.push(init?.method ?? "GET");
			return jsonRes({ error: "StornoAlreadyProcessed", message: "Списания по этому визиту уже были отменены ранее." }, 409);
		};
		const conflict = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "storno",
			adjustAmount: "2",
			getHeaders: () => ({}),
		});
		assert.equal(conflict.ok, false);
		if (!conflict.ok) assert.ok(conflict.errorMessage.includes("уже были отменены"));

		// 2) 500 Server Error (raw HTTP 500 / SQL must NOT leak)
		globalThis.fetch = async (_input, init) => {
			methods.push(init?.method ?? "GET");
			return jsonRes({ error: "StornoFailed", message: "SQLSTATE 22P02 HTTP 500" }, 500);
		};
		const serverErr = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "storno",
			adjustAmount: "2",
			getHeaders: () => ({}),
		});
		assert.equal(serverErr.ok, false);
		if (!serverErr.ok) {
			assert.equal(serverErr.errorMessage.includes("SQLSTATE"), false);
			assert.equal(serverErr.errorMessage.includes("HTTP 500"), false);
		}

		// 3) stornoCount === 0 without alreadyProcessed -> NOT success
		globalThis.fetch = async (_input, init) => {
			methods.push(init?.method ?? "GET");
			return jsonRes({ success: true, alreadyProcessed: false, stornoCount: 0 });
		};
		const emptyCount = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "storno",
			adjustAmount: "2",
			getHeaders: () => ({}),
		});
		assert.equal(emptyCount.ok, false);

		// 4) Network failure
		globalThis.fetch = async (_input, init) => {
			methods.push(init?.method ?? "GET");
			throw new Error("ECONNREFUSED");
		};
		const netErr = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "storno",
			adjustAmount: "2",
			getHeaders: () => ({}),
		});
		assert.equal(netErr.ok, false);
		if (!netErr.ok) assert.equal(netErr.errorMessage.includes("ECONNREFUSED"), false);

		assert.ok(methods.every((m) => m === "POST"), `Expected only POST calls, got ${methods.join(",")}`);
	});

	it("in and out modes call PATCH .../stock with signed adjustment, overdraft warning, and reject invalid input", async () => {
		const calls: Array<{ url: string; method: string; body: Record<string, unknown>; idemKey: string | null }> = [];
		globalThis.fetch = async (input, init) => {
			const headers = new Headers(init?.headers);
			calls.push({
				url: String(input),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {},
				idemKey: headers.get("idempotency-key"),
			});
			return jsonRes({ id: ITEM_B.id, stockQuantity: -3 });
		};

		for (const bad of ["", "0", "-4", "abc"]) {
			const res = await submitInventoryStockAdjustment({
				effectiveOrgId: ORG_ID,
				item: ITEM_B,
				adjustType: "storno",
				adjustAmount: bad,
				getHeaders: () => ({}),
			});
			assert.equal(res.ok, false, `Expected rejection for amount='${bad}'`);
		}
		assert.equal(calls.length, 0, "Invalid quantities must not issue any network request");

		const inRes = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_A,
			adjustType: "in",
			adjustAmount: "4",
			getHeaders: () => ({}),
		});
		assert.equal(inRes.ok, true);
		assert.equal(calls[0]?.method, "PATCH");
		assert.deepEqual(calls[0]?.body, { adjustment: 4, allowOverdraft: true });
		assert.ok(calls[0]?.idemKey && isValidUuid(calls[0].idemKey));

		const outRes = await submitInventoryStockAdjustment({
			effectiveOrgId: ORG_ID,
			item: ITEM_B,
			adjustType: "out",
			adjustAmount: "5",
			getHeaders: () => ({}),
		});
		assert.equal(outRes.ok, true);
		if (outRes.ok) {
			assert.equal(outRes.isDeficit, true);
			assert.equal(outRes.toastType, "warning");
		}
		assert.deepEqual(calls[1]?.body, { adjustment: -5, allowOverdraft: true });
	});

	it("InventoryStockAdjustModal renders storno toggle, positive result preview (5 + 3 = 8), reason input, and mobile picker", () => {
		const stornoHtml = renderToStaticMarkup(
			<InventoryStockAdjustModal
				adjustingItem={ITEM_A}
				onClose={() => {}}
				adjustType="storno"
				setAdjustType={() => {}}
				adjustAmount="3"
				setAdjustAmount={() => {}}
				adjustReason="Двойное списание"
				setAdjustReason={() => {}}
				onAdjustSubmit={() => {}}
				isAdjusting={false}
				availableItems={[ITEM_A, ITEM_B]}
				onSelectItem={() => {}}
			/>,
		);
		assert.ok(stornoHtml.includes("Приход"));
		assert.ok(stornoHtml.includes("Списание"));
		assert.ok(stornoHtml.includes("Сторно"));
		assert.ok(stornoHtml.includes("Сторно списания"));
		assert.ok(stornoHtml.includes("Вернуть на склад"));
		assert.ok(stornoHtml.includes("ошибочное списание"));
		assert.equal(
			stornoHtml.match(/Артикаин 4% карпула 1,7 мл/g)?.length,
			1,
			"Modal subtitle must not duplicate item name when select picker is shown",
		);
		assert.ok(stornoHtml.includes("8 шт."), "Storno of 3 on stock 5 must preview 8 (NOT 2!)");
		assert.equal(stornoHtml.includes("2 шт."), false);
		assert.ok(stornoHtml.includes('data-testid="input-storno-reason"'));
		assert.ok(stornoHtml.includes('data-testid="select-inventory-adjust-item"'));
		assert.equal(stornoHtml.includes("adjust-stock-overdraft-warning"), false);

		const outDeficitHtml = renderToStaticMarkup(
			<InventoryStockAdjustModal
				adjustingItem={ITEM_B}
				onClose={() => {}}
				adjustType="out"
				setAdjustType={() => {}}
				adjustAmount="5"
				setAdjustAmount={() => {}}
				onAdjustSubmit={() => {}}
				isAdjusting={false}
			/>,
		);
		assert.ok(outDeficitHtml.includes("-3 шпр."));
		assert.ok(outDeficitHtml.includes("adjust-stock-overdraft-warning"));
	});
});
