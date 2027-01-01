import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveInvoiceCategoryBreakdown } from "../components/odontogram/LiveInvoiceCategoryBreakdown";
import { LiveInvoiceFiscalBridge } from "../components/odontogram/LiveInvoiceFiscalBridge";
import { LiveInvoiceItemRow } from "../components/odontogram/LiveInvoiceItemRow";
import { LiveInvoiceSummaryFooter } from "../components/odontogram/LiveInvoiceSummaryFooter";
import {
	buildTaxCertificateHtml,
	FamilyWalletTaxSection,
	FamilyWalletTaxSummaryCard,
	type FamilyTaxCertificateItem,
} from "../components/patients/family/familyWalletModal/FamilyWalletTaxSection";
import { FamilyDepositTopupSection } from "../components/patients/family/familyWalletModal/FamilyDepositTopupSection";
import { FamilyWalletSpendSection } from "../components/patients/family/familyWalletModal/FamilyWalletSpendSection";
import { PatientHeaderBalanceBadge } from "../components/patients/headerModules/PatientHeaderBalanceBadge";
import { HistoryFinancialMetrics } from "../components/patients/patientHistory/HistoryFinancialMetrics";
import { PersonalBalanceCard } from "../components/patients/tabs/finance/PersonalBalanceCard";
import { QuickDepositOperationsPanel } from "../components/patients/tabs/finance/QuickDepositOperationsPanel";
import { AppointmentBalanceBadge } from "../components/schedule/appointmentPaymentBadges/AppointmentBalanceBadge";
import { ChairsideBillingItemRow } from "../components/visit/ChairsideBillingItemRow";
import { ChairsidePriceEditor } from "../components/visit/ChairsidePriceEditor";
import { VisitPlanStageHandoffBanner } from "../components/visit/VisitPlanStageHandoffBanner";
import { VisitServiceBillingWidget } from "../components/visit/VisitServiceBillingWidget";
import { VisitBillingTotalsSummary } from "../components/visit/billing/VisitBillingTotalsSummary";
import { EmkServicesSection } from "../components/visit/emk/EmkServicesSection";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import {
	AppLogicProvider,
} from "../contexts/AppLogicContext";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../i18n/formatDisplayMoney";

const noop = () => undefined;

const SAMPLE_TAX_CERT: FamilyTaxCertificateItem = {
	certificateNumber: "КНД-479-01",
	taxYear: "2026",
	payerPatientId: "pat-payer",
	payerFullName: "Тестов Алексей",
	patientId: "pat-patient",
	patientFullName: "Тестова Мария",
	kinshipCode: "1",
	kinshipNameRu: "супруга",
	code01AmountRub: 12.345,
	code02AmountRub: 25,
	grandTotalRub: 37.345,
	estimated13PercentRefundRub: 4.855,
	xmlPayload: "<xml/>",
	xmlFileName: "tax-479.xml",
	signatoryName: "Смирнов И.И.",
};

describe("Batch479 — D-W1 Multi-currency display & input sweep (18 files)", () => {
	it("1. getCurrencyInputMeta and parseNonNegativeMajorDraft enforce RUB/EUR=2, KWD=3, JPY/UZS=0 display", () => {
		const rubMeta = getCurrencyInputMeta("RUB");
		assert.equal(rubMeta.step, "0.01");
		assert.equal(rubMeta.placeholder, "0.00");
		assert.equal(rubMeta.symbol, "₽");
		assert.equal(rubMeta.inputMode, "decimal");

		const eurMeta = getCurrencyInputMeta("EUR");
		assert.equal(eurMeta.step, "0.01");
		assert.equal(eurMeta.placeholder, "0.00");
		assert.equal(eurMeta.symbol, "€");

		const kwdMeta = getCurrencyInputMeta("KWD");
		assert.equal(kwdMeta.step, "0.001");
		assert.equal(kwdMeta.placeholder, "0.000");
		assert.equal(kwdMeta.symbol, "KWD");
		assert.equal(kwdMeta.minorUnitDigits, 3);

		const jpyMeta = getCurrencyInputMeta("JPY");
		assert.equal(jpyMeta.step, "1");
		assert.equal(jpyMeta.placeholder, "0");
		assert.equal(jpyMeta.inputMode, "numeric");
		assert.equal(jpyMeta.minorUnitDigits, 0);

		const uzsMeta = getCurrencyInputMeta("UZS");
		assert.equal(uzsMeta.step, "0.01", "UZS storage has minorUnitDigits=2 so fractional sums must not be truncated by HTML5 step=1");
		assert.equal(uzsMeta.placeholder, "0");
		assert.equal(uzsMeta.displayFractionDigits, 0);
		assert.equal(uzsMeta.minorUnitDigits, 2);
		assert.equal(uzsMeta.inputMode, "decimal");

		assert.deepEqual(parseNonNegativeMajorDraft("", "RUB"), { kind: "empty" });
		assert.deepEqual(parseNonNegativeMajorDraft("   ", "KWD"), { kind: "empty" });

		assert.deepEqual(parseNonNegativeMajorDraft("1 250,50", "RUB"), {
			kind: "valid",
			minorUnits: 125050n,
			majorAmount: 1250.5,
		});
		assert.equal(parseNonNegativeMajorDraft("12.345", "RUB").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("12.345", "EUR").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("-10", "RUB").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("abc", "RUB").kind, "invalid");

		assert.deepEqual(parseNonNegativeMajorDraft("12.345", "KWD"), {
			kind: "valid",
			minorUnits: 12345n,
			majorAmount: 12.345,
		});
		assert.equal(parseNonNegativeMajorDraft("12.3456", "KWD").kind, "invalid");

		assert.deepEqual(parseNonNegativeMajorDraft("1500", "JPY"), {
			kind: "valid",
			minorUnits: 1500n,
			majorAmount: 1500,
		});
		assert.equal(parseNonNegativeMajorDraft("1500.5", "JPY").kind, "invalid");

		assert.deepEqual(parseNonNegativeMajorDraft("15000", "UZS"), {
			kind: "valid",
			minorUnits: 1500000n,
			majorAmount: 15000,
		});
		assert.deepEqual(parseNonNegativeMajorDraft("15000.50", "UZS"), {
			kind: "valid",
			minorUnits: 1500050n,
			majorAmount: 15000.5,
		});
		assert.equal(parseNonNegativeMajorDraft("15000.555", "UZS").kind, "invalid");
	});

	it("2. LiveInvoice* components (Footer, CategoryBreakdown, FiscalBridge, ItemRow) format RUB/KWD/JPY/UZS without leaking ₽", () => {
		const footerKwd = renderToStaticMarkup(
			React.createElement(LiveInvoiceSummaryFooter, {
				grossTotalPrice: 100.5,
				totalDiscountKopecks: 12345,
				netTotalPrice: 88.155,
				discountPercent: 12,
				onCreateInvoice: noop,
				onOpenFiscalModal: noop,
				onExportToPlan: noop,
				onPrint: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(footerKwd.includes("100.500"));
		assert.ok(footerKwd.includes("12.345"));
		assert.ok(footerKwd.includes("88.155"));
		assert.equal(footerKwd.includes("₽"), false);

		const footerRub = renderToStaticMarkup(
			React.createElement(LiveInvoiceSummaryFooter, {
				grossTotalPrice: 4500,
				totalDiscountKopecks: 45000,
				netTotalPrice: 4050,
				discountPercent: 10,
				onCreateInvoice: noop,
				onOpenFiscalModal: noop,
				onExportToPlan: noop,
				onPrint: noop,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		).replace(/\u00a0/g, " ");
		assert.ok(footerRub.includes("4 500 ₽"));
		assert.ok(footerRub.includes("−450 ₽"));
		assert.ok(footerRub.includes("4 050 ₽"));

		const catJpy = renderToStaticMarkup(
			React.createElement(LiveInvoiceCategoryBreakdown, {
				categoryBreakdown: { Терапия: { count: 1, subtotal: 1500 } },
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(catJpy.includes("1,500"));
		assert.equal(catJpy.includes(".00"), false);
		assert.equal(catJpy.includes("₽"), false);

		const rowKwd = renderToStaticMarkup(
			React.createElement(LiveInvoiceItemRow, {
				item: {
					toothNumber: 16,
					code: "C01",
					category: "Терапия",
					title: "Пломба",
					price: 12.345,
					quantity: 3,
				},
				onUpdateQty: noop,
				onExcludeItem: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(rowKwd.includes("37.035"), "3 * 12.345 KWD must equal exact 37.035");
		assert.ok(rowKwd.includes("12.345/ед."));
		assert.equal(rowKwd.includes("₽"), false);

		const rowUnpriced = renderToStaticMarkup(
			React.createElement(LiveInvoiceItemRow, {
				item: {
					toothNumber: 16,
					code: "C02",
					category: "Терапия",
					title: "Услуга без цены",
					price: Number.NaN,
					quantity: 1,
				},
				onUpdateQty: noop,
				onExcludeItem: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(rowUnpriced.includes("Не в прайсе"));
		assert.equal(rowUnpriced.includes("₽"), false);

		const bridgeClosed = renderToStaticMarkup(
			React.createElement(LiveInvoiceFiscalBridge, {
				isOpen: false,
				baseItems: [],
				patientId: "pat-1",
				netTotalPrice: 12.345,
				onClose: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.equal(bridgeClosed, "");
	});

	it("3. Schedule & Patient balance components handle RUB/KWD/JPY/UZS, zero debt, and null/NaN honesty", () => {
		const apptDebtKwd = renderToStaticMarkup(
			React.createElement(AppointmentBalanceBadge, {
				balance: -12.345,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(apptDebtKwd.includes("12.345"));
		assert.equal(apptDebtKwd.includes("₽"), false);
		assert.equal(
			renderToStaticMarkup(React.createElement(AppointmentBalanceBadge, { balance: null, currencyCode: "KWD" })),
			"",
		);

		const apptAdvUzs = renderToStaticMarkup(
			React.createElement(AppointmentBalanceBadge, {
				balance: 15000,
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		assert.equal(apptAdvUzs.includes("₽"), false);
		assert.equal(apptAdvUzs.includes(".00"), false);

		const histZeroKwd = renderToStaticMarkup(
			React.createElement(HistoryFinancialMetrics, {
				summary: {
					totalBilledRub: 12.345,
					totalPaidRub: 12.345,
					totalPendingRub: 0,
					visitsCount: 1,
					warrantiesCount: 0,
				},
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(histZeroKwd.includes("12.345"));
		assert.ok(histZeroKwd.includes("(без долга)"));
		assert.equal(histZeroKwd.includes("₽"), false);

		const histRubZero = renderToStaticMarkup(
			React.createElement(HistoryFinancialMetrics, {
				summary: {
					totalBilledRub: 5000,
					totalPaidRub: 5000,
					totalPendingRub: 0,
					visitsCount: 1,
					warrantiesCount: 0,
				},
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		).replace(/\u00a0/g, " ");
		assert.ok(histRubZero.includes("0 ₽ (без долга)"));

		const personalZeroJpy = renderToStaticMarkup(
			React.createElement(PersonalBalanceCard, {
				personalBalance: 0,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(personalZeroJpy.includes("Баланс "));
		assert.equal(personalZeroJpy.includes("₽"), false);
		assert.equal(personalZeroJpy.includes(".00"), false);

		const personalPosKwd = renderToStaticMarkup(
			React.createElement(PersonalBalanceCard, {
				personalBalance: 12.345,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(personalPosKwd.includes("+"));
		assert.ok(personalPosKwd.includes("12.345"));
		assert.equal(personalPosKwd.includes("₽"), false);

		const headerNull = renderToStaticMarkup(
			React.createElement(PatientHeaderBalanceBadge, {
				balance: null,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(headerNull.includes(">—<"));
		assert.equal(headerNull.includes("₽"), false);

		const headerZeroKwd = renderToStaticMarkup(
			React.createElement(PatientHeaderBalanceBadge, {
				balance: 0,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(headerZeroKwd.includes("KWD"));
		assert.equal(headerZeroKwd.includes("₽"), false);

		const headerDebtEur = renderToStaticMarkup(
			React.createElement(PatientHeaderBalanceBadge, {
				balance: -45.5,
				currencyCode: "EUR",
				locale: "de-DE",
			}),
		);
		assert.ok(headerDebtEur.includes("Долг"));
		assert.ok(headerDebtEur.includes("45,50"));
		assert.equal(headerDebtEur.includes("₽"), false);

		const quickJpy = renderToStaticMarkup(
			React.createElement(QuickDepositOperationsPanel, {
				personalBalance: 5000,
				isSubmitting: false,
				onExecute: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(quickJpy.includes('inputMode="numeric"'));
		assert.equal(quickJpy.includes("₽"), false);
		assert.equal(quickJpy.includes(".00"), false);
	});

	it("4. Family wallet sections enforce dynamic step/placeholder and format tax certificates without ₽ leaks", () => {
		const topupKwd = renderToStaticMarkup(
			React.createElement(FamilyDepositTopupSection, {
				topupAmount: "",
				setTopupAmount: noop,
				topupPayerId: "m1",
				setTopupPayerId: noop,
				topupMethod: "card",
				setTopupMethod: noop,
				topupComment: "",
				setTopupComment: noop,
				membersList: [{ id: "m1", fullName: "Тест" }],
				submitting: false,
				topupAmountInputId: "topup-kwd",
				onSubmitTopup: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(topupKwd.includes('step="0.001"'));
		assert.ok(topupKwd.includes('placeholder="0.000"'));
		assert.ok(topupKwd.includes("(KWD):"));
		assert.equal(topupKwd.includes("₽"), false);

		const topupUzs = renderToStaticMarkup(
			React.createElement(FamilyDepositTopupSection, {
				topupAmount: "",
				setTopupAmount: noop,
				topupPayerId: "m1",
				setTopupPayerId: noop,
				topupMethod: "card",
				setTopupMethod: noop,
				topupComment: "",
				setTopupComment: noop,
				membersList: [{ id: "m1", fullName: "Тест" }],
				submitting: false,
				topupAmountInputId: "topup-uzs",
				onSubmitTopup: noop,
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		assert.ok(topupUzs.includes('step="0.01"'));
		assert.ok(topupUzs.includes('placeholder="0"'));
		assert.ok(topupUzs.includes('inputMode="decimal"'));
		assert.equal(topupUzs.includes("₽"), false);

		const topupJpy = renderToStaticMarkup(
			React.createElement(FamilyDepositTopupSection, {
				topupAmount: "",
				setTopupAmount: noop,
				topupPayerId: "m1",
				setTopupPayerId: noop,
				topupMethod: "card",
				setTopupMethod: noop,
				topupComment: "",
				setTopupComment: noop,
				membersList: [{ id: "m1", fullName: "Тест" }],
				submitting: false,
				topupAmountInputId: "topup-jpy",
				onSubmitTopup: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(topupJpy.includes('step="1"'));
		assert.ok(topupJpy.includes('placeholder="0"'));
		assert.ok(topupJpy.includes('inputMode="numeric"'));
		assert.equal(topupJpy.includes("₽"), false);

		const spendJpy = renderToStaticMarkup(
			React.createElement(FamilyWalletSpendSection, {
				familyData: { id: "fam-1", name: "Семья", balance: 15000, headPatientId: "m1" },
				familyBalanceNumeric: 15000,
				spendPatientId: "m1",
				setSpendPatientId: noop,
				spendAmount: "",
				setSpendAmount: noop,
				membersList: [{ id: "m1", fullName: "Тест" }],
				submitting: false,
				spendAmountInputId: "spend-jpy",
				onSubmitSpend: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(spendJpy.includes('step="1"'));
		assert.ok(spendJpy.includes('placeholder="0"'));
		assert.ok(spendJpy.includes("15,000"));
		assert.equal(spendJpy.includes("₽"), false);

		const spendEur = renderToStaticMarkup(
			React.createElement(FamilyWalletSpendSection, {
				familyData: { id: "fam-1", name: "Семья", balance: 250.5, headPatientId: "m1" },
				familyBalanceNumeric: 250.5,
				spendPatientId: "m1",
				setSpendPatientId: noop,
				spendAmount: "",
				setSpendAmount: noop,
				membersList: [{ id: "m1", fullName: "Тест" }],
				submitting: false,
				spendAmountInputId: "spend-eur",
				onSubmitSpend: noop,
				currencyCode: "EUR",
				locale: "de-DE",
			}),
		);
		assert.ok(spendEur.includes('step="0.01"'));
		assert.ok(spendEur.includes('placeholder="0.00"'));
		assert.ok(spendEur.includes("250,50"));
		assert.equal(spendEur.includes("₽"), false);

		const taxKwdHtml = buildTaxCertificateHtml(
			SAMPLE_TAX_CERT,
			{ timezone: "Europe/Moscow", currencyCode: "KWD", locale: "en-KW" },
			"2026-12-30T10:00:00Z",
		);
		assert.ok(taxKwdHtml.includes("13% НДФЛ"));
		assert.ok(taxKwdHtml.includes("ПП РФ № 458"));
		assert.ok(taxKwdHtml.includes("12.345"));
		assert.ok(taxKwdHtml.includes("37.345"));
		assert.equal(taxKwdHtml.includes("₽"), false);

		const taxCardJpy = renderToStaticMarkup(
			React.createElement(FamilyWalletTaxSummaryCard, {
				selectedYear: 2026,
				totalGrand: 15000,
				totalCode01: 10000,
				totalCode02: 5000,
				totalRefund13: 1950,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(taxCardJpy.includes("15,000"));
		assert.equal(taxCardJpy.includes("₽"), false);

		const taxSectionEmpty = renderToStaticMarkup(
			React.createElement(FamilyWalletTaxSection, {
				familyData: null,
				patientId: "pat-empty",
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.equal(taxSectionEmpty.includes("₽"), false);
	});

	it("5. Visit billing components format RUB/KWD/JPY cleanly and validate currency-specific price drafts", () => {
		const editorKwdInvalid = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: {
					id: "svc-kwd",
					code804n: "A16.07.002",
					title: "Filling",
					quantity: 1,
					unitPriceRub: 12.345,
				},
				initialRawPrice: "12.3456",
				onQuantityChange: noop,
				onStepPrice: noop,
				onPriceChange: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(editorKwdInvalid.includes('placeholder="0.000"'));
		assert.ok(editorKwdInvalid.includes('role="alert"'));
		assert.ok(editorKwdInvalid.includes("12.345"));
		assert.equal(editorKwdInvalid.includes("₽"), false);

		const editorKwdValid = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: {
					id: "svc-kwd-ok",
					code804n: "A16.07.002",
					title: "Filling",
					quantity: 1,
					unitPriceRub: 12.345,
				},
				initialRawPrice: "12.345",
				onQuantityChange: noop,
				onStepPrice: noop,
				onPriceChange: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.equal(editorKwdValid.includes('role="alert"'), false);

		const editorJpyInvalid = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: {
					id: "svc-jpy",
					code804n: "A16.07.002",
					title: "Filling",
					quantity: 1,
					unitPriceRub: 1500,
				},
				initialRawPrice: "1500.5",
				onQuantityChange: noop,
				onStepPrice: noop,
				onPriceChange: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(editorJpyInvalid.includes('inputMode="numeric"'));
		assert.ok(editorJpyInvalid.includes('placeholder="0"'));
		assert.ok(editorJpyInvalid.includes('role="alert"'));
		assert.equal(editorJpyInvalid.includes("₽"), false);

		const editorUzsValid = renderToStaticMarkup(
			React.createElement(ChairsidePriceEditor, {
				item: {
					id: "svc-uzs",
					code804n: "A16.07.002",
					title: "Filling",
					quantity: 1,
					unitPriceRub: 15000.5,
				},
				initialRawPrice: "15000.50",
				onQuantityChange: noop,
				onStepPrice: noop,
				onPriceChange: noop,
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		assert.ok(editorUzsValid.includes('inputMode="decimal"'));
		assert.ok(editorUzsValid.includes('placeholder="0"'));
		assert.equal(editorUzsValid.includes('role="alert"'), false);
		assert.equal(editorUzsValid.includes("₽"), false);

		const rowWarrantyKwd = renderToStaticMarkup(
			React.createElement(ChairsideBillingItemRow, {
				item: {
					id: "row-1",
					code804n: "A16.07.002",
					title: "Filling",
					quantity: 1,
					unitPriceRub: 12.345,
					isWarranty: true,
				},
				index: 0,
				isWarranty100: false,
				onToggleWarranty: noop,
				onQuantityChange: noop,
				onStepPrice: noop,
				onPriceChange: noop,
				onRemoveService: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(rowWarrantyKwd.includes("Гарантия 100%"));
		assert.ok(rowWarrantyKwd.includes("KWD"));
		assert.equal(rowWarrantyKwd.includes("₽"), false);

		const rowManualUnpriced = renderToStaticMarkup(
			React.createElement(ChairsideBillingItemRow, {
				item: {
					id: "row-unpriced",
					code804n: "A16.07.002",
					title: "Custom",
					quantity: 1,
					unitPriceRub: 0,
					requiresManualPricing: true,
				},
				index: 0,
				isWarranty100: false,
				onToggleWarranty: noop,
				onQuantityChange: noop,
				onStepPrice: noop,
				onPriceChange: noop,
				onRemoveService: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(rowManualUnpriced.includes("Цена не задана"));
		assert.equal(rowManualUnpriced.includes("₽"), false);

		const handoffJpy = renderToStaticMarkup(
			React.createElement(VisitPlanStageHandoffBanner, {
				loadedTreatmentPlan: {
					id: "p1",
					name: "Plan",
					items: [
						{ id: "i1", stageNumber: 1, code804n: "A16", name: "S1", price: 1500, quantity: 1 },
						{ id: "i2", stageNumber: 2, code804n: "A17", name: "S2", price: 2500, quantity: 1 },
					],
				},
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(handoffJpy.includes("1,500"));
		assert.ok(handoffJpy.includes("4,000"));
		assert.equal(handoffJpy.includes("₽"), false);

		const totalsKwd = renderToStaticMarkup(
			React.createElement(VisitBillingTotalsSummary, {
				totals: {
					rawTotalRub: 100.5,
					discountRub: 12.345,
					totalDueRub: 88.155,
					effectiveDiscountPercent: 12.3,
					isWarranty100: false,
					itemsCount: 1,
					totalLabCostRub: 10.25,
				},
				isGlobalWarranty100: false,
				globalDiscountPercent: 12,
				globalDiscountReason: "Скидка",
				onApplyGlobalDiscount: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(totalsKwd.includes("100.500"));
		assert.ok(totalsKwd.includes("12.345"));
		assert.ok(totalsKwd.includes("88.155"));
		assert.ok(totalsKwd.includes("10.250"));
		assert.equal(totalsKwd.includes("₽"), false);

		const widgetWarrantyJpy = renderToStaticMarkup(
			React.createElement(VisitServiceBillingWidget, {
				initialServices: [
					{
						id: "w-1",
						code804n: "A16.07.002",
						title: "Filling",
						quantity: 1,
						unitPriceRub: 5000,
						isWarranty: true,
					},
				],
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(widgetWarrantyJpy.includes("(Гарантия)"));
		assert.equal(widgetWarrantyJpy.includes("₽"), false);

		const emkKwd = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: createTestDashboard({
							serviceCatalog: [
								{
									id: "cat-1",
									code: "B01.065.001",
									title: "Consultation",
									category: "therapy",
									basePriceRub: 12.345,
									durationMinutes: 30,
									active: true,
								},
							],
						}),
					},
				},
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					updateVisitNoteField: noop,
					isDemoMode: false,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.ok(emkKwd.includes("12.345"));
		assert.equal(emkKwd.includes("₽"), false);

		const emkProdUnpriced = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: createTestDashboard({ serviceCatalog: [] }),
					},
				},
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					updateVisitNoteField: noop,
					isDemoMode: false,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.ok(emkProdUnpriced.includes('aria-label="Цена не задана"'));
		assert.equal(emkProdUnpriced.includes("₽"), false);
	});
});
