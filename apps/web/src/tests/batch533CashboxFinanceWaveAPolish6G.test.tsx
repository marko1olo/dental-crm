import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard } from "@dental/shared";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast.js";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext.js";
import { createI18nStore } from "../i18n/i18nStore.js";
import { CashRegisterStudioModal } from "../components/cashbox/CashRegisterStudioModal.js";
import { CashboxQuickCard } from "../views/financeView/CashboxQuickCard.js";
import { FinancePlanningOverview } from "../FinancePlanning.js";
import { FinanceTaxDeductionCard } from "../components/finance/FinanceTaxDeductionCard.js";
import { FinanceLedger } from "../FinanceLedger.js";
import { FinanceToolbarMenuItems } from "../components/finance/toolbar/FinanceToolbarMenuItems.js";
import { FinanceShiftChannelsStrip } from "../views/financeView/FinanceShiftChannelsStrip.js";
import { FamilyPooledBalanceCard } from "../components/patients/family/familyWalletModal/FamilyPooledBalanceCard.js";
import { FamilyMemberAddSection } from "../components/patients/family/familyWalletModal/FamilyMemberAddSection.js";
import { FamilyWalletNavTabs } from "../components/patients/family/familyWalletModal/FamilyWalletNavTabs.js";
import { CheckoutDiscountAndPayerControls } from "../components/cashbox/studioModules/checkout/CheckoutDiscountAndPayerControls.js";
import { CheckoutMixedVatPreviewPanel } from "../components/cashbox/studioModules/checkout/CheckoutMixedVatPreviewPanel.js";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions.js";

const noop = () => {};

function normalizeSpace(html: string): string {
	return html.replace(/[\u00A0\u202F]/g, " ");
}

function renderWithCurrency(
	currencyCode: "RUB" | "USD",
	locale: "ru-RU" | "en-US",
	node: React.ReactElement,
): string {
	const store = createI18nStore({
		currencyCode,
		patientCurrencyCode: currencyCode,
		staffUiLocale: locale,
		patientPreferredLocale: locale,
		clinicDefaultLocale: locale,
	});
	return normalizeSpace(
		renderToStaticMarkup(
			React.createElement(ClinicLocaleProvider, { store, syncDocumentDir: false }, node),
		),
	);
}

const sampleBillingZero: Dashboard["billingSummary"] = {
	totalPlannedRub: 0,
	totalPaidRub: 0,
	totalDueRub: 0,
	totalDiscountRub: 0,
	draftDocumentAmountRub: 0,
	insuranceCoverageRub: 0,
	taxDeductionEligibleRub: 0,
	openTreatmentItems: 0,
	unpaidDocuments: 0,
};

const categoryLabels: Record<Dashboard["serviceCatalog"][number]["category"], string> = {
	diagnostics: "Диагностика",
	therapy: "Терапия",
	hygiene: "Гигиена",
	surgery: "Хирургия",
	orthopedics: "Ортопедия",
	orthodontics: "Ортодонтия",
	pediatrics: "Детская",
	implantology: "Имплантология",
};

const paymentMethodLabels: Record<Dashboard["payments"][number]["method"], string> = {
	cash: "Наличные",
	card: "Карта",
	sbp: "СБП",
	transfer: "Перевод",
	dms: "ДМС",
	deposit: "Депозит",
};

const treatmentStatusLabels: Record<Dashboard["treatmentPlanItems"][number]["status"], string> = {
	planned: "Запланировано",
	approved: "Согласовано",
	in_progress: "В работе",
	completed: "Выполнено",
	cancelled: "Отменено",
};

const WEB_SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseWebStylesheet(relPath: string): postcss.Root {
	return postcss.parse(readFileSync(path.join(WEB_SRC_DIR, relPath), "utf8"), { from: relPath });
}

function collectShadowControlViolations(
	relPath: string,
	mustSuppressAttrShadow: boolean,
): { readonly borderOverrides: readonly string[]; readonly hasShadowNone: boolean; readonly hasAttrShadowNone: boolean } {
	const root = parseWebStylesheet(relPath);
	const borderOverrides: string[] = [];
	let hasShadowNone = false;
	let hasAttrShadowNone = false;

	root.walkRules((rule) => {
		const sel = rule.selector.replace(/\s+/g, " ").trim();
		const touchesShadowOrControl =
			/\[class\*="shadow-"\]|\.shadow(?:-sm|-md|-lg|-xl|-2xl|-premium)?\b|\.dente-ui-btn\b|\.dente-pill-active\b/.test(
				sel,
			);
		if (!touchesShadowOrControl) return;

		let ruleDropsShadow = false;
		rule.walkDecls((decl) => {
			if (/^border/i.test(decl.prop)) {
				borderOverrides.push(`${sel} => ${decl.prop}: ${decl.value}`);
			}
			if (decl.prop === "box-shadow" && decl.value.trim() === "none") {
				ruleDropsShadow = true;
			}
		});
		if (ruleDropsShadow) {
			hasShadowNone = true;
			if (sel.includes('[class*="shadow-"]')) {
				hasAttrShadowNone = true;
			}
		}
	});

	if (mustSuppressAttrShadow && !hasAttrShadowNone) {
		borderOverrides.push(`${relPath}: missing [class*="shadow-"] box-shadow: none`);
	}
	return { borderOverrides, hasShadowNone, hasAttrShadowNone };
}

describe("Batch533: WaveA r2 CashRegisterStudioModal & #finance polish (6G)", () => {
	it("1. CashRegisterStudioModal groups checkout into 3 calm zones, collapses discounts/VAT/advance-at-zero, keeps borderless terminal hint and unlocked CTA", () => {
		const html = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 1250000n,
				patientId: "pat-032",
				patientName: "Ковалёв Роман Станиславович",
				patientPhone: "+7 (999) 888-77-66",
				patientDepositKopecks: 0n,
				patientFamilyBalanceKopecks: 0n,
				isShiftOpen: false,
				defaultMethod: "card",
			}),
		);

		assert.ok(html.includes('data-testid="checkout-zone-amount"'));
		assert.ok(html.includes('data-testid="checkout-zone-methods"'));
		assert.ok(html.includes('data-testid="checkout-zone-extra-details"'));
		assert.ok(html.includes('data-testid="checkout-extra-options-summary"'));

		// Zone 3 <details> is collapsed by default when no active discount/warranty/corporate payer
		const detailsTagMatch = html.match(/<details\b[^>]*data-testid="checkout-zone-extra-details"[^>]*>/);
		assert.ok(detailsTagMatch, "Zone 3 must render native <details>");
		assert.equal(/\bopen(?:=|\s|>)/.test(detailsTagMatch[0]), false, "Discounts/VAT/receipt options must start collapsed");

		// Clean copy and unified money format (whole rubles without ,00)
		assert.ok(html.includes("К оплате"));
		assert.equal(html.includes("Сумма счёта к оплате"), false);
		assert.ok(html.includes("12 500 ₽"));
		assert.equal(html.includes("12 500,00 ₽"), false);
		assert.ok(html.includes("Скидка и параметры чека"));
		assert.ok(html.includes("Сверить с планом"));
		assert.equal(html.includes(">Сверить<"), false);

		// Closed shift truth (cashboxLedgerStage.ts does NOT auto-open a shift)
		assert.ok(html.includes("Смена не открыта — оплата попадёт в общий журнал"));
		assert.equal(html.includes("без привязки к смене"), false);
		assert.equal(html.includes("откроет смену"), false);

		// Advance panel at 0 balance moves inside Zone 3 without duplicate "Аванс: 0 ₽" + "Аванс" button
		const zoneMethodsIdx = html.indexOf('data-testid="checkout-zone-methods"');
		const extraDetailsIdx = html.indexOf('data-testid="checkout-zone-extra-details"');
		const advancePanelIdx = html.indexOf('data-testid="cashbox-patient-advance-panel"');
		assert.ok(advancePanelIdx > extraDetailsIdx, "Zero-balance advance panel must be tucked inside collapsed Zone 3");
		assert.ok(zoneMethodsIdx < extraDetailsIdx);
		assert.equal(html.includes("Аванс:</span>"), false, "Must hide duplicate 'Аванс: 0 ₽' label when balance is zero");
		assert.ok(html.includes("Пополнить аванс"));

		// Passive terminal hint must NOT look like a bordered card/button
		const cardHintMatch = html.match(/<div\b[^>]*data-testid="card-pos-panel"[^>]*>/);
		assert.ok(cardHintMatch, "card-pos-panel must render when card method is selected");
		assert.equal(/\bborder\b/.test(cardHintMatch[0]), false, "Passive terminal hint must have no border");
		assert.equal(cardHintMatch[0].includes("bg-[var(--paper-soft)]"), false, "Passive terminal hint must have no card background");

		// Generous scroll clearance and unlocked Primary CTA (>=52px mobile)
		assert.ok(html.includes("pb-6"));
		assert.equal(html.includes("max-md:min-h-[52px]"), true);
		assert.equal(hasDisabledButtonAttr(html), false, "Primary CTA must remain unlocked (Mandate 8e)");
		assert.equal((html.match(/cashier-primary-cta/g) ?? []).length, 1);
	});

	it("2. CashRegisterStudioModal keeps active deposit in Zone 1 without duplicating 'Аванс' and auto-opens Zone 3 on active discount/warranty", () => {
		const withDepositHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 850000n,
				patientId: "pat-dep",
				patientName: "Иванова Мария",
				patientDepositKopecks: 300000n,
				discountPercent: 0,
			}),
		);
		const zoneMethodsIdx = withDepositHtml.indexOf('data-testid="checkout-zone-methods"');
		const advancePanelIdx = withDepositHtml.indexOf('data-testid="cashbox-patient-advance-panel"');
		assert.ok(advancePanelIdx > 0 && advancePanelIdx < zoneMethodsIdx, "Non-zero deposit must stay visible in Zone 1");
		assert.ok(withDepositHtml.includes("3 000 ₽"));
		assert.ok(withDepositHtml.includes(">Операции<"), "Toggle button must not duplicate the word 'Аванс'");
		assert.equal(withDepositHtml.includes('data-testid="btn-toggle-patient-advance">Аванс'), false);

		const warrantyHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 500000n,
				initialWarranty100: true,
				patientId: "pat-war",
				patientName: "Петров Олег",
			}),
		);
		const detailsTagMatch = warrantyHtml.match(/<details\b[^>]*data-testid="checkout-zone-extra-details"[^>]*>/);
		assert.ok(detailsTagMatch && /\bopen(?:=|\s|>)/.test(detailsTagMatch[0]), "Zone 3 must auto-open when warranty/discount is active");
	});

	it("3. CashboxQuickCard softens Day-1 zero due, updates copy, removes competing teal accent on secondary icon, and keeps CTA unlocked", () => {
		const zeroHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashboxQuickCard, {
				summaryAmount: 0,
				patientName: "Морозова Елена",
				hasPatient: true,
				onOpenLoyaltyModal: noop,
				onOpenPaymentModal: noop,
			}),
		);
		assert.ok(zeroHtml.includes("Оплата или аванс"));
		assert.ok(zeroHtml.includes("Долгов нет"));
		assert.equal(zeroHtml.includes("Задолженности нет"), false);
		assert.equal(zeroHtml.includes("Приём оплаты или аванса"), false);
		assert.equal(zeroHtml.includes("Быстрый расчёт пациента"), false);
		assert.ok(zeroHtml.includes("text-[var(--ink-muted)]"), "Zero due amount must use calm muted tone");
		assert.equal(zeroHtml.includes("text-[32px]"), false, "Zero due should not shout at 32px hero size");
		assert.equal(zeroHtml.includes('lucide-award text-[var(--primary)]'), false, "Secondary Loyalty icon must not use competing teal accent");
		assert.equal(hasDisabledButtonAttr(zeroHtml), false, "Primary CTA 'Принять оплату' must stay unlocked");

		const dueHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashboxQuickCard, {
				summaryAmount: 7700,
				patientName: "Морозова Елена",
				hasPatient: true,
				onOpenLoyaltyModal: noop,
				onOpenPaymentModal: noop,
			}),
		);
		assert.ok(dueHtml.includes("7 700 ₽"));
		assert.ok(dueHtml.includes("text-[32px]"), "Real non-zero due keeps prominent hero size");
	});

	it("4. FamilyPooledBalanceCard & FamilyMemberAddSection calm zero balance, drop nested dashed frame, and use natural Russian copy", () => {
		const zeroFamilyHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FamilyPooledBalanceCard, {
				familyBalanceNumeric: 0,
				onNavigateTab: noop,
			}),
		);
		assert.ok(zeroFamilyHtml.includes("0 ₽"));
		assert.equal(zeroFamilyHtml.includes("text-[var(--teal-text)]"), false, "Zero family balance must NOT glow bright teal");
		assert.ok(zeroFamilyHtml.includes("text-[var(--ink-muted)]"));
		assert.equal(zeroFamilyHtml.includes(">Оплатить<"), false, "Must hide 'Оплатить' when family balance is 0 ₽");
		assert.ok(zeroFamilyHtml.includes(">Пополнить<"));
		assert.ok(zeroFamilyHtml.includes("Общий баланс для оплаты лечения любого члена семьи"));
		assert.equal(zeroFamilyHtml.includes("для оплаты процедур"), false);

		const fundedFamilyHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FamilyPooledBalanceCard, {
				familyBalanceNumeric: 15000,
				onNavigateTab: noop,
			}),
		);
		assert.ok(fundedFamilyHtml.includes("15 000 ₽"));
		assert.ok(fundedFamilyHtml.includes("text-[var(--teal-text)]"));
		assert.ok(fundedFamilyHtml.includes(">Оплатить<"));

		const addSectionHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FamilyMemberAddSection, {
				currentPatientId: "pat-1",
				currentPatientName: "Иванова Анна",
				existingMemberIds: [],
				onCreateFamilyGroup: async () => {},
			}),
		);
		assert.equal(addSectionHtml.includes("border-dashed"), false, "FamilyMemberAddSection must not draw nested dashed box");
		assert.ok(addSectionHtml.includes("border-t border-[var(--line-subtle)]"));
	});

	it("5. Tax deduction label updates to 'Справка для вычета (13%)', hides on 0 items, and hides completely for non-RUB clinics", () => {
		const rubEmptyLedgerHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FinanceLedger, {
				categoryLabels,
				documents: [],
				formatDateTime: (v) => v,
				money: (v) => `${v ?? 0} ₽`,
				onFocusPaymentCapture: noop,
				onGoToVisit: noop,
				onOpenTaxCertificate: noop,
				paymentFiscalReceiptLabel: () => "",
				paymentMethodLabels,
				payments: [],
				serviceCatalog: [],
				treatmentItems: [],
				treatmentStatusLabels,
			}),
		);
		assert.equal(rubEmptyLedgerHtml.includes("Справка для вычета (13%)"), false, "Must hide tax certificate CTA at 0 payments");
		assert.equal(rubEmptyLedgerHtml.includes("Справка в налоговую"), false);

		const samplePayment: Dashboard["payments"][number] = {
			id: "pay-1",
			patientId: "pat-1",
			documentId: null,
			method: "card",
			amountRub: 5000,
			status: "paid",
			paidAt: "2026-12-20T10:00:00.000Z",
			fiscalReceiptNumber: "1001",
			taxDeductionCode: "01",
			note: null,
		};
		const rubPaidLedgerHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FinanceLedger, {
				categoryLabels,
				documents: [],
				formatDateTime: (v) => v,
				money: (v) => `${v ?? 0} ₽`,
				onFocusPaymentCapture: noop,
				onGoToVisit: noop,
				onOpenTaxCertificate: noop,
				paymentFiscalReceiptLabel: () => "1001",
				paymentMethodLabels,
				payments: [samplePayment],
				serviceCatalog: [],
				treatmentItems: [],
				treatmentStatusLabels,
			}),
		);
		assert.ok(rubPaidLedgerHtml.includes("Справка для вычета (13%)"));

		const usdPaidLedgerHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(FinanceLedger, {
				categoryLabels,
				documents: [],
				formatDateTime: (v) => v,
				money: (v) => `$${v ?? 0}`,
				onFocusPaymentCapture: noop,
				onGoToVisit: noop,
				onOpenTaxCertificate: noop,
				paymentFiscalReceiptLabel: () => "1001",
				paymentMethodLabels,
				payments: [samplePayment],
				serviceCatalog: [],
				treatmentItems: [],
				treatmentStatusLabels,
			}),
		);
		assert.equal(usdPaidLedgerHtml.includes("вычета (13%)"), false, "Non-RUB clinics must hide Russian NDFL deduction button");

		const rubZeroTaxCard = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FinanceTaxDeductionCard, {
				taxDeductionEligibleRub: 0,
				onOpenCertificateModal: noop,
			}),
		);
		assert.equal(rubZeroTaxCard.includes("Справка для вычета (13%)"), false, "Must hide button when eligible deduction is 0");

		const usdTaxCard = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(FinanceTaxDeductionCard, {
				taxDeductionEligibleRub: 85000,
				onOpenCertificateModal: noop,
			}),
		);
		assert.equal(usdTaxCard, "", "Non-RUB clinic must hide Russian NDFL deduction KPI card");

		const usdPlanningHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(FinancePlanningOverview, {
				activePaymentsCount: 0,
				billingSummary: sampleBillingZero,
				money: (v) => `$${v ?? 0}`,
				onGoToVisit: noop,
				priorityLabels: { high: "Высокий", medium: "Средний", low: "Низкий" },
				scenarios: [],
				strategyLabels: { conservative: "Базовый", balanced: "Оптимум", comprehensive: "Полный" },
			}),
		);
		assert.ok(usdPlanningHtml.includes("finance-summary-grid--3"), "Non-RUB planning grid must switch to 3 columns");
		assert.equal(usdPlanningHtml.includes("finance-tax-deduction-card"), false);

		const usdMenuHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(FinanceToolbarMenuItems, {
				userRole: "owner",
				isFinanceOptionsOpen: true,
				onToggleFinanceOptions: noop,
				onCloseFinanceOptions: noop,
				onOpenPnl: noop,
				onGoToDocuments: noop,
				onOpenCashbox: noop,
				onOpenTaxCertificate: noop,
				isCashShiftOpen: false,
				onToggleCashShift: noop,
			}),
		);
		assert.equal(usdMenuHtml.includes("btn-finance-open-tax-cert"), false);
		assert.equal(usdMenuHtml.includes("вычета (13%)"), false);

		const usdFamilyTabs = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(FamilyWalletNavTabs, {
				activeTab: "info",
				setActiveTab: noop,
				inline: false,
			}),
		);
		assert.equal(usdFamilyTabs.includes("tab-family-wallet-tax"), false);
	});

	it("6. FinanceShiftChannelsStrip uses unified whole-ruble formatting without trailing ',00' on zero channels", () => {
		const html = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(FinanceShiftChannelsStrip, {
				dayPayments: [
					{ method: "card", amountRub: 10000.75, status: "paid" },
					{ method: "cash", amountRub: 5000, status: "paid" },
				],
			}),
		);
		assert.ok(html.includes("15 000,75 ₽"), "Keeps real fractional kopecks");
		assert.ok(html.includes("5 000 ₽"), "Trims whole ,00 on whole amounts");
		assert.ok(html.includes(">0 ₽<"), "Zero channels use '0 ₽' instead of '0,00 ₽'");
		assert.equal(html.includes("0,00 ₽"), false);
	});

	it("7. Non-RUB clinic hides Russian VAT/tax-system preview & 10/12-digit INN controls and keeps hooks unconditional", () => {
		const usdVatHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(CheckoutMixedVatPreviewPanel, {
				effectiveTotalKopecks: 15000n,
				fiscalize: true,
				serviceTitle: "Consultation",
				tenders: {
					cashKopecks: 0n,
					cardKopecks: 15000n,
					sbpKopecks: 0n,
					advanceKopecks: 0n,
					creditKopecks: 0n,
				},
			}),
		);
		assert.equal(usdVatHtml, "", "Non-RUB clinic must hide Russian VAT preview panel");

		const usdZeroVatHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(CheckoutMixedVatPreviewPanel, {
				effectiveTotalKopecks: 0n,
				fiscalize: false,
				serviceTitle: "Consultation",
				tenders: {
					cashKopecks: 0n,
					cardKopecks: 0n,
					sbpKopecks: 0n,
					advanceKopecks: 0n,
					creditKopecks: 0n,
				},
			}),
		);
		assert.equal(usdZeroVatHtml, "");

		const usdPayerHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(CheckoutDiscountAndPayerControls, {
				isWarranty: false,
				setIsWarranty: noop,
				discountPercent: 0,
				setDiscountPercent: noop,
				setMethod: noop,
				payerType: "legal_entity",
				setPayerType: noop,
				buyerInn: "",
				setBuyerInn: noop,
			}),
		);
		assert.equal(usdPayerHtml.includes("ИНН"), false, "Non-RUB clinic must not force Russian INN label");
		assert.equal(usdPayerHtml.includes("Юрлицо (10 цифр)"), false);
		assert.equal(usdPayerHtml.includes("ИП (12 цифр)"), false);
		assert.ok(usdPayerHtml.includes("Налоговый номер организации"));

		const rubPayerHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CheckoutDiscountAndPayerControls, {
				isWarranty: false,
				setIsWarranty: noop,
				discountPercent: 0,
				setDiscountPercent: noop,
				setMethod: noop,
				payerType: "physical_person",
				setPayerType: noop,
				buyerInn: "",
				setBuyerInn: noop,
			}),
		);
		assert.ok(rubPayerHtml.includes("Организация / ИП"));
		assert.equal(rubPayerHtml.includes("Введите 10 цифр ИНН"), false, "Physical person has no INN field");
	});

	it("8. waveA_r3: dimmed backdrop, currency-neutral CTA icon (no $), no footer triple sum, crisp 'Частями', unified PC/mobile labels", () => {
		const html = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 1250000n,
				patientId: "pat-r3",
				patientName: "Ковалёв Роман Станиславович",
				defaultMethod: "card",
			}),
		);

		// 1. Dimmed backdrop instead of solid opaque bg-[var(--bg)] hiding workspace
		const backdropMatch = html.match(/<div\b[^>]*data-testid="cash-register-studio-modal-backdrop"[^>]*>/);
		assert.ok(backdropMatch, "Modal backdrop must render");
		assert.ok(backdropMatch[0].includes("bg-black/80"), "Cashbox modal must use dimmed backdrop");
		assert.equal(backdropMatch[0].includes("bg-[var(--bg)]"), false, "Cashbox modal must not use solid opaque backdrop");

		// 2. Currency-neutral icon (no lucide-receipt dollar sign '$')
		assert.equal(html.includes("lucide-receipt\""), false, "Checkout must not render Lucide Receipt icon containing '$'");
		assert.equal(html.includes("M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"), false, "Must not render '$' SVG path in RUB checkout");

		// 3. No triple sum duplicate in left footer; unified 'Оплатить 12 500 ₽' CTA
		assert.equal(html.includes("К оплате: 12 500 ₽"), false, "Footer must not repeat 'К оплате: 12 500 ₽' a third time");
		const visibleText = html.replace(/<[^>]+>/g, " ");
		assert.equal((visibleText.match(/12 500 ₽/g) ?? []).length, 2, "Visible sum should appear strictly twice: Zone 1 hero + Primary CTA");
		assert.ok(html.includes("Оплатить 12 500 ₽"), "Unified CTA label must be 'Оплатить 12 500 ₽'");
		assert.equal(html.includes("Принять оплату 12 500 ₽"), false);

		// 4. Crisp contrast on 'Частями' secondary toggle (no dim text-[var(--ink-muted)])
		const moreBtnMatch = html.match(/<button\b[^>]*data-testid="btn-toggle-more-tenders"[^>]*>/);
		assert.ok(moreBtnMatch, "btn-toggle-more-tenders must render");
		assert.equal(moreBtnMatch[0].includes("text-[var(--ink-muted)]"), false, "Toggle button must not use low-contrast muted text");
		assert.ok(moreBtnMatch[0].includes("font-semibold"), "Toggle button weight must match neighboring tender tiles");

		// 5. Unified PC/mobile copy (Карта, СБП, Частями, Смена и отчёт)
		assert.ok(html.includes(">Карта<"));
		assert.equal(html.includes("Терминал (Карта)"), false);
		assert.ok(html.includes(">СБП<"));
		assert.equal(html.includes("СБП по QR"), false);
		assert.ok(html.includes(">Частями<"));
		assert.equal(html.includes("Частями, депозит"), false);
		assert.ok(html.includes("Смена и отчёт"));
		assert.equal(html.includes("Смена и Z-отчёт"), false);

		// 6. Prominent 30px hero total stays untouched (X-Ray false positive confirmed by critic)
		assert.ok(html.includes("sm:text-3xl"), "Hero total amount must remain prominent");

		// 7. Shift tab footer keeps выручка смены summary & unified CTA label
		const shiftHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "shift",
				initialTab: "shift",
				isShiftOpen: true,
				netRevenueKopecks: 450000n,
			}),
		);
		assert.ok(shiftHtml.includes("Выручка смены: 4 500 ₽"));
		assert.ok(shiftHtml.includes("Закрыть смену"));
		assert.equal(shiftHtml.includes("Закрыть смену и напечатать Z-отчёт"), false);
	});

	it("9. waveA_r8: active payment pill (.dente-pill-active) uses var(--ink) (>=8.4:1 light, >=9.2:1 dark on --paper), omits dead 'Врач не выбран' and deduplicates closed-shift subtitle", () => {
		const checkoutHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 1250000n,
				patientId: "pat-r5",
				patientName: "Ковалёв Роман Станиславович",
				patientPhone: "+79991234567",
				isShiftOpen: false,
				defaultMethod: "card",
			}),
		);
		assert.equal(checkoutHtml.includes("Врач не выбран"), false, "Must omit dead 'Врач не выбран' line when no doctor is passed");
		assert.equal(checkoutHtml.includes("не назначен"), false, "Must not render 'Врач: не назначен'");
		assert.equal(checkoutHtml.includes("Врач: Врач"), false);
		assert.equal(checkoutHtml.includes("Смена закрыта"), false, "Checkout tab must not repeat 'Смена закрыта' in subtitle");
		assert.ok(checkoutHtml.includes("Смена не открыта — оплата попадёт в общий журнал"));
		assert.equal(checkoutHtml.includes("· <"), false, "Must not render orphan separator dot when doctor omitted");

		const deCheckoutHtml = renderWithCurrency(
			"USD",
			"en-US",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 1250000n,
				patientId: "pat-r8-intl",
				patientName: "Max Mustermann",
				patientPhone: "+49301234567",
				defaultMethod: "card",
			}),
		);
		assert.equal(deCheckoutHtml.includes("+7"), false, "Non-RU phone must not be forced through RU +7 formatter");
		assert.ok(deCheckoutHtml.includes("+49"));

		const withDoctorHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 1250000n,
				patientId: "pat-r5",
				patientName: "Ковалёв Роман Станиславович",
				doctorFullName: "Орлов А. В.",
				defaultMethod: "card",
			}),
		);
		assert.ok(withDoctorHtml.includes("Врач: Орлов А. В."), "Assigned doctor keeps 'Врач: <name>'");
		assert.equal(withDoctorHtml.includes("Врач не выбран"), false);

		const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
		const tokens = parseTokensCss(readFileSync(path.join(webSrc, "styles/layers/01-tokens.css"), "utf8"));
		const contrastCss = readFileSync(path.join(webSrc, "styles/contrast-fixes.css"), "utf8");
		const root = postcss.parse(contrastCss, { from: "contrast-fixes.css" });

		const alphaOver = (top: Rgba, bot: Rgba): Rgba => [
			top[3] * top[0] + (1 - top[3]) * bot[0],
			top[3] * top[1] + (1 - top[3]) * bot[1],
			top[3] * top[2] + (1 - top[3]) * bot[2],
			1,
		];

		let lightOverrideSelector = "";
		let lightColorDecl = "";
		let darkColorDecl = "";
		let baseBgDecl = "";
		root.walkRules((rule) => {
			const sel = rule.selector.replace(/\s+/g, " ").trim();
			if (sel === ".dente-pill-active") {
				rule.walkDecls("background-color", (d) => {
					baseBgDecl = d.value.trim();
				});
			} else if (sel.includes('[data-theme="light"]') && sel.includes(".dente-pill-active")) {
				lightOverrideSelector = sel;
				rule.walkDecls("color", (d) => {
					lightColorDecl = d.value.trim();
				});
			} else if (sel.includes('[data-theme="dark"]') && sel.includes(".dente-pill-active")) {
				rule.walkDecls("color", (d) => {
					darkColorDecl = d.value.trim();
				});
			}
		});

		assert.equal(baseBgDecl, "var(--primary-soft)", "Active pill keeps --primary-soft background");
		assert.equal(darkColorDecl, "var(--ink)", "Dark themes use crisp var(--ink) on --primary-soft (>=9.2:1)");
		assert.equal(lightColorDecl, "var(--ink)", "Light themes use crisp var(--ink) on --primary-soft");
		assert.ok(lightOverrideSelector.includes(":not([data-theme]):not(.dark)"), "Must exclude html.dark:not([data-theme])");
		for (const lightTheme of ["light", "calm_teal", "sakura", "warm_sand", "contrast"] as const) {
			assert.ok(
				lightOverrideSelector.includes(`[data-theme="${lightTheme}"]`),
				`Light override must cover ${lightTheme}`,
			);
		}

		for (const lightTheme of ["light", "calm_teal", "sakura", "warm_sand", "contrast"] as const) {
			const paper = parseColor(resolveToken(tokens, "--paper", lightTheme)?.value ?? "");
			const ink = parseColor(resolveToken(tokens, "--ink", lightTheme)?.value ?? "");
			const bg = alphaOver(parseColor(resolveToken(tokens, "--primary-soft", lightTheme)?.value ?? ""), paper);
			const ratio = contrastRatio(ink, bg);
			assert.ok(
				ratio >= 8.4,
				`Expected .dente-pill-active contrast >=8.4:1 in ${lightTheme}, got ${ratio.toFixed(2)}:1`,
			);
			if (lightTheme === "light") {
				assert.ok(ratio >= 15.0, `Expected light theme contrast >=15.0:1, got ${ratio.toFixed(2)}:1`);
			}
		}

		for (const darkTheme of ["dark", "night", "oled", "ocean", "emerald", "cyber_xray"] as const) {
			const paper = parseColor(resolveToken(tokens, "--paper", darkTheme)?.value ?? "");
			const ink = parseColor(resolveToken(tokens, "--ink", darkTheme)?.value ?? "");
			const bg = alphaOver(parseColor(resolveToken(tokens, "--primary-soft", darkTheme)?.value ?? ""), paper);
			const ratio = contrastRatio(ink, bg);
			assert.ok(
				ratio >= 9.2,
				`Expected .dente-pill-active dark contrast >=9.2:1 in ${darkTheme}, got ${ratio.toFixed(2)}:1`,
			);
		}
	});

	it("10. low-spec & reduced-motion shadow suppression keeps box-shadow: none on real rendered Cashbox buttons without overriding border colors", () => {
		const checkoutHtml = renderWithCurrency(
			"RUB",
			"ru-RU",
			React.createElement(CashRegisterStudioModal, {
				isOpen: true,
				onClose: noop,
				mode: "checkout",
				initialTab: "checkout",
				totalDueKopecks: 1250000n,
				patientId: "pat-lowspec",
				patientName: "Ковалёв Роман Станиславович",
				defaultMethod: "card",
			}),
		);
		const cardBtnTag = checkoutHtml.match(/<button\b[^>]*data-testid="btn-tender-card"[^>]*>/)?.[0] ?? "";
		const ctaBtnTag = checkoutHtml.match(/<button\b[^>]*class="[^"]*cashier-primary-cta[^"]*"[^>]*>/)?.[0] ?? "";
		const uiPrimitivesCss = readFileSync(
			path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../components/ui/uiPrimitives.css"),
			"utf8",
		);
		let secondaryShadowDecl = "";
		postcss.parse(uiPrimitivesCss).walkRules((rule) => {
			if (rule.selector === ':where(.dente-ui-btn[data-variant="secondary"])') {
				rule.walkDecls("box-shadow", (decl) => {
					secondaryShadowDecl = decl.value;
				});
			}
		});
		assert.ok(cardBtnTag.includes("dente-pill-active"), "Active card tender must render .dente-pill-active");
		assert.ok(cardBtnTag.includes('data-variant="secondary"'), "Active card tender renders secondary DenteButton variant");
		assert.ok(
			secondaryShadowDecl.includes("var(--shadow-1"),
			`Expected uiPrimitives.css secondary button box-shadow to use var(--shadow-1), got "${secondaryShadowDecl}"`,
		);
		assert.ok(ctaBtnTag.includes("border-transparent"), "Primary CTA uses border-transparent");
		assert.ok(ctaBtnTag.includes("shadow-md"), "Primary CTA uses shadow-md");

		const lightingAudit = collectShadowControlViolations(
			"styles/hardwareStyles/hardwareLightingSuppression.css",
			true,
		);
		assert.deepEqual(lightingAudit.borderOverrides, [], "hardwareLightingSuppression must not force border onto shadow utilities");
		assert.equal(lightingAudit.hasShadowNone, true);
		assert.equal(lightingAudit.hasAttrShadowNone, true);

		const reducedMotionAudit = collectShadowControlViolations(
			"styles/hardwareStyles/hardwareShadowSuppression.css",
			false,
		);
		assert.deepEqual(reducedMotionAudit.borderOverrides, [], "hardwareShadowSuppression must not force border onto shadow utilities");
		assert.equal(reducedMotionAudit.hasShadowNone, true);
	});
});
