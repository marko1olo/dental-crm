import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { DentalLabOrdersView } from "../DentalLabOrdersView";
import { LabOrderCard } from "../LabOrderCard";
import { LabTrackingDrawer } from "../LabTrackingDrawer";
import { LabOrdersTable, generateBatchRegistryPrintHtml } from "../ordersView/LabOrdersTable";
import { formatLabOrderCode, formatLabOrderDisplayNumber } from "../ordersView/constants";
import { MobileLabOrderCard } from "../mobile/MobileLabOrderCard";
import { MobileLabTimelineHeader } from "../mobile/MobileLabTimelineHeader";
import { generateDentalLabOrderA4PrintBlank, A4_PRINT_BLANK_CSS } from "../dentalLabWorkflowExport";
import { createDentalLabOrder } from "../dentalLabWorkflowEngine";
import type { DentalLabOrderData } from "../labMath";

const sampleOrder: DentalLabOrderData = {
	id: "ord-resp-1",
	orderNumber: "ЗТЛ-101",
	patientId: "pt-1",
	patientName: "Пациент <script>alert(1)</script>",
	doctorName: "Врач Тест",
	toothNumber: 16,
	teeth: [16, 17],
	constructionType: "single_crown",
	material: "zirconia_multilayer",
	shade: "A2",
	labName: "ДентЛаб",
	status: "in_progress",
	currentStage: "in_progress",
	priceRub: 24000,
	labCostRub: 7500,
	dueDate: "2026-12-05",
	createdAt: "2026-11-28",
	secureToken: "ZTL-TEST-101",
};

describe("Dental Lab Responsiveness, 32px Dense Registry, XSS Escaping & Print Audit", () => {
	it("1. DentalLabOrdersView renders 5 canonical status filters and view mode switcher", () => {
		const html = renderToString(
			React.createElement(DentalLabOrdersView, {
				initialOrders: [sampleOrder],
			}),
		);

		assert.ok(html.includes("lab-status-filter-all"));
		assert.ok(html.includes("lab-status-filter-in_progress"));
		assert.ok(html.includes("lab-status-filter-fitting"));
		assert.ok(html.includes("lab-status-filter-in_clinic"));
		assert.ok(html.includes("lab-status-filter-completed"));
		assert.ok(html.includes('data-testid="lab-orders-view-table-btn"'));
		assert.ok(html.includes('data-testid="lab-orders-view-cards-btn"'));
		assert.ok(html.includes('data-testid="lab-orders-dense-table"'));
		assert.ok(html.includes("h-8 min-h-[32px]"));
	});

	it("2. P1-2.1: LabOrdersTable escapes untrusted HTML in batch registry export and uses semantic tokens", () => {
		const batchHtml = generateBatchRegistryPrintHtml([sampleOrder]);
		assert.equal(batchHtml.includes("<script>alert(1)</script>"), false, "Raw <script> tag must be escaped");
		assert.ok(batchHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "Escaped patient name must appear");

		const tableHtml = renderToString(
			React.createElement(LabOrdersTable, {
				orders: [sampleOrder],
				initialSelectedIds: ["ord-resp-1"],
				openMenuOrderId: null,
				setOpenMenuOrderId: () => {},
				onSelectTimelineOrder: () => {},
				onOpenReadyInClinicPrompt: () => {},
				onOpenPrintOrder: () => {},
				onOpenTracking: () => {},
				onView3DScan: () => {},
				onPayFromCashbox: () => {},
				onMarkInstalled: () => {},
				onAttach3DScan: () => {},
				onAttachBitePhoto: () => {},
				onTechnicianComment: () => {},
				onRepeatFitting: () => {},
				onReclamation: () => {},
				onOpenEditOrder: () => {},
				copyPortalLink: () => {},
				getStatusBadge: () => React.createElement("span", null, "В работе"),
			}),
		);
		assert.ok(tableHtml.includes("bg-[var(--paper-strong)] text-[var(--ink)]"));
		assert.equal(tableHtml.includes("bg-white/10 text-white"), false);
	});

	it("3. LabOrderCard and LabTrackingDrawer enforce 44px mobile touch targets and responsive stepper", () => {
		const cardHtml = renderToString(
			React.createElement(LabOrderCard, {
				order: sampleOrder,
				openMenuOrderId: null,
				setOpenMenuOrderId: () => {},
				handleOpenPrintOrder: () => {},
				handleOpenTracking: () => {},
				handleAttach3DScan: () => {},
				handleAttachBitePhoto: () => {},
				handleTechnicianComment: () => {},
				handleRepeatFitting: () => {},
				handleReclamation: () => {},
				handleOpenEditOrder: () => {},
				copyPortalLink: () => {},
				getStatusBadge: () => React.createElement("span", null, "В работе"),
			}),
		);
		assert.ok(cardHtml.includes("min-h-[44px] md:min-h-[32px] h-11 md:h-8"));

		const drawerHtml = renderToString(
			React.createElement(LabTrackingDrawer, {
				isOpen: true,
				onClose: () => {},
				order: sampleOrder,
				patientDepositRub: 10000,
				stageTotalRub: 24000,
				stagePaidRub: 12000,
				onStageUpdate: async () => {},
				onFittingDateUpdate: async () => {},
			}),
		);
		assert.ok(drawerHtml.includes("grid-cols-2 sm:grid-cols-5"));
		assert.ok(drawerHtml.includes("min-h-[44px] md:min-h-[38px]"));
	});

	it("4. Printable workflow HTML enforces @media print and break-inside: avoid", () => {
		assert.ok(A4_PRINT_BLANK_CSS.includes("@media print"));
		assert.ok(A4_PRINT_BLANK_CSS.includes("background: #ffffff !important"));
		assert.ok(A4_PRINT_BLANK_CSS.includes("break-inside: avoid !important"));

		const wfOrder = createDentalLabOrder({
			patientId: "pt-resp-1",
			patientName: "Тест Пациент",
			doctorId: "doc-resp-1",
			doctorName: "Врач Тест",
			workTypeId: "crown_zirconia",
			selectedTeeth: [16],
		});
		const html = generateDentalLabOrderA4PrintBlank(wfOrder);
		assert.ok(html.includes("@media print"));
		assert.ok(html.includes("break-inside: avoid !important"));
	});

	it("5. Enforces single Primary CTA (--primary), Secondary row buttons, unique order numbers, and left mobile call button", () => {
		const viewHtml = renderToString(
			React.createElement(DentalLabOrdersView, {
				initialOrders: [
					{ ...sampleOrder, id: "01a21400-0000-7000-8000-00000000aa11", orderNumber: "ЗТЛ-01A214", status: "in_progress" },
					{ ...sampleOrder, id: "01a21400-0000-7000-8000-00000000bb22", orderNumber: "ЗТЛ-01A214", status: "ready_in_clinic" },
				],
			}),
		);
		assert.ok(viewHtml.includes("bg-[var(--primary)]"));
		assert.equal(viewHtml.includes("bg-[var(--teal"), false, "Filter/Row buttons must not use acid --teal background");
		assert.equal(viewHtml.includes("primary-button"), false, "Table rows must use secondary-button instead of primary-button");
		assert.ok(viewHtml.includes("ЗТЛ-AA11"));
		assert.ok(viewHtml.includes("ЗТЛ-BB22"));
		assert.equal(
			formatLabOrderDisplayNumber({ id: "01a21400-0000-7000-8000-00000000aa11", orderNumber: "ЗТЛ-01A214" }),
			"ЗТЛ-AA11",
		);
		assert.equal(
			formatLabOrderDisplayNumber({ id: "01a21400-0000-7000-8000-00000000cc33", orderNumber: "ЗТЛ-555" }),
			"ЗТЛ-555",
		);

		const mobileCardHtml = renderToString(
			React.createElement(MobileLabOrderCard, {
				order: {
					...sampleOrder,
					id: "01a21400-0000-7000-8000-00000000bb22",
					orderNumber: "ЗТЛ-01A214",
					status: "in_clinic",
					labPhone: "+7 (999) 123-45-67",
				},
				onSelect: () => {},
			}),
		);
		const callIdx = mobileCardHtml.indexOf("mobile-lab-call-btn");
		const infoIdx = mobileCardHtml.indexOf("mobile-lab-info-block");
		assert.ok(callIdx > -1 && infoIdx > -1 && callIdx < infoIdx, "Call button must be on the left before info block");
		assert.ok(mobileCardHtml.includes('href="tel:+79991234567"'), "Call button must link to real labPhone");
		assert.ok(mobileCardHtml.includes("Готово в клинике"));
		assert.ok(mobileCardHtml.includes("Выдача: 5 дек.") || mobileCardHtml.includes("Ожидает выдачи пациенту"), "Footer must show pickup date/step without repeating 'Готово в клинике'");
		assert.equal((mobileCardHtml.match(/Готово в клинике/g) || []).length, 1, "Must not duplicate 'Готово в клинике' in header and footer");
		assert.ok(mobileCardHtml.includes("Зубы 16, 17") || mobileCardHtml.includes("Зуб 16"));

		const mobileCardNoPhoneHtml = renderToString(
			React.createElement(MobileLabOrderCard, {
				order: {
					...sampleOrder,
					id: "01a21400-0000-7000-8000-00000000cc33",
					orderNumber: "ЗТЛ-01A214",
					status: "in_clinic",
				},
				onSelect: () => {},
			}),
		);
		assert.equal(
			mobileCardNoPhoneHtml.includes("mobile-lab-call-btn"),
			false,
			"Call button must be omitted when labPhone and technicianPhone are absent",
		);
		assert.equal(mobileCardNoPhoneHtml.includes("tel:"), false, "Must never render empty or fake tel: link");

		const mobileZirconiaHtml = renderToString(
			React.createElement(MobileLabOrderCard, {
				order: {
					...sampleOrder,
					id: "01a21400-0000-7000-8000-00000000dd44",
					constructionType: "Коронка из диоксида циркония",
					toothFdi: "36",
				},
				onSelect: () => {},
			}),
		);
		assert.ok(mobileZirconiaHtml.includes("Коронка из диоксида циркония"));
		assert.equal(mobileZirconiaHtml.includes(">•<"), false, "Must not render orphan middle dot between tooth label and wrapped construction title");
		assert.equal(
			mobileZirconiaHtml.includes('class="mobile-lab-fdi-chip whitespace-nowrap"'),
			false,
			"Long construction titles must wrap cleanly on 390px without overflowing the chip",
		);
		assert.ok(mobileZirconiaHtml.includes("mobile-lab-fdi-construction min-w-0 break-words"));

		const mobileMultiToothHtml = renderToString(
			React.createElement(MobileLabOrderCard, {
				order: {
					...sampleOrder,
					id: "01a21400-0000-7000-8000-00000000ff66",
					constructionType: "Пресс-керамика",
					toothFdi: "24, 25, 26",
					status: "received",
				},
				onSelect: () => {},
			}),
		);
		assert.ok(mobileMultiToothHtml.includes("Зубы 24, 25, 26"), "Multiple teeth must use plural 'Зубы'");
		assert.equal(mobileMultiToothHtml.includes("Зуб 24, 25, 26"), false);

		const mobileZirconiaEnumHtml = renderToString(
			React.createElement(MobileLabOrderCard, {
				order: {
					...sampleOrder,
					id: "01a21400-0000-7000-8000-00000000ee55",
					constructionType: "crown_zirconia",
					toothFdi: "36",
				},
				onSelect: () => {},
			}),
		);
		assert.ok(mobileZirconiaEnumHtml.includes("Коронка цирконий"));
	});

	it("6. MobileLabTimelineHeader keeps strictly 1 compact header row with Filters sheet trigger", () => {
		const headerHtml = renderToString(
			React.createElement(MobileLabTimelineHeader, {
				searchQuery: "",
				setSearchQuery: () => {},
				statusFilter: "in_progress",
				setStatusFilter: () => {},
				filterTabs: [
					{ id: "all", label: "Все", count: 7 },
					{ id: "in_progress", label: "В работе", count: 1 },
				],
				isLoading: false,
				onRefresh: () => {},
				onOpenNewOrder: () => {},
				onOpenTrackerModal: () => {},
				showOrdersControls: true,
				mobileSection: "orders",
				onMobileSectionChange: () => {},
			}),
		);
		assert.ok(headerHtml.includes('data-testid="mobile-lab-section-trigger-btn"'));
		assert.ok(headerHtml.includes('data-testid="mobile-lab-filters-btn"'));
		assert.ok(headerHtml.includes('data-testid="mobile-lab-add-order-btn"'));
		assert.ok(headerHtml.includes('aria-label="Поиск и фильтры (активно: 1)"'), "Active filter count must be announced via aria-label");
		assert.equal(
			headerHtml.includes("mobile-lab-chips-scroller"),
			false,
			"Filter chips must collapse into BottomSheet instead of stacking below topbar",
		);
	});

	it("7. formatLabOrderCode and formatLabOrderDisplayNumber distinguish same-ms UUIDv7 IDs and heal legacy prefixes", () => {
		const idA = "01a21400-0000-7000-8000-00000000aa11";
		const idB = "01a21400-0000-7000-8000-00000000bb22";

		const codeA = formatLabOrderCode({ id: idA });
		const codeB = formatLabOrderCode({ id: idB });
		assert.notEqual(codeA, codeB);
		assert.equal(codeA, "ЗТЛ-0000AA11");
		assert.equal(codeB, "ЗТЛ-0000BB22");
		assert.equal(codeA.includes("01A214"), false);

		assert.equal(formatLabOrderCode({ id: idA, orderNumber: "ЗТЛ-01A214" }), "ЗТЛ-0000AA11");
		assert.equal(formatLabOrderCode({ id: idB, orderNumber: "ЗТЛ-01A21400" }), "ЗТЛ-0000BB22");
		assert.equal(formatLabOrderCode({ id: idA, orderNumber: "ЛАБ-2612-ABCDEF12" }), "ЛАБ-2612-ABCDEF12");
		assert.equal(formatLabOrderCode({ id: "123456", orderNumber: "ЗТЛ-123456" }), "ЗТЛ-123456");
		assert.equal(formatLabOrderCode({}, { prefix: "#", emptyLabel: "" }), "");

		assert.equal(formatLabOrderDisplayNumber({ id: idA, orderNumber: "ЗТЛ-01A21400" }), "ЗТЛ-AA11");
		assert.equal(formatLabOrderDisplayNumber({ id: idB, orderNumber: "ЗТЛ-01A21400" }), "ЗТЛ-BB22");
		assert.equal(formatLabOrderDisplayNumber({ id: "123456", orderNumber: "ЗТЛ-123456" }), "ЗТЛ-123456");
	});
});
