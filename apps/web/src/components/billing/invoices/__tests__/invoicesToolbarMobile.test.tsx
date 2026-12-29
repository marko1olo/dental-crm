import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvoicesToolbar, InvoicesToolbarMoreMenu } from "../InvoicesToolbar";

describe("InvoicesToolbar mobile reachability", () => {
	it("exposes Shift, Fiscal control, Installments, and Print in the overflow menu with >=44px mobile touch targets", () => {
		const toolbarHtml = renderToStaticMarkup(
			React.createElement(InvoicesToolbar, {
				invoices: [],
				filterTab: "all",
				setFilterTab: () => {},
				searchQuery: "",
				setSearchQuery: () => {},
				onOpenCreate: () => {},
				onOpenCashDrawer: () => {},
				onOpenShift: () => {},
				onOpenInstallments: () => {},
				onOpenFiscalControl: () => {},
				isToolbarMenuOpen: false,
				setIsToolbarMenuOpen: () => {},
				toolbarMenuRef: { current: null },
				onPrintRegistry: () => {},
			}),
		);
		assert.equal(toolbarHtml.includes('data-testid="invoices-toolbar-options-btn"'), true);
		assert.equal(toolbarHtml.includes('data-testid="btn-invoices-open-shift-modal"'), true);
		assert.equal(toolbarHtml.includes('data-testid="btn-invoices-open-installments"'), true);

		const menuHtml = renderToStaticMarkup(
			React.createElement(InvoicesToolbarMoreMenu, {
				onOpenShift: () => {},
				onOpenFiscalControl: () => {},
				onOpenInstallments: () => {},
				onPrintRegistry: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(menuHtml.includes('data-testid="btn-invoices-open-shift-mobile"'), true);
		assert.equal(menuHtml.includes('data-testid="btn-invoices-open-fiscal-control-mobile"'), true);
		assert.equal(menuHtml.includes('data-testid="btn-invoices-open-installments-mobile"'), true);
		assert.equal(menuHtml.includes('data-testid="btn-print-invoices-registry"'), true);
		assert.equal(menuHtml.includes("Смена"), true);
		assert.equal(menuHtml.includes("Сверка и чеки"), true);
		assert.equal(menuHtml.includes("Рассрочки"), true);
		assert.equal(menuHtml.includes("Печать реестра"), true);
		assert.equal(menuHtml.includes("max-md:min-h-[44px]"), true);
		assert.equal((menuHtml.match(/\bmd:hidden\b/g) ?? []).length, 3);
	});

	it("omits fiscal control item when callback is not provided", () => {
		const menuHtml = renderToStaticMarkup(
			React.createElement(InvoicesToolbarMoreMenu, {
				onOpenShift: () => {},
				onOpenInstallments: () => {},
				onPrintRegistry: () => {},
				onClose: () => {},
			}),
		);
		assert.equal(menuHtml.includes('data-testid="btn-invoices-open-shift-mobile"'), true);
		assert.equal(menuHtml.includes('data-testid="btn-invoices-open-installments-mobile"'), true);
		assert.equal(menuHtml.includes('data-testid="btn-invoices-open-fiscal-control-mobile"'), false);
	});
});
