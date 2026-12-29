import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { test } from "node:test";
import { WorkspaceSidebar, getVisibleRailViews } from "../workspaceShellModules/WorkspaceSidebar";
import { SidebarQuickTools } from "../workspaceShellModules/SidebarQuickTools";

function renderWithQuery(node: React.ReactElement): string {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(QueryClientProvider, { client }, node),
	);
}

test("workspace sidebar footer: renders 2-tier vertical stack hierarchy and unified 32px desktop buttons", () => {
	const html = renderWithQuery(
		React.createElement(WorkspaceSidebar, {
			currentView: "shift",
			onViewIntent: () => {},
			role: "doctor",
			collapsed: false,
			onToggleCollapsed: () => {},
			onLockSession: () => {},
			onOpenTabletHandoff: () => {},
		}),
	);

	assert.equal(html.includes("sidebar-footer-tier--top"), true);
	assert.equal(html.includes("sidebar-footer-tier--bottom"), true);
	assert.equal(html.includes("sidebar-collapse-button"), true);
	assert.equal(html.includes("sidebar-footer-theme-switcher-btn"), true);
	assert.equal(html.includes("clinic-control-center-trigger"), true);
	assert.equal(html.includes("sidebar-tablet-handoff-btn"), true);
	assert.equal(
		html.indexOf("sidebar-footer-tier--top") < html.indexOf("sidebar-footer-tier--bottom"),
		true,
		"top tier must precede bottom tier in DOM",
	);
	assert.equal(html.includes("dnt-clinic-control-wrapper--sidebar"), true);
	assert.equal(html.includes("animate-pulse"), false, "online pill dot must stay quiet without animate-pulse");
	assert.equal(html.includes("icon-button sidebar-collapse-button"), false, "legacy icon-button must not override 32px DenteButton");
});

test("sidebar ergonomics & collapsed rail state", () => {
	const expandedHtml = renderWithQuery(
		React.createElement(WorkspaceSidebar, {
			currentView: "shift",
			onViewIntent: () => {},
			role: "owner",
			collapsed: false,
			onToggleCollapsed: () => {},
			onLockSession: () => {},
		}),
	);
	assert.equal(expandedHtml.includes('data-collapsed="false"'), true);
	assert.equal(expandedHtml.includes('aria-label="Свернуть меню"'), true);

	const collapsedHtml = renderWithQuery(
		React.createElement(WorkspaceSidebar, {
			currentView: "shift",
			onViewIntent: () => {},
			role: "owner",
			collapsed: true,
			onToggleCollapsed: () => {},
			onLockSession: () => {},
			onOpenTabletHandoff: () => {},
		}),
	);
	assert.equal(collapsedHtml.includes('data-collapsed="true"'), true);
	assert.equal(collapsedHtml.includes('aria-label="Развернуть меню"'), true);
	assert.equal(collapsedHtml.includes("w-8 h-8"), true, "collapsed footer controls must be 32x32 squares");
	assert.equal(getVisibleRailViews("doctor", "solo_doctor").length > 0, true);

	for (const backOfficeRole of ["accountant", "marketer", "dental_technician", "call_center"] as const) {
		const hiddenHtml = renderWithQuery(
			React.createElement(WorkspaceSidebar, {
				currentView: "shift",
				onViewIntent: () => {},
				role: backOfficeRole,
				collapsed: false,
				onToggleCollapsed: () => {},
				onLockSession: () => {},
				onOpenTabletHandoff: () => {},
			}),
		);
		assert.equal(
			hiddenHtml.includes("sidebar-tablet-handoff-btn"),
			false,
			`back-office role ${backOfficeRole} must not see chairside tablet handoff button`,
		);
	}
});

test("sidebar quick tools: renders canonical .nav-item design system & badges cleanly", () => {
	const html = renderToStaticMarkup(
		React.createElement(SidebarQuickTools, {
			collapsed: false,
			tasksCount: 4,
			recallsCount: 2,
		}),
	);

	assert.equal(html.includes("nav-item sidebar-quick-tool-btn"), true);
	assert.equal(html.includes("Передача этапов"), true);
	assert.equal(html.includes("Повторные вызовы"), true);
	assert.equal(html.includes(">Задачи</span>"), true);
	assert.equal(html.includes(">Осмотры</span>"), true);
	assert.equal(html.includes("sidebar-quick-tool-badge"), true);
	assert.equal(html.includes('data-testid="sidebar-tasks-count-badge"'), true);
	assert.equal(html.includes("sidebar-quick-tool-btn--collapsed"), false);
	assert.equal(html.includes("sidebar-quick-tool-btn--expanded"), false);
	assert.equal(html.includes("text-[var(--teal"), false);
	assert.equal(html.includes("bg-amber-"), false);
});
