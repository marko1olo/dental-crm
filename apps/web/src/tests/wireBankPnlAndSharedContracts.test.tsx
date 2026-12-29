import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ManagerialPnlModalAssembler } from "../components/finance/pnl/dashboardModules/ManagerialPnlModalAssembler.js";
import { PnlExpensesJournalSection } from "../components/finance/pnl/dashboardModules/PnlExpensesJournalSection.js";
import {
	BankStatementsModalContent,
	encodeBankStatementFilePayload,
} from "../components/finance/toolbar/BankStatementsModalContent.js";
import { FinanceToolbarMenu } from "../components/finance/toolbar/FinanceToolbarMenu.js";
import { SettingsMoreActionsDropdown } from "../views/settingsView/SettingsMoreActionsDropdown.js";

describe("Wire Bank Statements & P&L Expenses Journal (6G)", () => {
	it("FinanceToolbarMenu renders clean trigger and keeps modal closed by default", () => {
		const html = renderToStaticMarkup(
			React.createElement(FinanceToolbarMenu, {
				isFinanceOptionsOpen: false,
				onToggleFinanceOptions: () => {},
				onCloseFinanceOptions: () => {},
				onOpenPnl: () => {},
				onGoToDocuments: () => {},
				onOpenCashbox: () => {},
				isCashShiftOpen: false,
				onToggleCashShift: () => {},
				userRole: "owner",
			}),
		);
		assert.ok(html.includes('data-testid="finance-toolbar-options-btn"'));
		assert.ok(html.includes('aria-haspopup="menu"'));
		assert.equal(html.includes("bank-statement-upload-modal"), false);

		const settingsHtml = renderToStaticMarkup(
			React.createElement(SettingsMoreActionsDropdown, {}),
		);
		assert.ok(settingsHtml.includes('data-testid="btn-settings-more-actions"'));
		assert.ok(settingsHtml.includes('aria-haspopup="menu"'));
		assert.ok(settingsHtml.includes('aria-expanded="false"'));
		assert.ok(settingsHtml.includes("Ещё"));
	});

	it("PnlExpensesJournalSection stays collapsed by default and uses clean Russian without ellipsis", () => {
		const html = renderToStaticMarkup(
			React.createElement(PnlExpensesJournalSection, {
				fromDate: "2026-10-01",
				toDate: "2026-12-31",
				refreshKey: 0,
			}),
		);
		assert.ok(html.includes('data-testid="pnl-expenses-journal-section"'));
		assert.ok(html.includes('data-testid="pnl-expenses-journal-toggle"'));
		assert.ok(html.includes("Журнал расходов за период"));
		assert.equal(html.includes("Загружаем операции"), false);
		assert.equal(html.includes("…"), false);
	});

	it("ManagerialPnlModalAssembler denies registrar (0px journal) while keeping P&L gated by RBAC", () => {
		const registrarHtml = renderToStaticMarkup(
			React.createElement(ManagerialPnlModalAssembler, {
				isOpen: true,
				onClose: () => {},
				workspaceRole: "registrar",
				clinicMode: "small_clinic",
			}),
		);
		assert.ok(registrarHtml.includes('data-testid="pnl-rbac-restricted"'));
		assert.equal(registrarHtml.includes('data-testid="pnl-expenses-journal-section"'), false);

		const doctorMultiHtml = renderToStaticMarkup(
			React.createElement(ManagerialPnlModalAssembler, {
				isOpen: true,
				onClose: () => {},
				workspaceRole: "doctor",
				clinicMode: "small_clinic",
			}),
		);
		assert.ok(doctorMultiHtml.includes('data-testid="pnl-rbac-restricted"'));
		assert.equal(doctorMultiHtml.includes('data-testid="pnl-expenses-journal-section"'), false);
	});

	it("BankStatementsModalContent renders single upload prompt, active-voice hint, and >=44px mobile refresh target", () => {
		const html = renderToStaticMarkup(
			React.createElement(BankStatementsModalContent, { open: false }),
		);
		assert.ok(html.includes("Выберите выписку 1С (.txt, .csv) с устройства"));
		assert.ok(html.includes("Система сверит операции из файла с расходами и счетами клиники."));
		assert.equal(html.includes("Перетащите"), false, "Must not duplicate drag-and-drop prompt");
		assert.equal(html.includes("автоматически сопоставятся"), false);
		assert.ok(html.includes("max-[769px]:min-h-[44px]"));
		assert.ok(html.includes("max-[769px]:h-11"));
	});

	it("encodeBankStatementFilePayload preserves UTF-8 and encodes non-UTF-8 Windows-1251 bytes as base64", () => {
		const utf8Bytes = new TextEncoder().encode("1CClientBankExchange\nПлательщик=ООО Улыбка");
		const utf8Result = encodeBankStatementFilePayload(utf8Bytes, "utf8.txt");
		assert.equal(utf8Result.contentEncoding, "utf-8");
		assert.ok(utf8Result.content.includes("ООО Улыбка"));

		// Windows-1251 bytes for "ООО" = [0xCE, 0xCE, 0xCE] (invalid UTF-8 sequence)
		const cp1251Bytes = new Uint8Array([0x41, 0x3d, 0xce, 0xce, 0xce]);
		const cp1251Result = encodeBankStatementFilePayload(cp1251Bytes, "cp1251.txt");
		assert.equal(cp1251Result.contentEncoding, "base64-windows-1251");
		const decoded = new TextDecoder("windows-1251").decode(
			Buffer.from(cp1251Result.content, "base64"),
		);
		assert.equal(decoded, "A=ООО");
	});
});
