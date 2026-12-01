import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LabOrdersSegmentedNav } from "../ordersView/LabOrdersSegmentedNav";
import { CANONICAL_STAGE_FILTERS } from "../ordersView/constants";

describe("Wave 243 — Hub Toolbar Segmented Filters (SSOT)", () => {
	it("1. LabOrdersSegmentedNav renders segmented status filters, stage counts, and active view toggles", () => {
		const html = renderToStaticMarkup(
			<LabOrdersSegmentedNav
				canonicalFilters={CANONICAL_STAGE_FILTERS}
				statusFilter="all"
				onStatusFilterChange={() => {}}
				stageCounts={{ all: 15, in_progress: 5, fitting: 3, in_clinic: 4, completed: 3 }}
				viewMode="table"
				onViewModeChange={() => {}}
			/>,
		);

		assert.equal(html.includes('data-testid="lab-status-filter-all"'), true);
		assert.equal(html.includes('data-active="true" class="dente-segmented-item active" data-testid="lab-status-filter-all"'), true);
		assert.equal(html.includes("Все заказы"), true);
		assert.equal(html.includes("В работе"), true);
		assert.equal(html.includes("Примерка"), true);
		assert.equal(html.includes("В клинике"), true);
		assert.equal(html.includes("Сдано"), true);

		for (const filter of CANONICAL_STAGE_FILTERS) {
			assert.equal(html.includes(`data-testid="lab-status-filter-${filter.id}"`), true);
		}
		assert.equal(html.includes('data-testid="lab-orders-view-table-btn"'), true);
		assert.equal(html.includes('data-testid="lab-orders-view-cards-btn"'), true);
		assert.equal(html.includes('data-testid="lab-orders-view-kanban-btn"'), true);
		assert.equal(html.includes('data-active="true" class="dente-segmented-item active" data-testid="lab-orders-view-table-btn"'), true);
		assert.equal(html.includes('data-active="false" class="dente-segmented-item " data-testid="lab-orders-view-kanban-btn"'), true);

		const kanbanFittingHtml = renderToStaticMarkup(
			<LabOrdersSegmentedNav
				canonicalFilters={CANONICAL_STAGE_FILTERS}
				statusFilter="fitting"
				onStatusFilterChange={() => {}}
				stageCounts={{ all: 15, in_progress: 5, fitting: 3, in_clinic: 4, completed: 3 }}
				viewMode="kanban"
				onViewModeChange={() => {}}
			/>,
		);
		assert.equal(kanbanFittingHtml.includes('data-active="true" class="dente-segmented-item active" data-testid="lab-status-filter-fitting"'), true);
		assert.equal(kanbanFittingHtml.includes('data-active="true" class="dente-segmented-item active" data-testid="lab-orders-view-kanban-btn"'), true);
		assert.equal(kanbanFittingHtml.includes('data-active="false" class="dente-segmented-item " data-testid="lab-orders-view-table-btn"'), true);
	});
});
