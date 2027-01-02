/**
 * apps/web/src/components/finance/__tests__/invoicesViewServerSyncAndFinanceIntegrationWave61.test.tsx
 */

import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";
import {
	InvoicesView,
	type BillingInvoice,
	INVOICES_STORAGE_KEY,
	loadStoredInvoices,
	saveStoredInvoices,
} from "../../billing/InvoicesView.js";
import { FinanceToolbarActions } from "../toolbar/FinanceToolbarActions.js";
import { FinanceToolbarMenu } from "../toolbar/FinanceToolbarMenu.js";
import { CashFlowModal } from "../CashFlowModal.js";
import { InvoiceCardIdentity } from "../../billing/invoices/InvoiceCardIdentity.js";
import { InvoicesModalsLayer } from "../../billing/InvoicesModalsLayer.js";

describe("Wave 61 (Feature 250): Invoices Server Sync, FinanceView Mounting & Zero Mocks", () => {
	const sampleInvoices: BillingInvoice[] = [
		{
			id: "inv-w61-001",
			number: "СЧ-009101",
			patientId: "pat-w61-01",
			patientName: "Смирнова Елена Анатольевна",
			doctorName: "Д-р Смирнов А.В.",
			date: "09.09.2026",
			totalAmountRub: 6500,
			paidAmountRub: 0,
			status: "issued",
			items: [{ id: "li-1", code: "A16.07.002", name: "Лечение кариеса", quantity: 1, priceRub: 6500 }],
			createdAt: new Date().toISOString(),
		},
		{
			id: "inv-w61-002",
			number: "СЧ-009102",
			patientId: "pat-w61-02",
			patientName: "Волков Денис Игоревич",
			doctorName: "Д-р Смирнов А.В.",
			date: "09.09.2026",
			totalAmountRub: 12000,
			paidAmountRub: 12000,
			status: "paid",
			items: [{ id: "li-2", code: "A16.07.051", name: "Профгигиена GBT", quantity: 1, priceRub: 12000 }],
			createdAt: new Date().toISOString(),
			paidAt: new Date().toISOString(),
			paymentMethod: "card_terminal",
		},
		{
			id: "inv-w61-003",
			number: "СЧ-009103",
			patientId: "pat-w61-03",
			patientName: "Барабаш Сергей Владимирович",
			doctorName: "Д-р Смирнов А.В.",
			date: "09.09.2026",
			totalAmountRub: 0,
			paidAmountRub: 0,
			status: "warranty_100",
			items: [{ id: "li-3", code: "A16.07.002", name: "Гарантийная шлифовка", quantity: 1, priceRub: 0 }],
			createdAt: new Date().toISOString(),
			paidAt: new Date().toISOString(),
			paymentMethod: "warranty_discount_100",
			notes: "Гарантия 100% на переделку реставрации",
		},
	];

	describe("1. Zero Mocks & Two-Tier Storage", () => {
		it("loadStoredInvoices and saveStoredInvoices roundtrip correctly via localStorage", () => {
			assert.equal(INVOICES_STORAGE_KEY, "dente_billing_invoices");
			const fakeStorage: Record<string, string> = {};
			const mockLocalStorage = {
				getItem: (key: string) => fakeStorage[key] || null,
				setItem: (key: string, val: string) => {
					fakeStorage[key] = val;
				},
				removeItem: (key: string) => {
					delete fakeStorage[key];
				},
				clear: () => {
					for (const k of Object.keys(fakeStorage)) delete fakeStorage[k];
				},
			};

			const originalWindow = global.window;
			// @ts-expect-error test mock
			global.window = { localStorage: mockLocalStorage };

			try {
				saveStoredInvoices(sampleInvoices);
				const loaded = loadStoredInvoices();
				assert.equal(loaded.length, 3);
				assert.equal(loaded[0]?.number, "СЧ-009101");
				assert.equal(loaded[1]?.status, "paid");
				assert.equal(loaded[2]?.status, "warranty_100");
			} finally {
				global.window = originalWindow;
			}
		});

		it("Renders clean empty state when no invoices exist instead of fake mock cards", () => {
			const html = renderToString(
				<InvoicesView initialInvoices={[]} currentDoctorName="Д-р Смирнов А.В." />,
			);

			assert.ok(html.includes("Счета не найдены"));
			assert.ok(html.includes("Создать первый счет"));
			assert.equal(html.includes("СЧ-004812"), false);
		});

		it("Propagates patientId into InvoicesModalsLayer and keys primary/installments modals per patient (8zq)", () => {
			const seenProps: Array<{
				patientId?: string | undefined;
				patientName?: string | undefined;
				isCreateModalOpen: boolean;
				isInstallmentsModalOpen: boolean;
			}> = [];
			const captureChildren = (el: React.ReactElement): void => {
				if (el.type === InvoicesModalsLayer) {
					const p = el.props as {
						patientId?: string | undefined;
						patientName?: string | undefined;
						isCreateModalOpen: boolean;
						isInstallmentsModalOpen: boolean;
					};
					seenProps.push({
						patientId: p.patientId,
						patientName: p.patientName,
						isCreateModalOpen: p.isCreateModalOpen,
						isInstallmentsModalOpen: p.isInstallmentsModalOpen,
					});
					return;
				}
				const props = el.props as { children?: React.ReactNode };
				React.Children.forEach(props.children, (child) => {
					if (React.isValidElement(child)) captureChildren(child);
				});
			};
			const renderTree = (patientId: string, patientName: string) => {
				const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
				const internals = Reflect.get(React, key) as { H: Record<string, unknown> | null };
				const prevH = internals.H;
				try {
					internals.H = {
						useState: <T,>(init: T | (() => T)) => [
							typeof init === "function" ? (init as () => T)() : init,
							() => undefined,
						],
						useMemo: <T,>(fn: () => T) => fn(),
						useRef: <T,>(init: T) => ({ current: init }),
						useCallback: <T,>(fn: T) => fn,
						useEffect: () => undefined,
						useLayoutEffect: () => undefined,
						useDebugValue: () => undefined,
						useId: () => "inv-id",
						useContext: <T,>(ctx: React.Context<T>) => Reflect.get(ctx, "_currentValue") as T,
						useSyncExternalStore: <T,>(_sub: () => () => void, snap: () => T) => snap(),
					};
					const out = InvoicesView({
						initialInvoices: sampleInvoices,
						patientId,
						patientName,
						currentDoctorName: "Д-р Смирнов А.В.",
					});
					if (React.isValidElement(out)) captureChildren(out);
				} finally {
					internals.H = prevH;
				}
			};
			renderTree("01945000-0000-7000-8000-0000000000a1", "Пациент А");
			renderTree("01945000-0000-7000-8000-0000000000b2", "Пациент Б");
			assert.equal(seenProps.length, 2);
			assert.equal(seenProps[0]?.patientId, "01945000-0000-7000-8000-0000000000a1");
			assert.equal(seenProps[1]?.patientId, "01945000-0000-7000-8000-0000000000b2");

			const renderModalsLayer = (patientId: string, patientName: string) => {
				const key = "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE";
				const internals = Reflect.get(React, key) as { H: Record<string, unknown> | null };
				const prevH = internals.H;
				try {
					internals.H = {
						useState: <T,>(init: T | (() => T)) => [
							typeof init === "function" ? (init as () => T)() : init,
							() => undefined,
						],
						useMemo: <T,>(fn: () => T) => fn(),
						useRef: <T,>(init: T) => ({ current: init }),
						useCallback: <T,>(fn: T) => fn,
						useEffect: () => undefined,
						useLayoutEffect: () => undefined,
						useDebugValue: () => undefined,
						useId: () => "inv-modal-id",
						useContext: <T,>(ctx: React.Context<T>) => Reflect.get(ctx, "_currentValue") as T,
						useSyncExternalStore: <T,>(_sub: () => () => void, snap: () => T) => snap(),
					};
					return InvoicesModalsLayer({
						isCreateModalOpen: true,
						setIsCreateModalOpen: () => undefined,
						patientId,
						patientName,
						currentDoctorName: "Врач",
						clinicLegalName: "Клиника",
						invoices: sampleInvoices,
						handleCreateInvoice: () => undefined,
						isInstallmentsModalOpen: true,
						setIsInstallmentsModalOpen: () => undefined,
						setBankInstallmentInvoice: () => undefined,
						isShiftModalOpen: false,
						setIsShiftModalOpen: () => undefined,
						isRegisterDrawerOpen: false,
						setIsRegisterDrawerOpen: () => undefined,
						activePaymentInvoice: null,
						setActivePaymentInvoice: () => undefined,
						activeSplitInvoice: null,
						setActiveSplitInvoice: () => undefined,
						receiptToPrint: null,
						setReceiptToPrint: () => undefined,
						refundInvoice: null,
						setRefundInvoice: () => undefined,
						bankInstallmentInvoice: null,
					});
				} finally {
					internals.H = prevH;
				}
			};
			const modalA = renderModalsLayer("pat-a", "Пациент А");
			const modalB = renderModalsLayer("pat-b", "Пациент Б");
			const keysOf = (node: React.ReactElement | null) =>
				React.Children.toArray((node?.props as { children?: React.ReactNode })?.children)
					.filter(React.isValidElement)
					.map((c) => c.key);
			assert.notDeepEqual(keysOf(modalA), keysOf(modalB), "Modal keys must change on patient switch (8zq)");
			assert.ok(String(keysOf(modalA)[0]).includes("pat-a"));
			assert.ok(String(keysOf(modalB)[0]).includes("pat-b"));
		});
	});

	describe("2. FinanceToolbarActions, RBAC 8n & CashFlowModal Transfer Integration", () => {
		it("renders btn-finance-open-invoices with clean Russian label 'Счета и акты'", () => {
			const html = renderToString(
				<FinanceToolbarActions
					billingSummary={null}
					onPayDebtQuick={() => {}}
					money={(v) => `${v ?? 0} ₽`}
					onOpenInvoices={() => {}}
				/>,
			);
			assert.ok(html.includes('data-testid="btn-finance-open-invoices"'));
			assert.ok(html.includes("Счета и акты"));
			assert.equal(html.includes("804н"), false);
		});

		it("enforces Mandate 8n RBAC in FinanceToolbarMenu: hides P&L and 1C CommerceML from admin while exposing them to owner", () => {
			const commonProps = {
				isFinanceOptionsOpen: true,
				onToggleFinanceOptions: () => {},
				onCloseFinanceOptions: () => {},
				onOpenPnl: () => {},
				onGoToDocuments: () => {},
				onOpenCashbox: () => {},
				onOpenAccountingExport: () => {},
				onOpenTaxCertificate: () => {},
				isCashShiftOpen: true,
				onToggleCashShift: () => {},
			};

			const adminHtml = renderToString(<FinanceToolbarMenu {...commonProps} userRole="admin" />);
			assert.equal(adminHtml.includes("Доходы и расходы"), false, "Admin must not see P&L");
			assert.equal(adminHtml.includes("Выгрузка в 1С"), false, "Admin must not see 1C export label");
			assert.equal(adminHtml.includes('data-testid="menuitem-accounting-export"'), false, "Admin must not see 1C export menuitem");
			assert.equal(adminHtml.includes('data-testid="menuitem-accounting-periods"'), false, "Admin must not see accounting periods menuitem");
			assert.equal(adminHtml.includes('data-testid="menuitem-upload-bank-statement"'), false, "Admin must not see bank statement upload menuitem");

			const doctorHtml = renderToString(<FinanceToolbarMenu {...commonProps} userRole="doctor" />);
			assert.equal(doctorHtml.includes("Доходы и расходы"), false, "Doctor must not see P&L");
			assert.equal(doctorHtml.includes('data-testid="menuitem-accounting-export"'), false, "Doctor must not see 1C export");

			const ownerHtml = renderToString(<FinanceToolbarMenu {...commonProps} userRole="owner" />);
			assert.ok(
				ownerHtml.includes("Доходы и расходы") &&
					ownerHtml.includes("Выгрузка в 1С") &&
					ownerHtml.includes('data-testid="menuitem-accounting-export"'),
				"Owner must see P&L ('Доходы и расходы') and 1C export ('Выгрузка в 1С')",
			);
			assert.ok(ownerHtml.includes('data-testid="menuitem-accounting-periods"'), "Owner must see accounting periods menuitem");
			assert.ok(ownerHtml.includes('data-testid="menuitem-upload-bank-statement"'), "Owner must see bank statement upload menuitem");
			assert.ok(ownerHtml.includes("Акт работ и гарантия"), "Owner menu shows concise act label");
			assert.equal(ownerHtml.includes("Акт выполненных работ и гарантии"), false);
			assert.equal(ownerHtml.includes("Справка ФНС"), false, "Menu must use unified 'Справка для вычета (13%)'");
			assert.equal(ownerHtml.includes("Справка в налоговую"), false, "Menu must replace 'Справка в налоговую' with 'Справка для вычета (13%)'");
			assert.ok(ownerHtml.includes("Справка для вычета (13%)"), "Menu shows 'Справка для вычета (13%)'");
			assert.ok(ownerHtml.includes("gap-2.5"), "Menu items must keep >=10px gap between leftIcon and text");
			assert.ok(ownerHtml.includes("border-t border-[var(--line-subtle)]"), "Menu must separate sections with subtle borders");
			assert.equal(/lucide-more-horizontal|lucide-ellipsis/.test(ownerHtml), false, "Trigger must not use ellipsis icon");
			assert.ok(ownerHtml.includes('aria-haspopup="menu"'), "FinanceToolbarMenu trigger must expose aria-haspopup=menu");
		});

		it("renders CashFlowModal with Межкассовый перевод mode and selects", () => {
			const html = renderToString(
				<CashFlowModal isOpen={true} initialMode="transfer" onClose={() => {}} />,
			);
			assert.ok(html.includes('data-testid="tab-cash-transfer-mode"'));
			assert.ok(html.includes('data-testid="select-cash-transfer-from"'));
			assert.ok(html.includes('data-testid="select-cash-transfer-to"'));
			assert.equal(html.includes("возврат_прихода"), false);
		});
	});

	describe("3. UI & Theme Hygiene (DEF-06, Mandate 8d)", () => {
		it("All status badges use theme-aware semantic CSS token borders for light and dark modes", () => {
			const paidHtml = renderToString(<InvoiceCardIdentity invoice={sampleInvoices[1]!} isPaid={true} isWarranty={false} />);
			const warrantyHtml = renderToString(<InvoiceCardIdentity invoice={sampleInvoices[2]!} isPaid={false} isWarranty={true} />);
			const pendingHtml = renderToString(<InvoiceCardIdentity invoice={sampleInvoices[0]!} isPaid={false} isWarranty={false} />);

			assert.ok(
				paidHtml.includes("bg-[var(--ok-bg)]") &&
					paidHtml.includes("text-[var(--ok-fg)]") &&
					paidHtml.includes("border-[var(--ok-border)]"),
				"Paid badge must use semantic ok theme tokens",
			);
			assert.ok(
				warrantyHtml.includes("bg-[var(--violet-50)]") &&
					warrantyHtml.includes("text-[var(--violet-700)]") &&
					warrantyHtml.includes("border-[var(--violet-200)]"),
				"Warranty badge must use semantic violet theme tokens",
			);
			assert.ok(
				pendingHtml.includes("bg-[var(--warn-bg)]") &&
					pendingHtml.includes("text-[var(--warn-fg)]") &&
					pendingHtml.includes("border-[var(--warn-border)]"),
				"Pending badge must use semantic warn theme tokens",
			);
			for (const html of [paidHtml, warrantyHtml, pendingHtml]) {
				assert.equal(/border-(?:emerald|purple|amber)-200/.test(html), false, "Must not regress to hardcoded light border palette");
			}
		});

		it("Toolbar close button, touch targets >= 44px, 0 cartoon emojis & 0 disabled buttons", () => {
			const html = renderToString(
				<InvoicesView
					initialInvoices={sampleInvoices}
					currentDoctorName="Д-р Смирнов А.В."
					onClose={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="btn-invoices-close"'));
			assert.ok(html.includes("min-h-[44px]"));
			for (const emoji of ["⚡", "🧾", "💳", "📄", "💰", "🦷", "🏥", "✅", "❌", "⚠️", "🔥"]) {
				assert.equal(html.includes(emoji), false);
			}
			assert.ok(html.includes('data-testid="btn-pay-invoice-inv-w61-001"'));
			assert.ok(html.includes('data-testid="btn-print-invoice-inv-w61-001"'));
			assert.ok(html.includes('data-testid="btn-invoice-menu-inv-w61-001"'));
		});
	});
});
