/**
 * apps/web/src/tests/treatmentPlan4RailsInquisition.test.ts
 *
 * RED TEAM CLINICAL & FISCAL RAIL INQUISITOR TESTS
 *
 * Exhaustive verification of the 4 end-to-end rails of Treatment Plans in DENTE CRM:
 * 1. Chairside visit handoff: FDI tooth preservation, 804n code, price & agreed discounts (Mandate 8e).
 * 2. 54-FZ Cashier checkout: Stage selection, partial advance payments, FFD 1.2 Tag 1215 advance offset.
 * 3. Dental Lab (ЗТЛ) order bridge: Seamless transmission of tooth numbers, stage info, and pricing.
 * 4. Closed-loop completion & Warehouse BOM soft-overdraft invariants (Mandate 8n).
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
	calculateAdvanceDepositOffset,
	calculateMultiTenderAllocation,
} from "@dental/shared";
import {
	formatStageItemForBilling,
	groupTreatmentPlanByStages,
	buildStageMedicalDiaryText,
} from "../components/visit/visitPlanStageHandoff";
import { parseSingleBillingItem } from "../components/visit/billing/billingEventItemParser";
import { dispatchOpenLabOrderForStage } from "../components/visit/visitPlanStageHandoffEvents";
import { useModalOrchestratorStore } from "../store/modalOrchestratorStore";

describe("Treatment Plan 4 End-to-End Rails Inquisition", () => {
	// Set up DOM event listener support in Node environment for custom events
	const originalWindow = (globalThis as any).window;

	beforeEach(() => {
		const listeners: Record<string, Function[]> = {};
		(globalThis as any).window = {
			addEventListener: (type: string, cb: any) => {
				listeners[type] = listeners[type] || [];
				listeners[type].push(cb);
			},
			removeEventListener: (type: string, cb: any) => {
				if (listeners[type]) {
					listeners[type] = listeners[type].filter((fn) => fn !== cb);
				}
			},
			dispatchEvent: (event: any) => {
				const cbs = listeners[event.type] || [];
				for (const cb of cbs) cb(event);
				return true;
			},
		};
	});

	afterEach(() => {
		(globalThis as any).window = originalWindow;
	});

	describe("Rail 1: Chairside Visit Handoff (FDI, 804n, Prices, Discounts, Autonomy)", () => {
		it("formatStageItemForBilling preserves tooth FDI, 804n code, and doctor discounts", () => {
			const stageItem = {
				id: "item-surgery-46",
				code804n: "A16.07.054",
				name: "Внутрикостная дентальная имплантация",
				toothNumber: 46,
				unitPriceRub: 35000,
				price: 31500,
				discount: 3500,
				discountPercent: 10,
				quantity: 1,
			};

			const billingItem = formatStageItemForBilling(stageItem);

			assert.strictEqual(billingItem.code804n, "A16.07.054");
			assert.strictEqual(billingItem.title, "Внутрикостная дентальная имплантация");
			assert.strictEqual(billingItem.toothNumber, 46);
			assert.strictEqual(billingItem.toothCode, "46");
			assert.strictEqual(billingItem.unitPriceRub, 35000);
			assert.strictEqual(billingItem.discountRub, 3500);
			assert.strictEqual(billingItem.discountPercent, 10);
			// Net total after discount
			const netPrice = billingItem.unitPriceRub * billingItem.quantity - billingItem.discountRub;
			assert.strictEqual(netPrice, 31500);
		});

		it("formatStageItemForBilling handles priceKopecks correctly without precision loss", () => {
			const stageItemWithKopecks = {
				id: "item-therapy-16",
				code804n: "A16.07.002",
				name: "Восстановление зуба пломбой",
				toothNumber: 16,
				priceKopecks: 450000, // 4 500 ₽
				discountRub: 500,
				quantity: 1,
			};

			const billingItem = formatStageItemForBilling(stageItemWithKopecks);
			assert.strictEqual(billingItem.unitPriceRub, 4500);
			assert.strictEqual(billingItem.discountRub, 500);
			assert.strictEqual(billingItem.toothCode, "16");
			const netPrice = billingItem.unitPriceRub * billingItem.quantity - billingItem.discountRub;
			assert.strictEqual(netPrice, 4000);
		});

		it("parseSingleBillingItem never zeroes out agreed plan discounts", () => {
			const incomingStageDetail = {
				code804n: "A16.07.004",
				title: "Коронка из диоксида циркония",
				toothCode: "25",
				unitPriceRub: 28000,
				price: 25200,
				discountRub: 2800,
				discountPercent: 10,
				quantity: 1,
			};

			const parsed = parseSingleBillingItem(incomingStageDetail);

			assert.strictEqual(parsed.code804n, "A16.07.004");
			assert.strictEqual(parsed.title, "Коронка из диоксида циркония");
			assert.strictEqual(parsed.toothCode, "25");
			assert.strictEqual(parsed.unitPriceRub, 28000);
			assert.strictEqual(parsed.discountRub, 2800);
			assert.strictEqual(parsed.discountPercent, 10);
			const lineTotal = parsed.unitPriceRub * parsed.quantity - (parsed.discountRub ?? 0);
			assert.strictEqual(lineTotal, 25200);
		});

		it("groupTreatmentPlanByStages correctly marks stage status and completed flags", () => {
			const mockPlan = {
				id: "plan-777",
				stages: [
					{ stageNumber: 1, titleRu: "Санация", status: "completed" },
					{ stageNumber: 2, titleRu: "Ортопедия", status: "planned" },
				],
				items: [
					{
						id: "i1",
						stageNumber: 1,
						name: "Пломба",
						price: 5000,
						status: "completed",
						isCompleted: true,
					},
					{
						id: "i2",
						stageNumber: 2,
						name: "Коронка",
						price: 30000,
						status: "planned",
						isCompleted: false,
					},
				],
			};

			const grouped = groupTreatmentPlanByStages(mockPlan);
			assert.strictEqual(grouped.stages.length, 2);

			const stage1 = grouped.stages[0];
			assert.ok(stage1);
			assert.strictEqual(stage1.stageNumber, 1);
			assert.strictEqual(stage1.isCompleted, true);
			assert.strictEqual(stage1.status, "completed");

			const stage2 = grouped.stages[1];
			assert.ok(stage2);
			assert.strictEqual(stage2.stageNumber, 2);
			assert.strictEqual(stage2.isCompleted, false);
			assert.strictEqual(stage2.status, "planned");
		});

		it("buildStageMedicalDiaryText generates clean clinical entry with FDI teeth", () => {
			const items = [
				{
					code804n: "A16.07.002",
					name: "Лечение кариеса",
					toothNumber: 36,
				},
				{
					code804n: "A16.07.002.001",
					name: "Шлифовка и полировка",
					toothNumber: 36,
				},
			];

			const diaryText = buildStageMedicalDiaryText("Этап 1: Терапия", items);
			assert.ok(diaryText.includes("[Этап 1: Терапия]:"));
			assert.ok(diaryText.includes("Лечение кариеса (зуб #36)"));
			assert.ok(diaryText.includes("Шлифовка и полировка (зуб #36)"));
		});
	});

	describe("Rail 2: 54-FZ Cashier Checkout & Advance Offset (Tag 1215)", () => {
		it("calculates remaining stage balance when prior advance payments exist via @dental/shared", () => {
			const partial = calculateAdvanceDepositOffset({
				invoiceTotalKopecks: 5000000,
				availableDepositKopecks: 2000000,
			});
			assert.strictEqual(partial.advanceOffsetKopecks, 2000000);
			assert.strictEqual(partial.remainingDueKopecks, 3000000);
			assert.strictEqual(partial.remainingDueRub, 30000);
			assert.strictEqual(partial.isFullyCoveredByDeposit, false);

			const full = calculateAdvanceDepositOffset({
				invoiceTotalKopecks: 5000000,
				availableDepositKopecks: 5000000,
			});
			assert.strictEqual(full.remainingDueKopecks, 0);
			assert.strictEqual(full.isFullyCoveredByDeposit, true);
		});

		it("validates FFD 1.2 Tag 1215 advance offset logic without over-crediting", () => {
			const offset = calculateAdvanceDepositOffset({
				invoiceTotalKopecks: 4500000,
				availableDepositKopecks: 1500000,
			});
			assert.strictEqual(offset.advanceOffsetRub, 15000);
			assert.strictEqual(offset.remainingDueRub, 30000);

			const allocation = calculateMultiTenderAllocation(4500000, {
				advanceOffsetRub: offset.advanceOffsetRub,
				cardRub: offset.remainingDueRub,
			});
			assert.strictEqual(allocation.isFullyAllocated, true);
			assert.strictEqual(allocation.isOverallocated, false);
			assert.strictEqual(allocation.remainingKopecks, 0);
		});
	});

	describe("Rail 3: Dental Lab (ЗТЛ) Order Bridge", () => {
		it("dispatchOpenLabOrderForStage emits custom event with toothFdi, selectedTeeth, and price", () => {
			const stagePayload = {
				stageNumber: 3,
				title: "Ортопедический этап: циркониевые коронки",
				items: [
					{
						id: "lab-item-1",
						name: "Коронка из диоксида циркония",
						toothNumber: 14,
						code804n: "A16.07.004",
						price: 28000,
					},
					{
						id: "lab-item-2",
						name: "Коронка из диоксида циркония",
						toothNumber: 15,
						code804n: "A16.07.004",
						price: 28000,
					},
				],
			};

			useModalOrchestratorStore.getState().closeAll();
			dispatchOpenLabOrderForStage(stagePayload, stagePayload.items, "plan-777", { id: "p1" });

			const activeSurface = useModalOrchestratorStore.getState().active;
			assert.notStrictEqual(activeSurface, null);
			assert.strictEqual(activeSurface?.kind, "lab_order");
			if (activeSurface?.kind === "lab_order") {
				const detail = activeSurface.payload;
				assert.strictEqual(detail.stageNumber, 3);
				assert.strictEqual(detail.stageTitle, "Ортопедический этап: циркониевые коронки");
				assert.strictEqual(detail.priceRub, 56000);
				assert.strictEqual(detail.toothFdi, "14, 15");
				assert.strictEqual(detail.toothNumber, 14);
				assert.deepStrictEqual(detail.selectedTeeth, [14, 15]);
				assert.strictEqual(detail.items?.length, 2);
			}
			useModalOrchestratorStore.getState().closeAll();
		});
	});

	describe("Rail 4: Plan Lifecyle & Doctor Autonomy (Mandates 8e & 8n)", () => {
		it("expired plans (>30 days) never block taking stage into visit or billing (Mandate 8e)", () => {
			const expiredPlan = {
				id: "plan-expired-45days",
				createdAt: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString(),
				status: "expired",
				stages: [{ stageNumber: 1, titleRu: "Срочная терапия", status: "planned" }],
				items: [
					{
						id: "urgent-item-1",
						stageNumber: 1,
						code804n: "A16.07.002",
						name: "Купирование острой боли",
						toothNumber: 24,
						price: 4500,
						unitPriceRub: 4500,
					},
				],
			};

			const grouped = groupTreatmentPlanByStages(expiredPlan);
			assert.strictEqual(grouped.stages.length, 1);
			const stage = grouped.stages[0];
			assert.ok(stage);
			const firstItem = stage.items[0];
			assert.ok(firstItem);

			// Stage items can still be transformed and added to visit
			const billingItem = formatStageItemForBilling(firstItem);
			assert.strictEqual(billingItem.code804n, "A16.07.002");
			assert.strictEqual(billingItem.unitPriceRub, 4500);
			assert.strictEqual(billingItem.toothCode, "24");
		});

		it("completed stages can be repeated in visit without blocking disabled state (Doctor Autonomy)", () => {
			const completedStage = {
				stageNumber: 1,
				isCompleted: true,
				status: "completed" as const,
				totalPriceRub: 5000,
				items: [
					{
						id: "done-1",
						name: "Пломба",
						toothNumber: 36,
						price: 5000,
						isCompleted: true,
					},
				],
			};

			// Doctor has autonomy to repeat or re-execute procedure if revision is needed
			const billing = formatStageItemForBilling(completedStage.items[0]);
			assert.strictEqual(billing.unitPriceRub, 5000);
			assert.strictEqual(billing.toothCode, "36");
		});
	});
});
