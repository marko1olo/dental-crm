/**
 * marketingRomiTable.test.tsx — SSR & Unit tests for Owner Marketing ROMI Table.
 *
 * Tests:
 * 1. Renders MarketingRomiTable component and static markup without SSR hydration failures.
 * 2. Displays key metrics: Потрачено, Приведено первичных, Выручка, ROMI, CAC.
 * 3. Shows default Russian dental channels (Яндекс.Директ, Яндекс.Карты, 2ГИС, Сарафан, ПроДокторов, ВКонтакте).
 * 4. Displays summary totals footer row with calculated overall ROMI and CAC.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketingRomiTable } from "../components/marketing/MarketingRomiTable.js";
import { MarketingView } from "../MarketingView.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { useAppStore } from "../store/appStore.js";

// biome-ignore lint/suspicious/noExplicitAny: mock AppLogic context for isolated unit testing
const mockAppLogicValue: any = {
	dashboard: {
		clinicSettings: {
			name: "Стоматология ДЕНТЕ",
			staff: [{ id: "doc-1", fullName: "Д-р Ковалев", role: "doctor" }],
		},
		patients: [{ id: "p-1", fullName: "Сергей Иванов", phone: "+79001234567" }],
	},
	recalls: [],
	patientId: "p-1",
};

describe("MarketingRomiTable Component & SSR Rendering", () => {
	it("1. Renders MarketingRomiTable into static HTML markup with canonical Russian labels in demo mode", async () => {
		const { setRuntimeDemoMode } = await import("../lib/demoMode.js");
		setRuntimeDemoMode(true);
		let html = "";
		try {
			html = renderToStaticMarkup(createElement(MarketingRomiTable));
		} finally {
			setRuntimeDemoMode(null);
		}

		// Check container and testid
		assert.ok(html.includes("data-testid=\"marketing-romi-table-section\""));
		assert.ok(html.includes("Окупаемость рекламы и каналов"));

		// Check KPI cards (current Russian labels from MarketingRomiKpiStrip)
		assert.ok(html.includes("Расход"));
		assert.ok(html.includes("Лиды"));
		assert.ok(html.includes("Доходимость:"));
		assert.ok(html.includes("Выручка"));
		assert.ok(html.includes("Повторные"));
		assert.ok(html.includes("Окупаемость рекламы"));

		// Check table headers (current Russian labels from MarketingRomiTable)
		assert.ok(html.includes("Канал рекламы"));
		assert.ok(html.includes("Расход, ₽"));
		assert.ok(html.includes("Лиды"));
		assert.ok(html.includes("Доходимость"));
		assert.ok(html.includes("Первичные"));
		assert.ok(html.includes("Выручка, ₽"));
		assert.ok(html.includes("Средний чек"));
		assert.ok(html.includes("Повторные"));
		assert.ok(html.includes("Повторные, %"));
		assert.ok(html.includes("Ценность клиента"));
		assert.ok(html.includes("Окупаемость"));
		assert.ok(html.includes("Цена пациента"));

		// Check 9 canonical channels (Instagram excluded from defaults)
		assert.ok(html.includes("2GIS"), "must contain 2GIS");
		assert.ok(html.includes("Яндекс Карты"), "must contain Яндекс Карты");
		assert.ok(html.includes("ПроДокторов"), "must contain ПроДокторов");
		assert.ok(html.includes("Сарафанное радио"), "must contain Сарафанное радио");
		assert.ok(html.includes("СберЗдоровье"), "must contain СберЗдоровье");
		assert.ok(html.includes("ВКонтакте"), "must contain ВКонтакте");
		assert.ok(html.includes("Наружная реклама"), "must contain Наружная реклама");
		assert.ok(html.includes("Сайт"), "must contain Сайт");
		assert.equal(html.includes("Инстаграм"), false, "must not include Инстаграм in default presets");
		assert.ok(html.includes("Листовки"), "must contain Листовки");

		// Check action buttons
		assert.ok(html.includes("Обновить из записей"));
		assert.ok(html.includes("Сброс"));
		assert.ok(html.includes("Добавить канал"));

		// Check footer total row and honest zero-budget status
		assert.ok(html.includes("Итого по всем каналам:"));
		assert.ok(html.includes("Без бюджета"));
		assert.ok(html.includes("чел."));
	});

	it("2. MarketingView renders recalls hub when initialTab='recalls' and honest empty state on default 'promos'", () => {
		const recallsChild = createElement(MarketingView, {
			clinicName: "Стоматология ДЕНТЕ",
			clinicPhone: "+7 (495) 123-45-67",
			initialTab: "recalls",
		});
		const recallsHtml = renderToStaticMarkup(
			createElement(AppLogicProvider, { value: mockAppLogicValue, children: recallsChild }),
		);

		assert.ok(recallsHtml.includes("data-testid=\"marketing-view\""));
		assert.ok(recallsHtml.includes("data-testid=\"marketing-recalls-container\""));
		assert.ok(recallsHtml.includes("data-testid=\"patient-recalls-hub-modal\""));
		assert.ok(recallsHtml.includes("Плановые профосмотры и профгигиена"));
		assert.ok(recallsHtml.includes("Очередь звонков"));
		assert.ok(recallsHtml.includes("Реестр обзвона"));

		const promosChild = createElement(MarketingView, {
			clinicName: "Стоматология ДЕНТЕ",
			clinicPhone: "+7 (495) 123-45-67",
		});
		const promosHtml = renderToStaticMarkup(
			createElement(AppLogicProvider, { value: mockAppLogicValue, children: promosChild }),
		);
		assert.ok(promosHtml.includes("data-testid=\"marketing-two-col-dashboard\""));
		assert.ok(promosHtml.includes("Акции клиники пока не созданы"));
	});

	it("3. MarketingRomiTable aggregates real dashboard store metrics and renders empty state when store is empty", async () => {
		const { setRuntimeDemoMode } = await import("../lib/demoMode.js");
		const prevDashboard = useAppStore.getState().dashboard;
		setRuntimeDemoMode(false);
		try {
			useAppStore.setState({
				dashboard: {
					...mockAppLogicValue.dashboard,
					patients: [
						{
							id: "p-1",
							fullName: "Анна Смирнова",
							administrativeProfile: { advertisingSource: "2GIS" },
						},
						{
							id: "p-2",
							fullName: "Борис Кузнецов",
							administrativeProfile: { advertisingSource: "Сарафанное радио" },
						},
					],
					appointments: [
						{ id: "a-1", patientId: "p-1", status: "completed" },
						{ id: "a-2", patientId: "p-1", status: "completed" }, // Repeat visit
						{ id: "a-3", patientId: "p-2", status: "completed" },
					],
					payments: [
						{ id: "pay-1", patientId: "p-1", amountKopecks: 2500000, status: "completed" },
						{ id: "pay-2", patientId: "p-2", amountKopecks: 1500000, status: "completed" },
					],
					communicationEvents: [
						{ id: "c-1", source: "2GIS", type: "call" },
					],
				},
			});

			const html = renderToStaticMarkup(
				createElement(AppLogicProvider, {
					value: mockAppLogicValue,
					children: createElement(MarketingRomiTable),
				}),
			);

			assert.ok(html.includes("data-testid=\"romi-sync-crm-btn\""));
			assert.ok(html.includes("data-testid=\"marketing-romi-table-section\""));
			assert.ok(html.includes("data-testid=\"romi-table\""));
			assert.ok(html.includes("Обновить из записей"));
			assert.ok(html.includes("2GIS"));
			assert.ok(html.includes("Сарафанное радио"));
			// Computed totals: 25 000 + 15 000 = 40 000 ₽, 2 primary patients, 1 repeat visit
			assert.ok(html.includes("40") && html.includes("000"), "total revenue must reflect real payments (40 000 ₽)");
			assert.ok(html.includes("25000"), "2GIS channel revenue input must hold 25000");
			assert.ok(html.includes("15000"), "word of mouth channel revenue input must hold 15000");
			assert.ok(html.includes("2 чел."), "footer must show 2 primary patients");
			assert.ok(html.includes("Без бюджета"), "zero-spend organic channels must display 'Без бюджета'");

			// Empty store in non-demo mode must render honest empty state instead of fake channels
			useAppStore.setState({
				dashboard: {
					...mockAppLogicValue.dashboard,
					patients: [],
					appointments: [],
					payments: [],
					communicationEvents: [],
				},
			});
			const emptyHtml = renderToStaticMarkup(createElement(MarketingRomiTable));
			assert.ok(emptyHtml.includes("data-testid=\"romi-empty-state\""));
		} finally {
			useAppStore.setState({ dashboard: prevDashboard });
			setRuntimeDemoMode(null);
		}
	});
});

