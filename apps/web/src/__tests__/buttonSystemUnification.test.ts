import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "node:test";
import { DenteButton } from "../components/ui/DenteButton";
import { BUTTON_CLASSES, getButtonClassName } from "../lib/buttonTokens";
import { SidebarNavList } from "../workspaceShellModules/SidebarNavList";

test("canonical button system design code compliance (Mandates 8am, 8ze)", () => {
	assert.equal(BUTTON_CLASSES.primary.includes("bg-[var(--primary)]"), true);
	assert.equal(BUTTON_CLASSES.primary.includes("text-[var(--primary-fg)]"), true);
	assert.equal(BUTTON_CLASSES.primary.includes("text-white"), false);
	assert.equal(BUTTON_CLASSES.primary.includes("#0d9488"), false);
	assert.equal(BUTTON_CLASSES.secondary.includes("bg-[var(--paper,#ffffff)]"), true);
	assert.equal(BUTTON_CLASSES.secondary.includes("border-[var(--line,#e2e8f0)]"), true);
	assert.equal(BUTTON_CLASSES.secondary.includes("text-[var(--ink)]"), true);
	assert.equal(BUTTON_CLASSES.secondary.includes("--line-dark"), false);
	assert.equal(BUTTON_CLASSES.secondary.includes("--paper-dark"), false);
	assert.equal(BUTTON_CLASSES.secondary.includes("--foreground"), false);
	assert.equal(BUTTON_CLASSES.ghost.includes("hover:bg-slate-100"), true);
	assert.equal(BUTTON_CLASSES.icon.includes("touch:w-11"), true);
	assert.equal(BUTTON_CLASSES.icon.includes("touch:h-11"), true);

	const merged = getButtonClassName("primary", "w-full");
	assert.equal(merged.startsWith(BUTTON_CLASSES.primary), true);
	assert.equal(merged.endsWith(" w-full"), true);
	assert.equal(getButtonClassName("secondary"), BUTTON_CLASSES.secondary);
});

test("DenteButton & SidebarNavList enforce canonical UI Kit design code", () => {
	const primaryHtml = renderToStaticMarkup(
		createElement(DenteButton, { variant: "primary", clinicalAutonomy: true }, "Сохранить"),
	);
	assert.equal(primaryHtml.includes("bg-[var(--primary)]"), true);
	assert.equal(primaryHtml.includes("text-[var(--primary-fg)]"), true);
	assert.equal(primaryHtml.includes("text-white"), false);
	assert.equal(/\sdisabled(?:=|\s|>)/.test(primaryHtml), false);

	const secondaryHtml = renderToStaticMarkup(
		createElement(DenteButton, { variant: "secondary", size: "sm" }, "Отмена"),
	);
	assert.equal(secondaryHtml.includes('data-variant="secondary"'), true);
	assert.equal(secondaryHtml.includes("bg-[var(--paper)]"), false);
	assert.equal(secondaryHtml.includes("border-[var(--line)]"), false);

	const navHtml = renderToStaticMarkup(
		createElement(SidebarNavList, {
			allowedViews: ["schedule", "patients", "inventory"],
			currentView: "schedule",
			reorderItemsCount: 5,
		}),
	);
	assert.equal(navHtml.includes("sidebar-nav-badge"), true);
	assert.equal(navHtml.includes('data-testid="sidebar-inventory-reorder-badge"'), true);
	assert.equal(navHtml.includes('title="Требуется закупка: 5 позиций">5</span>'), true);
	assert.equal(navHtml.includes('aria-current="page"'), true);
	assert.equal(navHtml.includes("bg-amber-500"), false);
});

test("sidebar collapsed mode hides desktop expanded count badges and keeps captions", () => {
	const collapsedNavHtml = renderToStaticMarkup(
		createElement(SidebarNavList, {
			allowedViews: ["schedule", "patients", "inventory"],
			currentView: "schedule",
			collapsed: true,
			reorderItemsCount: 5,
		}),
	);
	assert.equal(collapsedNavHtml.includes("shrink-0 ml-auto"), false);
	assert.equal(collapsedNavHtml.includes("text-[9px] px-1 py-0"), true);
	assert.equal(collapsedNavHtml.includes('aria-current="page"'), true);
});
