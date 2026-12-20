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
