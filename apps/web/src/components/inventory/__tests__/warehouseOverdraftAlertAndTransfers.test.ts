import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	calculateAutoVisitConsumables,
	performAutoVisitBomDeduction,
} from "../autoBomDeductionEngine.js";
import { useInventoryStore } from "../../../store/inventoryStore.js";
import { useOfflineStore } from "../../../store/offlineStore.js";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../../../lib/orgScope.js";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage.js";

describe("CLINICAL WAREHOUSE: Overdraft Alert & Transfers", () => {
	it("фоновый движок performAutoVisitBomDeduction отправляет alert на /overdraft-alert", async () => {
		const capturedCalls: Array<{
			url: string;
			body: {
				visitId?: string;
				cabinetId?: string;
				chairId?: string;
				items?: Array<{ deficitQty?: number }>;
			} | null;
		}> = [];
		const mockFetch: typeof fetch = Object.assign(
			async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
				capturedCalls.push({
					url: String(url),
					body: init?.body ? JSON.parse(String(init.body)) : null,
				});
				return new Response(JSON.stringify({ success: true, recordedCount: 1 }), { status: 200 });
			},
			{ preconnect: () => {} },
		);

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
					code: "B01.003.004.005",
					name: "Анестезия",
					quantity: 2,
				},
			],
			currentStockMap: {
				"mat-anes-art-100k": 0,
			},
			allowOverdraft: true,
			includeStandardPpe: false,
			fetchFn: mockFetch,
		});

		assert.equal(result.hasOverdraft, true);

		const alertCall = capturedCalls.find((c) => c.url.endsWith("/overdraft-alert"));
		assert.ok(alertCall, "Должен быть вызван эндпоинт /overdraft-alert");
		assert.equal(alertCall.body?.visitId, "VIS-INQ-001");
		assert.equal(alertCall.body?.cabinetId, "Кабинет 2 (Терапия)");
		assert.equal(alertCall.body?.chairId, "Кресло 1 (A-dec)");
		assert.equal(alertCall.body?.items?.[0]?.deficitQty, 2);
	});

	it("фоновый движок performAutoVisitBomDeduction без флагов перерасхода при наличии остатков пишет списание без alert", async () => {
		const renderedServices = [
			{
				code: "B01.003.004.005",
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
		const mockFetch: typeof fetch = Object.assign(
			async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
				const rawBody: unknown = init?.body ? JSON.parse(String(init.body)) : null;
				const body =
					typeof rawBody === "object" && rawBody !== null && "items" in rawBody && Array.isArray(rawBody.items)
						? { items: rawBody.items }
						: null;
				capturedCalls.push({
					url: String(url),
					body,
				});
				return new Response(JSON.stringify({ success: true, recordedCount: 1 }), { status: 200 });
			},
			{ preconnect: () => {} },
		);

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
			fetchFn: mockFetch,
		});

		assert.equal(result.hasOverdraft, false);
		assert.equal(overdraftEvents.length, 0);
		assert.equal(capturedCalls.some((c) => c.url.endsWith("/overdraft-alert")), false);
		assert.equal(result.items.length > 0, true);
	});

	it("изолирует очереди двух клиник (org-a != org-b) и никогда не подставляет org-default", async () => {
		const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const storageMap = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => storageMap.get(k) ?? null,
			setItem: (k: string, v: string) => { storageMap.set(k, v); },
			removeItem: (k: string) => { storageMap.delete(k); },
			clear: () => { storageMap.clear(); },
			key: (i: number) => [...storageMap.keys()][i] ?? null,
			get length() { return storageMap.size; },
		};
		Object.defineProperty(globalThis, "localStorage", { value: mockStorage, configurable: true });

		const recordedDeductOrgs: string[] = [];
		const recordedOfflineOrgs: string[] = [];
		const prevDeductStock = useInventoryStore.getState().deductStock;
		const prevEnqueue = useOfflineStore.getState().enqueue;
		useInventoryStore.setState({
			deductStock: async (orgId) => {
				recordedDeductOrgs.push(orgId);
				return { success: true, isOverdraft: true, deductedCount: 1 };
			},
		});
		useOfflineStore.setState({
			enqueue: async (entry) => {
				recordedOfflineOrgs.push(entry.organizationId ?? "");
				return {
					id: "mock-q-1",
					idempotencyKey: "mock-k-1",
					entityType: entry.entityType,
					entityId: entry.entityId,
					action: entry.action,
					payload: entry.payload,
					timestamp: Date.now(),
					retryCount: 0,
					maxRetries: 3,
					status: "pending",
				};
			},
		});

		const failingFetch: typeof fetch = Object.assign(
			async (): Promise<Response> => {
				throw new Error("offline network drop");
			},
			{ preconnect: () => {} },
		);

		try {
			clearInMemoryStorageCache();
			storageMap.set("dente_organization_id", "org-a-uuid");
			await performAutoVisitBomDeduction({
				visitId: "VIS-ORG-A",
				patientId: "PAT-A",
				doctorId: "DOC-A",
				organizationId: "org-a-uuid",
				renderedServices: [{ code: "B01.003.004.005", name: "Анестезия", quantity: 1 }],
				currentStockMap: { "mat-anes-art-100k": 0 },
				allowOverdraft: true,
				includeStandardPpe: false,
				fetchFn: failingFetch,
			});

			clearInMemoryStorageCache();
			storageMap.set("dente_organization_id", "org-b-uuid");
			await performAutoVisitBomDeduction({
				visitId: "VIS-ORG-B",
				patientId: "PAT-B",
				doctorId: "DOC-B",
				renderedServices: [{ code: "B01.003.004.005", name: "Анестезия", quantity: 1 }],
				currentStockMap: { "mat-anes-art-100k": 0 },
				allowOverdraft: true,
				includeStandardPpe: false,
			});

			clearInMemoryStorageCache();
			storageMap.clear();
			await performAutoVisitBomDeduction({
				visitId: "VIS-ORG-NONE",
				patientId: "PAT-N",
				doctorId: "DOC-N",
				renderedServices: [{ code: "B01.003.004.005", name: "Анестезия", quantity: 1 }],
				currentStockMap: { "mat-anes-art-100k": 0 },
				allowOverdraft: true,
				includeStandardPpe: false,
			});

			await new Promise((r) => setTimeout(r, 20));
			assert.deepEqual(recordedDeductOrgs, ["org-a-uuid", "org-b-uuid", UNSCOPED_OFFLINE_ORG_SCOPE]);
			assert.equal(recordedDeductOrgs.includes("org-default"), false);
			assert.deepEqual(recordedOfflineOrgs, ["org-a-uuid"]);
			assert.equal(recordedOfflineOrgs.includes("org-default"), false);
		} finally {
			clearInMemoryStorageCache();
			useInventoryStore.setState({ deductStock: prevDeductStock });
			useOfflineStore.setState({ enqueue: prevEnqueue });
			if (prevStorage) {
				Object.defineProperty(globalThis, "localStorage", prevStorage);
			} else {
				Reflect.deleteProperty(globalThis, "localStorage");
			}
		}
	});
});
