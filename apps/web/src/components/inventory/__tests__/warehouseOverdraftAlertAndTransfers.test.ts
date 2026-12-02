import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateAutoVisitConsumables,
	performAutoVisitBomDeduction,
} from "../autoBomDeductionEngine.js";

describe("CLINICAL WAREHOUSE: Overdraft Alert & Transfers", () => {
	it("фоновый движок performAutoVisitBomDeduction отправляет alert на /overdraft-alert", async () => {
		const capturedCalls: Array<{ url: string; body: any }> = [];
		const mockFetch = async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			capturedCalls.push({
				url: String(url),
				body: init?.body ? JSON.parse(String(init.body)) : null,
			});
			return new Response(JSON.stringify({ success: true, recordedCount: 1 }), { status: 200 });
		};

		const result = await performAutoVisitBomDeduction({
			visitId: "VIS-INQ-001",
			visitNumber: "№144",
			cabinetId: "Кабинет 2 (Терапия)",
			chairId: "Кресло 1 (A-dec)",
			patientId: "PAT-INQ-01",
			doctorId: "DOC-INQ-01",
			organizationId: "org-inquisitor-test",
			renderedServices: [
				{
					code: "A11.07.012",
					name: "Анестезия",
					quantity: 2,
				},
			],
			currentStockMap: {
				"mat-anes-art-100k": 0,
			},
			allowOverdraft: true,
			includeStandardPpe: false,
			fetchFn: mockFetch as unknown as typeof fetch,
		});

		assert.equal(result.hasOverdraft, true);

		const alertCall = capturedCalls.find((c) => c.url.endsWith("/overdraft-alert"));
		assert.ok(alertCall, "Должен быть вызван эндпоинт /overdraft-alert");
		assert.equal(alertCall.body.visitId, "VIS-INQ-001");
		assert.equal(alertCall.body.cabinetId, "Кабинет 2 (Терапия)");
		assert.equal(alertCall.body.chairId, "Кресло 1 (A-dec)");
		assert.equal(alertCall.body.items[0].deficitQty, 2);
	});

	it("фоновый движок performAutoVisitBomDeduction без флагов перерасхода при наличии остатков пишет списание без alert", async () => {
		const renderedServices = [
			{
				code: "A11.07.012",
				name: "Анестезия",
				quantity: 2,
			},
		];
		const expectedBom = calculateAutoVisitConsumables(
			renderedServices.map((s) => ({
				serviceCode: s.code,
				serviceTitle: s.name,
				quantity: s.quantity,
			})),
			{
				includeStandardPpe: false,
				fallbackToDefaults: true,
			},
		);
		const sufficientStockMap: Record<string, number> = {};
		for (const item of expectedBom) {
			sufficientStockMap[item.inventoryItemId] = item.requiredQuantity + 10;
		}

		const capturedCalls: Array<{ url: string; body: { items?: Array<{ name?: string; quantity?: number }> } | null }> = [];
		const overdraftEvents: number[] = [];
		const mockFetch = async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			capturedCalls.push({
				url: String(url),
				body: init?.body
					? (JSON.parse(String(init.body)) as { items?: Array<{ name?: string; quantity?: number }> })
					: null,
			});
			return new Response(JSON.stringify({ success: true, recordedCount: 1 }), { status: 200 });
		};

		const result = await performAutoVisitBomDeduction({
			visitId: "VIS-INQ-002",
			visitNumber: "№145",
			cabinetId: "Кабинет 1 (Терапия)",
			chairId: "Кресло 1 (A-dec)",
			patientId: "PAT-INQ-02",
			doctorId: "DOC-INQ-01",
			organizationId: "org-inquisitor-test",
			renderedServices,
			currentStockMap: sufficientStockMap,
			allowOverdraft: false,
			includeStandardPpe: false,
			onOverdraftAlert: () => {
				overdraftEvents.push(1);
			},
			fetchFn: mockFetch as unknown as typeof fetch,
		});

		assert.equal(result.hasOverdraft, false);
		assert.equal(overdraftEvents.length, 0);
		assert.equal(capturedCalls.some((c) => c.url.endsWith("/overdraft-alert")), false);
		assert.equal(result.items.length > 0, true);
	});
});
