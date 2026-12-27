import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mapDashboardContextToQueue } from "../../analytics/curatorModules/curatorContextQueueMapper";
import { Billing1CExportModal } from "../Billing1CExportModal";
import { OneCExportButton } from "../OneCExportButton";

const PHANTOM_ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const PHANTOM_ONE_UUID = "00000000-0000-0000-0000-000000000001";

describe("Wave 10: No phantom UUIDs in curator queue and 1C export UI", () => {
	it("mapDashboardContextToQueue отбрасывает планы без patientId вместо подстановки 00000000-...", () => {
		const queue = mapDashboardContextToQueue(
			[
				{ id: "plan-orphan-empty", patientId: "", title: "Осиротевший план", totalPriceRub: 50000 },
				{ id: "plan-orphan-null", patientId: null, title: "План без пациента", totalPriceRub: 120000 },
				{ id: "plan-valid", patientId: "patient-real-123", title: "Валидный план", totalPriceRub: 80000 },
			],
			[
				{ id: "patient-real-123", fullName: "Соколова Мария" },
			],
			[],
			[],
		);

		assert.equal(queue.length, 1, "Планы без patientId не должны попадать в очередь куратора");
		assert.equal(queue[0]?.patientId, "patient-real-123");
		assert.equal(queue[0]?.treatmentPlanId, "plan-valid");
		assert.equal(queue.some((q) => q.patientId === PHANTOM_ZERO_UUID), false);
	});

	it("mapDashboardContextToQueue не смешивает общий баланс пациента с оплатой плана и считает остаток в копейках", () => {
		const queue = mapDashboardContextToQueue(
			[
				{
					id: "plan-unpaid-with-deposit",
					patientId: "patient-deposit-1",
					title: "Имплантация",
					totalPriceRub: "100 000,50",
					paidAmountRub: 0,
					status: "Approved",
					createdAt: "invalid-date",
				},
				{
					id: "plan-exact-kopecks",
					patientId: "patient-deposit-1",
					title: "Профгигиена",
					totalPriceKopecks: 1_000_010n,
					paidAmountKopecks: 333_320n,
					status: "Draft",
				},
				{
					id: "plan-garbage-amount",
					patientId: "patient-deposit-1",
					title: "Осмотр",
					totalPriceRub: "not-a-number",
					paidAmountRub: "Infinity",
					status: "Draft",
				},
			],
			[
				{ id: "patient-deposit-1", fullName: "Климов Олег", balanceRub: 50_000 },
			],
			[],
			[],
		);

		assert.equal(queue.length, 3);
		const unpaid = queue[0];
		assert.equal(unpaid?.planTotalPriceKopecks, 10_000_050);
		assert.equal(unpaid?.paidAmountKopecks, 0, "Депозит пациента не должен засчитываться как оплата плана");
		assert.equal(unpaid?.paidAmountRub, 0);
		assert.equal(unpaid?.remainingAmountKopecks, 10_000_050);
		assert.equal(unpaid?.funnelStage, "plan_negotiation", "Неоплаченный план не должен прыгать в prepayment из-за balanceRub");
		assert.equal(Number.isFinite(unpaid?.daysInStage), true);
		assert.equal(unpaid?.doctorFullName, null);

		const exact = queue[1];
		assert.equal(exact?.planTotalPriceKopecks, 1_000_010);
		assert.equal(exact?.paidAmountKopecks, 333_320);
		assert.equal(exact?.remainingAmountKopecks, 666_690);
		assert.equal(exact?.remainingAmountRub, 6666.9);
		assert.equal(exact?.funnelStage, "prepayment");

		const garbage = queue[2];
		assert.equal(garbage?.planTotalPriceKopecks, 0);
		assert.equal(garbage?.paidAmountKopecks, 0);
		assert.equal(garbage?.remainingAmountKopecks, 0);
	});

	it("Billing1CExportModal и OneCExportButton не подставляют фантомный UUID при пустом patientId", () => {
		const modalHtml = renderToStaticMarkup(
			React.createElement(Billing1CExportModal, {
				isOpen: true,
				onClose: () => {},
				actNumber: "АКТ-W10",
				items: [{ name: "Профгигиена", priceRub: 4500, quantity: 1 }],
				totalRub: 4500,
			}),
		);
		assert.equal(
			modalHtml.includes(PHANTOM_ONE_UUID),
			false,
			"Billing1CExportModal не должен протаскивать фантомный UUID 00000000-...-0001",
		);
		assert.equal(modalHtml.includes(PHANTOM_ZERO_UUID), false);

		const btnHtml = renderToStaticMarkup(
			React.createElement(OneCExportButton, {
				actNumber: "АКТ-W10",
				items: [{ name: "Профгигиена", priceRub: 4500, quantity: 1 }],
				totalRub: 4500,
			}),
		);
		assert.equal(
			btnHtml.includes(PHANTOM_ONE_UUID),
			false,
			"OneCExportButton не должен протаскивать фантомный UUID 00000000-...-0001",
		);
		assert.equal(btnHtml.includes(PHANTOM_ZERO_UUID), false);
	});
});
