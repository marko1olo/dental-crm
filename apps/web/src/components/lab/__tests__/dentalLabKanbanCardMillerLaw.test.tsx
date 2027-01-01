import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { DentalLabOrdersKanbanBoard } from "../DentalLabOrdersKanbanBoard";
import { DentalLabKanbanCard } from "../DentalLabKanbanCard";
import { buildDentalLabKanbanMenuItems } from "../DentalLabKanbanCardMenu";
import {
	createDentalLabOrder,
	type DentalLabWorkflowOrder,
} from "../dentalLabWorkflowEngine";

describe("Wave 239 — Kanban Card Miller's Law", () => {
	it("1. Kanban card obeys Miller's Law: 2 direct buttons («Открыть», «Статус»), menu «...», and reveals A4 print only when menu is open", () => {
		const sampleOrder: DentalLabWorkflowOrder = createDentalLabOrder({
			patientId: "pat-42",
			doctorId: "doc-01",
			orderNumber: "ЗТЛ-2026-0042",
			patientName: "Волков Сергей Александрович",
			doctorName: "Д-р Кузнецов А. С.",
			labName: "CAD/CAM Центр Дентал-Мастер",
			workTypeId: "crown_emax",
			selectedTeeth: [26],
			shadeCode: "A2",
			expectedLabDate: "2026-09-22",
			pricePerUnitRub: 24000,
			costPerUnitRub: 8000,
			doctorPercent: 20,
			initialStatus: "sent_to_lab",
		});

		const closedMenuHtml = renderToStaticMarkup(
			<DentalLabOrdersKanbanBoard
				orders={[sampleOrder]}
				activeCardMenuOrderId={null}
				onOpenOrder={() => {}}
				onOpenStatusTimeline={() => {}}
				onActionPrompt={() => {}}
				onOpenScan3D={() => {}}
				onOpenFittingModal={() => {}}
				onRequestWarrantyRework={() => {}}
			/>,
		);

		assert.match(closedMenuHtml, new RegExp(`<button[^>]*data-testid="ztl-card-open-${sampleOrder.id}"`));
		assert.match(closedMenuHtml, new RegExp(`<button[^>]*data-testid="ztl-card-status-${sampleOrder.id}"`));
		assert.match(closedMenuHtml, new RegExp(`<button[^>]*data-testid="ztl-card-menu-btn-${sampleOrder.id}"`));
		assert.equal(closedMenuHtml.includes(`data-testid="ztl-card-print-a4-${sampleOrder.id}"`), false);
		assert.equal(closedMenuHtml.includes("bottom-[calc(100%+4px)]"), false, "Menu must use portal DenteDropdownMenu, not inline clipped div");

		const openMenuHtml = renderToStaticMarkup(
			<DentalLabOrdersKanbanBoard
				orders={[sampleOrder]}
				activeCardMenuOrderId={sampleOrder.id}
				onOpenOrder={() => {}}
				onOpenStatusTimeline={() => {}}
				onActionPrompt={() => {}}
				onOpenScan3D={() => {}}
				onOpenFittingModal={() => {}}
				onRequestWarrantyRework={() => {}}
			/>,
		);
		const openMenuBtnTag = openMenuHtml.match(new RegExp(`<button[^>]*data-testid="ztl-card-menu-btn-${sampleOrder.id}"[^>]*>`))?.[0] ?? "";
		assert.ok(openMenuBtnTag.includes('aria-expanded="true"'), `Expected aria-expanded="true" on menu button, got: ${openMenuBtnTag}`);

		let printed = false;
		const menuItems = buildDentalLabKanbanMenuItems({
			order: sampleOrder,
			columnId: "sent_to_lab",
			onCloseMenu: () => {},
			onInspectOrder: () => {},
			onPrintBlank: () => { printed = true; },
			onAttachBitePhoto: () => {},
			onTechnicianComment: () => {},
			onRepeatFitting: () => {},
			onRequestWarrantyRework: () => {},
		});
		const printItem = menuItems.find((item) => item.testId === `ztl-card-print-a4-${sampleOrder.id}`);
		assert.ok(printItem, "Menu items must include A4 print action");
		assert.equal(printItem.label, "Печать наряда А4");
		printItem.onSelect();
		assert.equal(printed, true);

		// Boundary case: empty orders list must render board columns without stray cards
		const emptyHtml = renderToStaticMarkup(
			<DentalLabOrdersKanbanBoard
				orders={[]}
				activeCardMenuOrderId={null}
				onOpenOrder={() => {}}
				onOpenStatusTimeline={() => {}}
				onActionPrompt={() => {}}
				onOpenScan3D={() => {}}
				onOpenFittingModal={() => {}}
				onRequestWarrantyRework={() => {}}
			/>,
		);
		assert.equal(emptyHtml.includes('data-testid="ztl-card-open-'), false);
	});

	it("2. Kanban card displays clean clinical typography: sentence case warranty banner and ruble symbol (₽)", () => {
		const warrantyOrder: DentalLabWorkflowOrder = createDentalLabOrder({
			patientId: "pat-99",
			doctorId: "doc-01",
			orderNumber: "ЗТЛ-2026-0099",
			originalOrderNumber: "ЗТЛ-2026-0012",
			patientName: "Смирнова Елена Викторовна",
			doctorName: "Д-р Кузнецов А. С.",
			labName: "CAD/CAM Центр Дентал-Мастер",
			workTypeId: "crown_emax",
			selectedTeeth: [16],
			shadeCode: "A2",
			expectedLabDate: "2026-09-22",
			pricePerUnitRub: 0,
			costPerUnitRub: 0,
			isWarrantyRework: true,
			initialStatus: "warranty_rework",
		});

		const html = renderToString(
			<DentalLabKanbanCard
				order={warrantyOrder}
				columnId="in_progress"
				isMenuOpen={false}
				onToggleMenu={() => {}}
				onCloseMenu={() => {}}
				onInspectOrder={() => {}}
				onAdvanceStage={() => {}}
				onPrintBlank={() => {}}
				onAttachBitePhoto={() => {}}
				onTechnicianComment={() => {}}
				onRepeatFitting={() => {}}
				onRequestWarrantyRework={() => {}}
			/>,
		);

		assert.ok(
			html.includes("Гарантийная переделка (0 ₽)"),
			"Must display sentence case 'Гарантийная переделка (0 ₽)'",
		);
		assert.ok(
			!html.includes("ГАРАНТИЙНАЯ ПЕРЕДЕЛКА"),
			"Must not contain ALL CAPS 'ГАРАНТИЙНАЯ ПЕРЕДЕЛКА'",
		);
		assert.ok(
			!html.includes("0 руб."),
			"Must use ruble sign '0 ₽' instead of '0 руб.'",
		);
		assert.ok(
			html.includes("0 ₽ (Гарантия)"),
			"Must display 0 ₽ (Гарантия)",
		);
	});
});
