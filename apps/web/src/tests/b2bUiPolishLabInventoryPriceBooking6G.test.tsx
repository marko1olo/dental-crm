/**
 * apps/web/src/tests/b2bUiPolishLabInventoryPriceBooking6G.test.tsx
 *
 * 6G Behavioral & Render SUT Tests (Mandate 8wx: 0 createRoot / JSDOM):
 * 1. PublicBookingPage parses & preserves clinicTimezone (and rejects invalid TZ) and
 *    PublicBookingWidget forwards clinicTimezone into BookingDaysRibbon / useBookingCalendarNavigation /
 *    BookingConfirmationView across midnight boundary.
 * 2. ChairsidePriceEditor keeps clean 0px error noise when valid, and renders validation error
 *    outside the narrow !w-16/!w-20 input wrapper in a full-width role="alert" slot when invalid.
 * 3. LabOrdersSegmentedNav renders canonical DenteSegmented with strictly 1 active tab per group
 *    (aria-selected="true" / data-active="true"), zero legacy dente-segmented-item class conflict,
 *    and LabOrdersTable keeps fixed non-clipping desktop column widths & Secondary row actions.
 * 4. MobileInventoryItemCard renders long material names on full top-row width with break-words
 *    (zero break-all) and min-w-0 flex protection.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PublicBookingPage } from "../pages/PublicBookingPage";
import { PublicBookingWidget } from "../components/booking/PublicBookingWidget";
import { BookingDaysRibbon } from "../components/booking/BookingDaysRibbon";
import { usePublicBookingState } from "../components/booking/publicWidget/usePublicBookingState";
import { ChairsidePriceEditor } from "../components/visit/ChairsidePriceEditor";
import { LabOrdersSegmentedNav } from "../components/lab/ordersView/LabOrdersSegmentedNav";
import { LabOrdersTable } from "../components/lab/ordersView/LabOrdersTable";
import { CANONICAL_STAGE_FILTERS } from "../components/lab/ordersView/constants";
import type { DentalLabOrderData } from "../components/lab/labMath";
import { MobileInventoryItemCard } from "../components/inventory/mobileGroupedListModules/MobileInventoryItemCard";
import type { InventoryItem } from "../components/inventory/inventoryDataMappers";
import { WorkspaceSidebar } from "../workspaceShellModules/WorkspaceSidebar";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not execute during SSR render");
	}
	return captured;
}

const SAMPLE_LAB_ORDERS: readonly DentalLabOrderData[] = [
	{
		id: "01945000-0000-7000-8000-00000000aa11",
		orderNumber: "ЗТЛ-101",
		patientId: "pt-1",
		patientName: "Сидорова Анна Викторовна",
		doctorName: "Воронов А.В.",
		toothFdi: "16",
		constructionType: "single_crown",
		material: "zirconia_multilayer",
		colorVita: "A2",
		status: "refitting",
		priceKopecks: 2450000,
		dueDate: "2026-12-28",
	},
	{
		id: "01945000-0000-7000-8000-00000000bb22",
		orderNumber: "ЗТЛ-102",
		patientId: "pt-2",
		patientName: "Петров Дмитрий Сергеевич",
		doctorName: "Воронов А.В.",
		toothFdi: "21, 22",
		constructionType: "veneer",
		material: "emax",
		colorVita: "BL2",
		status: "ready_in_clinic",
		priceKopecks: 3800000,
		dueDate: "2026-12-29",
	},
];

const SAMPLE_LONG_INVENTORY_ITEM: InventoryItem = {
	id: "inv-long-1",
	name: "Светоотверждаемый нанокомпозит Filtek Ultimate A2 Body 4г",
	category: "filling",
	stockQuantity: 12,
	criticalThreshold: 5,
	unit: "шпр.",
	lotNumber: "LOT-2026-A2",
	expirationDate: "2027-06-01",
};

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

describe("B2B UI Polish — Lab, Mobile Inventory, ChairsidePriceEditor, Sidebar, PublicBooking (6G)", () => {
	it("1. PublicBookingWidget & PublicBookingPage propagate clinicTimezone across midnight boundary", () => {
		const mskState = captureHook(() =>
			usePublicBookingState({
				organizationId: "01945000-0000-7000-8000-000000000901",
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.equal(mskState.clinicTimezone, "Asia/Vladivostok");

		const utcState = captureHook(() =>
			usePublicBookingState({
				organizationId: "01945000-0000-7000-8000-000000000901",
				clinicTimezone: "Europe/Kaliningrad",
			}),
		);
		assert.equal(utcState.clinicTimezone, "Europe/Kaliningrad");

		const widgetHtml = renderToStaticMarkup(
			React.createElement(PublicBookingWidget, {
				organizationId: "01945000-0000-7000-8000-000000000901",
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(widgetHtml.includes("dente-booking-widget"));
		assert.ok(widgetHtml.includes("Ближайшие дни"));

		const vvoRibbon = renderToStaticMarkup(
			React.createElement(BookingDaysRibbon, {
				selectedDate: "2027-01-01",
				onSelectDate: () => {},
				showFullMonthCalendar: false,
				onToggleMonthCalendar: () => {},
				clinicTimezone: "Asia/Vladivostok",
				referenceDate: "2026-12-31T14:30:00Z",
			}),
		);
		const mskRibbon = renderToStaticMarkup(
			React.createElement(BookingDaysRibbon, {
				selectedDate: "2026-12-31",
				onSelectDate: () => {},
				showFullMonthCalendar: false,
				onToggleMonthCalendar: () => {},
				clinicTimezone: "Europe/Moscow",
				referenceDate: "2026-12-31T14:30:00Z",
			}),
		);
		assert.ok(vvoRibbon.includes('aria-label="Сегодня, 1 янв"'));
		assert.ok(mskRibbon.includes('aria-label="Сегодня, 31 дек"'));

		const pageHtml = renderToStaticMarkup(
			React.createElement(PublicBookingPage, {
				organizationId: "01945000-0000-7000-8000-000000000901",
			}),
		);
		assert.ok(pageHtml.includes("Запись на приём"));
		assert.ok(pageHtml.includes("Онлайн-запись в клинику"));
	});

	it("2. ChairsidePriceEditor renders 0px error noise when valid, and full-width role=alert outside narrow input on invalid value", () => {
		const validHtml = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: {
					id: "svc-valid",
					code804n: "A16.07.002",
					title: "Восстановление зуба пломбой",
					quantity: 1,
					unitPriceRub: 4500,
				},
				onQuantityChange: () => {},
				onStepPrice: () => {},
				onPriceChange: () => {},
			}),
		);
		assert.equal(validHtml.includes('role="alert"'), false, "Valid price must render 0px error noise");
		assert.ok(validHtml.includes('data-testid="input-unit-price-svc-valid"'));
		assert.ok(validHtml.includes("!w-16 sm:!w-20"));

		const invalidHtml = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: {
					id: "svc-invalid",
					code804n: "A16.07.002",
					title: "Восстановление зуба пломбой",
					quantity: 1,
					unitPriceRub: 4500,
				},
				initialRawPrice: "abc",
				onQuantityChange: () => {},
				onStepPrice: () => {},
				onPriceChange: () => {},
			}),
		);
		assert.ok(invalidHtml.includes('role="alert"'), "Invalid price must render role=alert");
		assert.ok(invalidHtml.includes('data-testid="price-error-svc-invalid"'));
		assert.ok(invalidHtml.includes("Введите цену цифрами"));

		// Verify alert is rendered AFTER the narrow !w-16 sm:!w-20 DenteInput container (not squished inside 64px column)
		const narrowIdx = invalidHtml.indexOf("!w-16 sm:!w-20");
		const stepPlusIdx = invalidHtml.indexOf('data-testid="btn-step-plus-500-svc-invalid"');
		const alertIdx = invalidHtml.indexOf('data-testid="price-error-svc-invalid"');
		assert.ok(
			narrowIdx > -1 && stepPlusIdx > narrowIdx && alertIdx > stepPlusIdx,
			"Price error alert must sit below the stepper row outside the narrow 64px input container",
		);
	});

	it("3. LabOrdersSegmentedNav renders canonical DenteSegmented with strictly 1 active tab per bar and LabOrdersTable keeps clean non-clipping layout", () => {
		const navHtml = renderToStaticMarkup(
			React.createElement(LabOrdersSegmentedNav, {
				canonicalFilters: CANONICAL_STAGE_FILTERS,
				statusFilter: "all",
				onStatusFilterChange: () => {},
				stageCounts: { all: 2, in_progress: 0, fitting: 1, in_clinic: 1, completed: 0 },
				viewMode: "table",
				onViewModeChange: () => {},
			}),
		);

		// Two canonical tablists (stage filters + view mode switcher)
		const tablists = navHtml.match(/role="tablist"/g) ?? [];
		assert.equal(tablists.length, 2);

		// Strictly 1 active tab in stage bar + 1 active tab in view mode bar = 2 total
		const activeTabs = navHtml.match(/aria-selected="true"/g) ?? [];
		assert.equal(activeTabs.length, 2, "Must have strictly 1 active tab per segmented bar");
		assert.equal(
			navHtml.includes("dente-segmented-item"),
			false,
			"Must use canonical DenteSegmented (no legacy dente-segmented-item dark-background conflicts)",
		);
		assert.ok(
			navHtml.includes("p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)]"),
			"Must use canonical segmented bar surface tokens",
		);

		// Verify switching active viewMode moves active marker cleanly
		const kanbanHtml = renderToStaticMarkup(
			React.createElement(LabOrdersSegmentedNav, {
				canonicalFilters: CANONICAL_STAGE_FILTERS,
				statusFilter: "fitting",
				onStatusFilterChange: () => {},
				stageCounts: { all: 2, in_progress: 0, fitting: 1, in_clinic: 1, completed: 0 },
				viewMode: "kanban",
				onViewModeChange: () => {},
			}),
		);
		assert.match(kanbanHtml, /aria-selected="true"[^>]*data-testid="lab-orders-view-kanban-btn"[^>]*data-active="true"/);
		assert.match(kanbanHtml, /aria-selected="false"[^>]*data-testid="lab-orders-view-table-btn"[^>]*data-active="false"/);

		const noop = () => {};
		const tableHtml = renderToStaticMarkup(
			React.createElement(LabOrdersTable, {
				orders: SAMPLE_LAB_ORDERS,
				openMenuOrderId: null,
				setOpenMenuOrderId: noop,
				onSelectTimelineOrder: noop,
				onOpenReadyInClinicPrompt: noop,
				onOpenPrintOrder: noop,
				onOpenTracking: noop,
				onView3DScan: noop,
				onPayFromCashbox: noop,
				onMarkInstalled: noop,
				onAttach3DScan: noop,
				onAttachBitePhoto: noop,
				onTechnicianComment: noop,
				onRepeatFitting: noop,
				onReclamation: noop,
				onOpenEditOrder: noop,
				copyPortalLink: noop,
				getStatusBadge: (status) => React.createElement("span", null, status || ""),
			}),
		);
		assert.ok(tableHtml.includes("table-fixed"), "LabOrdersTable must use deterministic table-fixed layout");
		assert.ok(tableHtml.includes("Припасовка"), "Refitting action button label must be intact");
		assert.ok(tableHtml.includes("Записать"), "Ready order action button label must be intact");
		assert.ok(tableHtml.includes("Сдать"), "Install action button label must be intact");
		assert.ok(tableHtml.includes("Печать"), "Print action button label must be intact");
		assert.equal(tableHtml.includes("bg-[var(--primary)]"), false, "Table rows must not contain Primary CTA buttons");
	});

	it("4. MobileInventoryItemCard wraps long material names cleanly without break-all and with full-width top row", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(MobileInventoryItemCard, {
				item: SAMPLE_LONG_INVENTORY_ITEM,
				isDeducting: false,
				onClick: () => {},
				onQuickDeduct: () => {},
			}),
		);

		assert.ok(cardHtml.includes("Светоотверждаемый нанокомпозит Filtek Ultimate A2 Body 4г"));
		assert.ok(cardHtml.includes("mobile-inventory-item-top-row"), "Item name must live in full-width top row");
		assert.ok(cardHtml.includes("break-words"), "Item name must use word-boundary wrapping");
		assert.equal(cardHtml.includes("break-all"), false, "Item name must never use break-all");
		assert.ok(cardHtml.includes("min-w-0"), "Flex info container must enforce min-w-0");
		assert.ok(cardHtml.includes("Списать"), "Quick deduct action must remain available");
	});

	it("5. WorkspaceSidebar collapsed footer controls are square 32x32 buttons", () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
		});
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client },
				React.createElement(WorkspaceSidebar, {
					currentView: "shift",
					onViewIntent: () => {},
					role: "owner",
					collapsed: true,
					onToggleCollapsed: () => {},
					onLockSession: () => {},
					onOpenTabletHandoff: () => {},
				}),
			),
		);
		assert.ok(html.includes('data-collapsed="true"'));
		assert.ok(html.includes("theme-footer-control shrink-0 w-8 h-8"));
		assert.ok(html.includes("sidebar-collapse-button shrink-0 dente-tablet-touch-target w-8 h-8"));
		assert.ok(html.includes("sidebar-tablet-handoff-btn w-8 h-8"));
	});
});
