import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "vitest";
import { WorkspaceSidebar, getVisibleRailViews } from "../workspaceShellModules/WorkspaceSidebar";
import { SidebarQuickTools } from "../workspaceShellModules/SidebarQuickTools";

test("workspace sidebar footer: renders 2-tier vertical stack hierarchy", () => {
	const html = renderToStaticMarkup(
		React.createElement(WorkspaceSidebar, {
			currentView: "shift",
			onViewIntent: () => {},
			role: "doctor",
			collapsed: false,
			onToggleCollapsed: () => {},
			onLockSession: () => {},
		}),
	);

	assert.equal(html.includes("sidebar-footer-tier--top"), true);
	assert.equal(html.includes("sidebar-footer-tier--bottom"), true);
	assert.equal(html.includes("sidebar-collapse-button"), true);
	assert.equal(
		html.indexOf("sidebar-footer-tier--top") < html.indexOf("sidebar-footer-tier--bottom"),
		true,
		"top tier must precede bottom tier in DOM",
	);
});

test("sidebar ergonomics & collapsed rail state", () => {
	const expandedHtml = renderToStaticMarkup(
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

	const collapsedHtml = renderToStaticMarkup(
		React.createElement(WorkspaceSidebar, {
			currentView: "shift",
			onViewIntent: () => {},
			role: "owner",
			collapsed: true,
			onToggleCollapsed: () => {},
			onLockSession: () => {},
		}),
	);
	assert.equal(collapsedHtml.includes('data-collapsed="true"'), true);
	assert.equal(collapsedHtml.includes('aria-label="Развернуть меню"'), true);
	assert.equal(getVisibleRailViews("doctor", "solo_doctor").length > 0, true);
});

test("sidebar quick tools: renders canonical .nav-item design system & badges cleanly", () => {
	const html = renderToStaticMarkup(
		React.createElement(SidebarQuickTools, {
			collapsed: false,
			tasksCount: 4,
			recallsCount: 2,
		}),
	);

	assert.equal(html.includes('class="nav-item sidebar-quick-tool-btn"'), true);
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
