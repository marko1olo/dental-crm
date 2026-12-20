import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createCarpuleQueueItem } from "@dental/shared";
import {
	SeniorNurseDisposalActModal,
	executeSeniorNurseDisposalActInBackground,
} from "../SeniorNurseDisposalActModal.js";

describe("MDLP Senior Nurse Act Modal & Background Approval (Mandates 8e, 8k, 8n, 8d)", () => {
	it("4. SeniorNurseDisposalActModal renders act without bureaucratic 3-person commission and zero emojis", () => {
		const html = renderToStaticMarkup(
			createElement(SeniorNurseDisposalActModal, {
				isOpen: true,
				onClose: () => {},
				items: [
					createCarpuleQueueItem("010460700836012421SN12345\x1d911234\x1d92crypto", {
						id: "disp-1",
						costRub: 420,
					}),
				],
				organizationName: 'ООО "ДЕНТЕ КЛИНИК"',
				initialSeniorNurseName: "Иванова Е.В.",
				initialApproverRole: "senior_nurse",
			}),
		);

		assert.ok(html.includes("data-testid=\"senior-nurse-disposal-act-modal\""));
		assert.ok(html.includes("data-testid=\"approve-act-paper-journal-btn\""));
		assert.ok(html.includes("СанПиН 3.3686-21"));
		assert.ok(html.includes("Иванова Е.В."));

		// Anti-Emoji Law: No emojis in senior nurse act modal
		assert.ok(!html.includes("⚡"));
		assert.ok(!html.includes("✓"));
	});

	it("6. executeSeniorNurseDisposalActInBackground approves act silently in background without commission", async () => {
		let approvedData: unknown = null;
		const actData = await executeSeniorNurseDisposalActInBackground({
			items: [
				createCarpuleQueueItem("010460700836012421SN12345\x1d911234\x1d92crypto", {
					id: "item-bg-1",
					costRub: 420,
				}),
			],
			organizationName: 'ООО "ДЕНТЕ КЛИНИК"',
			approverName: "Д-р Кузнецов М.С.",
			approverRole: "doctor",
			onApproveAct: (data) => {
				approvedData = data;
			},
		});

		assert.ok(actData.actNumber.startsWith("АКТ-ВЫБЫТИЕ-") || actData.actNumber.startsWith("СПИС-"));
		assert.strictEqual(actData.commission.length, 1);
		assert.ok(actData.commission[0]?.positionRu.includes("единолично"));
		assert.ok(actData.approvedByPositionRu);
		assert.strictEqual(actData.approvedByFullName, "Д-р Кузнецов М.С.");
		assert.ok(approvedData);
		assert.strictEqual((approvedData as { actNumber: string }).actNumber, actData.actNumber);
	});

	it("7. SeniorNurseDisposalActModal with backgroundMode returns empty markup and avoids blocking UI", () => {
		const html = renderToStaticMarkup(
			createElement(SeniorNurseDisposalActModal, {
				isOpen: true,
				backgroundMode: true,
				onClose: () => {},
				items: [],
			}),
		);
		assert.strictEqual(html, "");
	});

	it("8. SeniorNurseDisposalActModal defaults to solo doctor / administrator approval without senior nurse requirement", () => {
		const html = renderToStaticMarkup(
			createElement(SeniorNurseDisposalActModal, {
				isOpen: true,
				onClose: () => {},
				items: [
					createCarpuleQueueItem("010460700836012421SN12345\x1d911234\x1d92crypto", {
						id: "disp-doc-1",
						costRub: 420,
					}),
				],
				organizationName: 'ООО "ДЕНТЕ КЛИНИК"',
				initialApproverRole: "doctor",
				initialDentistName: "Д-р Кузнецов М.С.",
			}),
		);

		assert.ok(html.includes("Акт списания медикаментов и анестетиков"));
		assert.ok(html.includes("Д-р Кузнецов М.С."));
		assert.ok(html.includes("Медсестра ЦСО не требуется"));
		assert.ok(html.includes("Единоличное утверждение МОЛ"));
	});

	it("9. executeSeniorNurseDisposalActInBackground stamps actDate and actNumber in clinicTimezone across UTC midnight", async () => {
		const midnightUtc = new Date("2026-12-31T21:30:00.000Z");
		const items = [
			createCarpuleQueueItem("010460700836012421SN12345\x1d911234\x1d92crypto", {
				id: "disp-tz-1",
				costRub: 420,
			}),
		];
		const mskAct = await executeSeniorNurseDisposalActInBackground({
			items,
			clinicTimezone: "Europe/Moscow",
			now: midnightUtc,
		});
		const nyAct = await executeSeniorNurseDisposalActInBackground({
			items,
			clinicTimezone: "America/New_York",
			now: midnightUtc,
		});
		assert.strictEqual(mskAct.actDate, "2027-01-01");
		assert.ok(mskAct.actNumber.startsWith("АКТ-ВЫБЫТИЕ-20270101-"));
		assert.strictEqual(nyAct.actDate, "2026-12-31");
		assert.ok(nyAct.actNumber.startsWith("АКТ-ВЫБЫТИЕ-20261231-"));
	});
});
