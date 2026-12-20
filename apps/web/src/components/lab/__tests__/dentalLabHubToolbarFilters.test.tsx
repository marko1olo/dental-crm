import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LabOrdersFilterBar } from "../ordersView/LabOrdersFilterBar";

function findElements(
	node: React.ReactNode,
	predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
): Array<React.ReactElement<Record<string, unknown>>> {
	const matches: Array<React.ReactElement<Record<string, unknown>>> = [];
	const visit = (item: React.ReactNode) => {
		if (Array.isArray(item)) {
			for (const child of item) visit(child);
			return;
		}
		if (!React.isValidElement<Record<string, unknown>>(item)) return;
		if (predicate(item)) matches.push(item);
		if (item.props?.children !== undefined) {
			visit(item.props.children as React.ReactNode);
		}
	};
	visit(node);
	return matches;
}

describe("Wave 239 — Canonical Lab Orders Toolbar Filters (SSOT)", () => {
	it("1. LabOrdersFilterBar contains search input, doctor select filter and action buttons", () => {
		const html = renderToStaticMarkup(
			<LabOrdersFilterBar
				metrics={{ total: 12, inProgress: 4, ready: 7, overdue: 1, tryIn: 0, completed: 0 }}
				searchQuery=""
				onSearchChange={() => {}}
				doctorFilter="all"
				onDoctorFilterChange={() => {}}
				doctorsList={["Д-р Смирнов А. В.", "Д-р Иванов И. И."]}
				onOpenPriceMatrix={() => {}}
				onOpenHubModal={() => {}}
				onRefresh={() => {}}
				isLoading={false}
				onOpenNewOrder={() => {}}
			/>,
		);

		assert.equal(html.includes('aria-label="Фильтр по врачу"'), true);
		assert.equal(html.includes("<input"), true);
		assert.equal(html.includes('data-testid="lab-orders-new-order-btn"'), true);
		assert.equal(html.includes('data-testid="btn-open-price-matrix"'), true);
		assert.equal(html.includes('data-testid="lab-orders-kpi-counters"'), true);
		const kpiMatch = /data-testid="lab-orders-kpi-counters"[^>]*class="([^"]*)"|class="([^"]*)"[^>]*data-testid="lab-orders-kpi-counters"/.exec(html);
		const kpiClass = kpiMatch?.[1] ?? kpiMatch?.[2] ?? "";
		assert.equal(kpiClass.split(/\s+/).includes("2xl:flex"), false, "KPI не должны прятаться до 1536px (2xl)");
		assert.equal(kpiClass.split(/\s+/).includes("lg:flex"), true, "KPI должны быть видны с lg (1024px+ / 1366-1440px)");
		assert.equal(html.includes("flex-wrap"), true, "Хедер должен переноситься без выталкивания Primary CTA за правый край");
	});

	it("2. KPI counters are clickable from lg+ (1024px+) and toggle stage filter", () => {
		const filterCalls: string[] = [];
		const tree = LabOrdersFilterBar({
			metrics: { total: 12, inProgress: 4, ready: 7, overdue: 1, tryIn: 0, completed: 0 },
			statusFilter: "all",
			onStatusFilterChange: (next) => filterCalls.push(next),
			searchQuery: "",
			onSearchChange: () => {},
			doctorFilter: "all",
			onDoctorFilterChange: () => {},
			doctorsList: ["Д-р Смирнов А. В."],
			onOpenPriceMatrix: () => {},
			onRefresh: () => {},
			isLoading: false,
			onOpenNewOrder: () => {},
		});

		const [inProgressBtn] = findElements(
			tree,
			(el) => el.props["data-testid"] === "lab-kpi-in_progress",
		);
		const [overdueBtn] = findElements(
			tree,
			(el) => el.props["data-testid"] === "lab-kpi-overdue",
		);
		assert.ok(inProgressBtn, "Кликабельный KPI 'В работе' должен рендериться");
		assert.ok(overdueBtn, "Кликабельный KPI 'Просрочено' должен рендериться при overdue > 0");
		assert.equal(typeof inProgressBtn.props.onClick, "function");
		assert.equal(typeof overdueBtn.props.onClick, "function");

		(inProgressBtn.props.onClick as () => void)();
		(overdueBtn.props.onClick as () => void)();
		assert.deepEqual(filterCalls, ["in_progress", "overdue"]);

		// Повторный клик по активному KPI должен сбрасывать фильтр в "all"
		const activeTree = LabOrdersFilterBar({
			metrics: { total: 12, inProgress: 4, ready: 7, overdue: 1, tryIn: 0, completed: 0 },
			statusFilter: "in_progress",
			onStatusFilterChange: (next) => filterCalls.push(next),
			searchQuery: "",
			onSearchChange: () => {},
			doctorFilter: "all",
			onDoctorFilterChange: () => {},
			doctorsList: ["Д-р Смирнов А. В."],
			onOpenPriceMatrix: () => {},
			onRefresh: () => {},
			isLoading: false,
			onOpenNewOrder: () => {},
		});
		const [activeInProgressBtn] = findElements(
			activeTree,
			(el) => el.props["data-testid"] === "lab-kpi-in_progress",
		);
		assert.ok(activeInProgressBtn);
		assert.equal(activeInProgressBtn.props["aria-pressed"], true);
		(activeInProgressBtn.props.onClick as () => void)();
		assert.deepEqual(filterCalls, ["in_progress", "overdue", "all"]);
	});
});
