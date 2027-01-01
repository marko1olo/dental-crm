import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildAdvertisingChannelMetric,
	type GeneratedDocument,
} from "@dental/shared";
import {
	disableDemoShowcaseMode,
	enableDemoShowcaseMode,
} from "../lib/demoMode";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../i18n/formatDisplayMoney";
import { formatRubles } from "../components/portal/patientCabinet/engine/patientCabinetFormatters";
import { DocumentsTaxStatBoxes } from "../components/portal/patientCabinet/tabs/documents/DocumentsTaxStatBoxes";
import { generateCompletedWorksActHtml } from "../components/portal/patientCabinet/documents/documentsCompletedWorksAct";
import { DEMO_PATIENT_CABINET } from "../components/portal/patientCabinet/patientCabinetPresets";
import { CabinetFinanceTab } from "../components/portal/telegramMiniApp/cabinet/CabinetFinanceTab";
import { CabinetTaxSheet } from "../components/portal/telegramMiniApp/cabinet/CabinetTaxSheet";
import { CabinetTaxTab } from "../components/portal/telegramMiniApp/cabinet/CabinetTaxTab";
import { CabinetTreatmentPlansTab } from "../components/portal/telegramMiniApp/cabinet/CabinetTreatmentPlansTab";
import { FamilySummaryBanner } from "../components/portal/patientCabinet/tabs/family/FamilySummaryBanner";
import { OverviewStatusHero } from "../components/portal/patientCabinet/tabs/overview/OverviewStatusHero";
import { MarketingRomiTable } from "../components/marketing/MarketingRomiTable";
import { MarketingNewPromoForm } from "../components/marketing/MarketingNewPromoForm";
import { MarketingRomiAddChannelForm } from "../components/marketing/MarketingRomiAddChannelForm";
import { MarketingRomiMobileCard } from "../components/marketing/MarketingRomiMobileCard";
import { FunnelChannelsCompactStrip } from "../components/leads/FunnelChannelsCompactStrip";
import { FunnelBudgetAdjuster } from "../components/leads/FunnelBudgetAdjuster";
import { FunnelChannelsTableRow } from "../components/leads/FunnelChannelsTableRow";
import { LeadFormDetailsFields } from "../components/leads/leadForm/LeadFormDetailsFields";
import { LeadFormModal } from "../components/leads/LeadFormModal";
import {
	exportFunnelReportCsv,
	exportFunnelReportSummaryText,
} from "../components/leads/leadsFunnelExport";
import { calculateFunnelAnalysis } from "../components/leads/leadsFunnelEngine";
import { PaymentInvoiceDocumentForm } from "../components/documents/forms/PaymentInvoiceDocumentForm";
import { MobileDocumentItemCard } from "../components/documents/mobile/MobileDocumentItemCard";
import { DocumentsPackageSelector } from "../components/documents/studio/DocumentsPackageSelector";

const noop = () => {};

const SAMPLE_DOC: GeneratedDocument = {
	id: "doc-485-1",
	organizationId: "org-485",
	patientId: "pat-485",
	visitId: null,
	kind: "completed_works_act",
	title: "Акт выполненных работ",
	status: "issued",
	issuedAt: "2026-10-15T10:00:00.000Z",
	totalAmountRub: 12.345,
};

const SAMPLE_ROMI_METRIC = buildAdvertisingChannelMetric({
	id: "ch-485-1",
	channelKey: "yandex_maps",
	nameRu: "Яндекс Карты",
	categoryRu: "Гео-сервисы",
	spentKopecks: 12345,
	leadsCount: 10,
	primaryPatientsCount: 5,
	repeatVisitsCount: 2,
	revenueKopecks: 50000,
});

describe("Batch485 — Audit29-RO §4.1 D-W2 Multi-Currency Sweep (RUB/KWD/JPY/UZS)", () => {
	it("1. patientCabinetFormatters.formatRubles respects currencyCode, locale, and active clinic currency", () => {
		assert.equal(formatRubles(25000), "25\u00a0000\u00a0₽");
		assert.equal(formatRubles(1500.5), "1\u00a0500,50\u00a0₽");
		assert.equal(formatRubles(12.345, { currencyCode: "KWD", locale: "en-KW" }), "KWD\u00a012.345");
		assert.equal(formatRubles(12, "KWD", "en-KW"), "KWD\u00a012.000");
		assert.equal(formatRubles(1500, { currencyCode: "JPY", locale: "ja-JP" }), "￥1,500");

		const uzs = formatRubles(15000, { currencyCode: "UZS", locale: "uz-Latn-UZ" });
		assert.equal(uzs.includes("₽"), false, "UZS must not leak ₽");
		assert.equal(uzs.includes(".00"), false, "UZS display must stay 0-decimal");

		const prevCurrency = activeStaffUiLocaleState.currencyCode;
		const prevLocale = activeStaffUiLocaleState.current;
		try {
			activeStaffUiLocaleState.currencyCode = "KWD";
			activeStaffUiLocaleState.current = "en-US";
			const fromActive = formatRubles(12.345);
			assert.ok(fromActive.includes("12.345"));
			assert.equal(fromActive.includes("₽"), false);
		} finally {
			activeStaffUiLocaleState.currencyCode = prevCurrency;
			activeStaffUiLocaleState.current = prevLocale;
		}
	});

	it("2. DocumentsTaxStatBoxes and generateCompletedWorksActHtml preserve RF statutory rules and format multi-currency", () => {
		const taxRub = renderToStaticMarkup(
			React.createElement(DocumentsTaxStatBoxes, {
				taxDeductionCalc: {
					taxYear: 2026,
					code01SpentRub: 150000,
					code01RefundRub: 19500,
					code02SpentRub: 200000,
					code02RefundRub: 26000,
					totalSpentRub: 350000,
					totalRefundRub: 45500,
					isCode01Capped: true,
				},
				onDownloadTaxCertificateDirect: noop,
				onPrint: noop,
				onOpenTaxCertificateSheet: noop,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(taxRub.includes("150\u00a0000\u00a0₽"));
		assert.ok(taxRub.includes("19\u00a0500\u00a0₽"));
		assert.ok(taxRub.includes("45\u00a0500\u00a0₽"));

		const taxKwd = renderToStaticMarkup(
			React.createElement(DocumentsTaxStatBoxes, {
				taxDeductionCalc: {
					taxYear: 2026,
					code01SpentRub: 12.345,
					code01RefundRub: 1.605,
					code02SpentRub: 10,
					code02RefundRub: 1.3,
					totalSpentRub: 22.345,
					totalRefundRub: 2.905,
					isCode01Capped: false,
				},
				onDownloadTaxCertificateDirect: noop,
				onPrint: noop,
				onOpenTaxCertificateSheet: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(taxKwd.includes("12.345"));
		assert.ok(taxKwd.includes("2.905"));
		assert.ok(taxKwd.includes("150\u00a0000\u00a0₽"), "RF statutory Code 01 limit must remain preserved");
		assert.ok(taxKwd.includes("19\u00a0500\u00a0₽"), "RF statutory Code 01 max refund must remain preserved");

		const baseInv = DEMO_PATIENT_CABINET.invoices[0];
		assert.ok(baseInv);
		const actRub = generateCompletedWorksActHtml(baseInv, DEMO_PATIENT_CABINET);
		assert.ok(actRub.includes("54-ФЗ"));
		assert.ok(actRub.includes("ст. 720 ГК РФ"));

		const actKwd = generateCompletedWorksActHtml(
			{
				...baseInv,
				totalAmountRub: 12.345,
				items: [
					{
						code: "SRV-1",
						titleRu: "Осмотр",
						quantity: 1,
						priceRub: 12.345,
						totalRub: 12.345,
					},
				],
			},
			DEMO_PATIENT_CABINET,
			{ currencyCode: "KWD", locale: "en-KW" },
		);
		assert.ok(actKwd.includes("54-ФЗ"), "Legal reference on line 60 must remain intact");
		assert.ok(actKwd.includes("KWD\u00a012.345"));
		assert.equal(actKwd.includes("₽"), false, "KWD act must not leak ₽");

		const actJpy = generateCompletedWorksActHtml(
			{
				...baseInv,
				totalAmountRub: 1500,
				items: [{ code: "SRV-1", titleRu: "Осмотр", quantity: 1, priceRub: 1500, totalRub: 1500 }],
			},
			DEMO_PATIENT_CABINET,
			{ currencyCode: "JPY", locale: "ja-JP" },
		);
		assert.ok(actJpy.includes("1,500"));
		assert.equal(actJpy.includes("₽"), false, "JPY act must not leak ₽");
	});

	it("3. Telegram Mini App tabs format balances, taxes, and exact KWD 3-dec treatment plan math", () => {
		const finKwd = renderToStaticMarkup(
			React.createElement(CabinetFinanceTab, {
				bonusBalance: 12.345,
				depositBalance: 50.5,
				isDemo: true,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(finKwd.includes("12.345"));
		assert.ok(finKwd.includes("50.500"));
		assert.equal(finKwd.includes("₽"), false, "KWD CabinetFinanceTab must not leak ₽");
		assert.equal(finKwd.includes("1 рубль"), false, "KWD CabinetFinanceTab must not say 1 рубль");

		const finUzs = renderToStaticMarkup(
			React.createElement(CabinetFinanceTab, {
				bonusBalance: 15000,
				depositBalance: 25000,
				isDemo: false,
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		assert.equal(finUzs.includes("₽"), false, "UZS CabinetFinanceTab must not leak ₽");
		assert.equal(finUzs.includes(".00"), false);

		const taxTabKwd = renderToStaticMarkup(
			React.createElement(CabinetTaxTab, {
				taxYear: 2026,
				totalYearExpense: 12.345,
				calculatedDeduction: 1.605,
				onOpenTaxSheet: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(taxTabKwd.includes("KWD\u00a012.345"));
		assert.equal(taxTabKwd.includes("19\u00a0500\u00a0₽"), false, "Non-RUB tax tab hides RF 19 500 ₽ limit");
		assert.equal(taxTabKwd.includes("nalog.gov.ru"), false, "Non-RUB tax tab hides nalog.gov.ru");

		const taxSheetJpy = renderToStaticMarkup(
			React.createElement(CabinetTaxSheet, {
				isOpen: true,
				onClose: noop,
				taxYear: 2026,
				onChangeTaxYear: noop,
				payerType: "self",
				onChangePayerType: noop,
				payerFullName: "Test",
				onChangePayerFullName: noop,
				payerInn: "",
				onChangePayerInn: noop,
				payerPassport: "",
				onChangePayerPassport: noop,
				serviceCode: "1",
				onChangeServiceCode: noop,
				isTaxCertGenerated: false,
				onGenerateCert: noop,
				onResetCert: noop,
				calculatedDeduction: 1500,
				totalYearExpense: 15000,
				taxCopiedNotice: false,
				onDownloadTaxCert: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(taxSheetJpy.includes("15,000"));
		assert.equal(taxSheetJpy.includes("15,000.00"), false);
		assert.equal(taxSheetJpy.includes("НДФЛ"), false, "Non-RUB tax sheet hides RF 13% НДФЛ");
		assert.equal(taxSheetJpy.includes("Налоги ФЛ"), false, "Non-RUB tax sheet hides Налоги ФЛ");
		assert.equal(taxSheetJpy.includes("150\u00a0000\u00a0₽"), false, "Non-RUB tax sheet hides RF 150 000 ₽ limit");

		const plansKwd = renderToStaticMarkup(
			React.createElement(CabinetTreatmentPlansTab, {
				plans: [
					{
						id: "p-kwd",
						title: "Plan KWD",
						totalCostRub: 12.345,
						paidCostRub: 2.34,
						status: "approved",
						stages: [{ id: "st-1", title: "Stage 1", costRub: 12.345, status: "pending" }],
					},
				],
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(plansKwd.includes("10.005"), "KWD remainder must retain exact 3 decimal places without /100 rounding");
		assert.ok(plansKwd.includes("12.345"));
		assert.equal(plansKwd.includes("₽"), false, "KWD treatment plans must not leak ₽");
	});

	it("4. FamilySummaryBanner & OverviewStatusHero respect non-RUB currencies without ₽ leaks", () => {
		const famKwd = renderToStaticMarkup(
			React.createElement(FamilySummaryBanner, {
				membersCount: 3,
				familyBalance: 12.345,
				familyBonusPool: 1500,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(famKwd.includes("KWD\u00a012.345"));
		assert.ok(famKwd.includes("1,500 бонусов"));
		assert.equal(famKwd.includes("₽"), false);

		const heroJpy = renderToStaticMarkup(
			React.createElement(OverviewStatusHero, {
				data: {
					...DEMO_PATIENT_CABINET,
					familyBalanceRub: 25000,
					familyBonusPool: 1200,
					familyMembersCount: 2,
				},
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(heroJpy.includes("25,000"));
		assert.ok(heroJpy.includes("1,200 бонусов"));
		assert.equal(heroJpy.includes("₽"), false);
	});

	it("5. Marketing components use dynamic currency headers, minorUnitDigits step/placeholder, and strict parsing", () => {
		let tableKwd = "";
		let tableJpy = "";
		try {
			enableDemoShowcaseMode();
			tableKwd = renderToStaticMarkup(
				React.createElement(MarketingRomiTable, {
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			);
			tableJpy = renderToStaticMarkup(
				React.createElement(MarketingRomiTable, {
					currencyCode: "JPY",
					locale: "ja-JP",
				}),
			);
		} finally {
			disableDemoShowcaseMode();
		}
		assert.ok(tableKwd.includes("Расход, KWD"));
		assert.ok(tableKwd.includes("Выручка, KWD"));
		assert.ok(tableKwd.includes('step="0.001"'));
		assert.equal(tableKwd.includes("Расход, ₽"), false);
		assert.equal(tableKwd.includes('step="500"'), false);

		assert.ok(tableJpy.includes("Расход, ¥"));
		assert.ok(tableJpy.includes('step="1"'));
		assert.equal(tableJpy.includes("Расход, ₽"), false);

		const mobileKwd = renderToStaticMarkup(
			React.createElement(MarketingRomiMobileCard, {
				metric: SAMPLE_ROMI_METRIC,
				getInputValue: (_id, _field, def) => def,
				onInputChange: noop,
				onInputBlur: noop,
				onRemoveChannel: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(mobileKwd.includes("Расход, KWD"));
		assert.ok(mobileKwd.includes("Выручка, KWD"));
		assert.ok(mobileKwd.includes('step="0.001"'));
		assert.ok(mobileKwd.includes('placeholder="0.000"'));
		assert.ok(mobileKwd.includes('value="12.345"'));
		assert.equal(mobileKwd.includes("₽"), false);

		const mobileUzs = renderToStaticMarkup(
			React.createElement(MarketingRomiMobileCard, {
				metric: SAMPLE_ROMI_METRIC,
				getInputValue: (_id, _field, def) => def,
				onInputChange: noop,
				onInputBlur: noop,
				onRemoveChannel: noop,
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
			}),
		);
		assert.ok(mobileUzs.includes('step="0.01"'));
		assert.ok(mobileUzs.includes('placeholder="0"'));
		assert.ok(mobileUzs.includes('inputMode="decimal"'));
		assert.equal(mobileUzs.includes("₽"), false);

		const mobileJpy = renderToStaticMarkup(
			React.createElement(MarketingRomiMobileCard, {
				metric: SAMPLE_ROMI_METRIC,
				getInputValue: (_id, _field, def) => def,
				onInputChange: noop,
				onInputBlur: noop,
				onRemoveChannel: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(mobileJpy.includes('step="1"'));
		assert.ok(mobileJpy.includes('placeholder="0"'));
		assert.ok(mobileJpy.includes('inputMode="numeric"'));
		assert.equal(mobileJpy.includes("₽"), false);

		const addKwd = renderToStaticMarkup(
			React.createElement(MarketingRomiAddChannelForm, {
				channelsCount: 1,
				onSaveChannel: noop,
				onCancel: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(addKwd.includes("Расход, KWD"));
		assert.ok(addKwd.includes('placeholder="0.000"'));
		assert.equal(addKwd.includes("₽"), false);

		const promoKwd = renderToStaticMarkup(
			React.createElement(MarketingNewPromoForm, {
				onSave: noop,
				onClose: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(promoKwd.includes("Минимальный чек (KWD)"));
		assert.ok(promoKwd.includes('placeholder="0.000"'));
		assert.equal(promoKwd.includes("₽"), false);

		const promoJpy = renderToStaticMarkup(
			React.createElement(MarketingNewPromoForm, {
				onSave: noop,
				onClose: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(promoJpy.includes('inputMode="numeric"'));
		assert.ok(promoJpy.includes('placeholder="0"'));
		assert.equal(promoJpy.includes("₽"), false);

		// Strict draft parser check across 0/2/3 minor digits
		const kwdOk = parseNonNegativeMajorDraft("12.345", "KWD");
		assert.equal(kwdOk.kind, "valid");
		if (kwdOk.kind === "valid") assert.equal(kwdOk.minorUnits, 12345n);
		assert.equal(parseNonNegativeMajorDraft("12.3456", "KWD").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("1500.5", "JPY").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("1500", "JPY").kind, "valid");
		assert.equal(parseNonNegativeMajorDraft("12.345", "RUB").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("1 250,50", "RUB").kind, "valid");
		assert.equal(getCurrencyInputMeta("UZS").step, "0.01");
		assert.equal(getCurrencyInputMeta("UZS").placeholder, "0");
		assert.equal(getCurrencyInputMeta("JPY").step, "1");
		assert.equal(getCurrencyInputMeta("KWD").step, "0.001");
		assert.equal(parseNonNegativeMajorDraft("15000", "UZS").kind, "valid");
		assert.equal(parseNonNegativeMajorDraft("15000.50", "UZS").kind, "valid");
		assert.equal(parseNonNegativeMajorDraft("15000.555", "UZS").kind, "invalid");
	});

	it("6. Leads components & leadsFunnelExport emit currency-aware CSV, digest, and input metadata", () => {
		const analysis = calculateFunnelAnalysis(
			[
				{
					id: "l-1",
					name: "Test",
					source: "Яндекс.Директ",
					status: "consult_booked",
					isPaid: true,
					actualRevenueRub: 12.345,
				},
			],
			"month",
			{
				yandex_direct: 5.5,
				yandex_maps: 0,
				gis_2: 0,
				gis2: 0,
				prodoctorov: 0,
				sberhealth: 0,
				site_seo: 0,
				social_media: 0,
				recommendations: 0,
				other: 0,
			},
		);

		const kwdAnalysis = {
			...analysis,
			summary: {
				...analysis.summary,
				totalMarketingSpendRub: 5.5,
				totalRevenueRub: 12.345,
				netMarketingProfitRub: 6.845,
				avgBillRub: 12.345,
				cplRub: 5.5,
				cacRub: 5.5,
				ltvEstimatedRub: 12.345,
			},
			channels: analysis.channels.map((entry) => ({
				...entry,
				spendRub: 5.5,
				revenueRub: 12.345,
				cplRub: 5.5,
				cacRub: 5.5,
			})),
		};

		const csvKwd = exportFunnelReportCsv(kwdAnalysis, { currencyCode: "KWD", locale: "en-KW" });
		assert.ok(csvKwd.includes("Расход (KWD)"));
		assert.ok(csvKwd.includes(";KWD"));
		assert.equal(csvKwd.includes("руб."), false);
		assert.equal(csvKwd.includes("(руб)"), false);

		const csvRub = exportFunnelReportCsv(analysis, { currencyCode: "RUB", locale: "ru-RU" });
		assert.ok(csvRub.includes("Расход (руб)"));
		assert.ok(csvRub.includes(";руб."));

		const summaryKwd = exportFunnelReportSummaryText(kwdAnalysis, {
			currencyCode: "KWD",
			locale: "en-KW",
		});
		assert.ok(summaryKwd.includes("KWD"));
		assert.ok(summaryKwd.includes("12.345"));
		assert.ok(summaryKwd.includes("5.500"));
		assert.equal(summaryKwd.includes("₽"), false);

		// Legacy string 2nd argument must remain supported
		const legacySummary = exportFunnelReportSummaryText(analysis, "all");
		assert.ok(legacySummary.includes("₽"));

		const stripKwd = renderToStaticMarkup(
			React.createElement(FunnelChannelsCompactStrip, {
				channelsLength: 1,
				summary: kwdAnalysis.summary,
				onToggle: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(stripKwd.includes("12.345"));
		assert.equal(stripKwd.includes("₽"), false);

		const budgetKwd = renderToStaticMarkup(
			React.createElement(FunnelBudgetAdjuster, {
				isOpen: true,
				customSpends: {
					yandex_direct: 12.345,
					yandex_maps: 0,
					gis_2: 0,
					gis2: 0,
					prodoctorov: 0,
					sberhealth: 0,
					site_seo: 0,
					social_media: 0,
					recommendations: 0,
					other: 0,
				},
				onBudgetChange: noop,
				onResetBudgets: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(budgetKwd.includes("(KWD/мес)"));
		assert.ok(budgetKwd.includes('placeholder="0.000"'));
		assert.ok(budgetKwd.includes('value="12.345"'));
		assert.equal(budgetKwd.includes("₽"), false);

		const ch = kwdAnalysis.channels[0];
		assert.ok(ch);
		const rowKwd = renderToStaticMarkup(
			React.createElement(
				"table",
				null,
				React.createElement(
					"tbody",
					null,
					React.createElement(FunnelChannelsTableRow, {
						ch,
						currencyCode: "KWD",
						locale: "en-KW",
					}),
				),
			),
		);
		assert.ok(rowKwd.includes("12.345"));
		assert.equal(rowKwd.includes("₽"), false);

		const leadFieldsKwd = renderToStaticMarkup(
			React.createElement(LeadFormDetailsFields, {
				editForm: { expectedRevenue: "12.345" },
				setEditForm: noop,
				fieldStyle: {},
				rowStyle: {},
				borderColor: "var(--line)",
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(leadFieldsKwd.includes("Ожидаемая выручка (KWD)"));
		assert.ok(leadFieldsKwd.includes('placeholder="12.345"'));
		assert.equal(leadFieldsKwd.includes("₽"), false);

		const closedLeadModal = renderToStaticMarkup(
			React.createElement(LeadFormModal, {
				isOpen: false,
				onClose: noop,
				editingLeadId: null,
				editForm: {},
				setEditForm: noop,
				onSubmit: noop,
				isDeleting: false,
				onDelete: noop,
				creatingPatientLeadId: null,
				onCreatePatient: noop,
				leads: [],
			}),
		);
		assert.equal(closedLeadModal, "");
	});

	it("7. Documents components eliminate hardcoded 0 ₽ and respect RUB/KWD/JPY/UZS", () => {
		const invKwd = renderToStaticMarkup(
			React.createElement(PaymentInvoiceDocumentForm, {
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(invKwd.includes("KWD\u00a00.000"));
		assert.equal(invKwd.includes("₽"), false);

		const invJpy = renderToStaticMarkup(
			React.createElement(PaymentInvoiceDocumentForm, {
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(invJpy.includes("0"));
		assert.equal(invJpy.includes("₽"), false);

		const cardKwd = renderToStaticMarkup(
			React.createElement(MobileDocumentItemCard, {
				doc: SAMPLE_DOC,
				currencyCode: "KWD",
				locale: "en-KW",
				onOpenPreview: noop,
			}),
		);
		assert.ok(cardKwd.includes("KWD\u00a012.345"));
		assert.equal(cardKwd.includes("₽"), false);

		const cardUzs = renderToStaticMarkup(
			React.createElement(MobileDocumentItemCard, {
				doc: { ...SAMPLE_DOC, totalAmountRub: 15000 },
				currencyCode: "UZS",
				locale: "uz-Latn-UZ",
				onOpenPreview: noop,
			}),
		);
		assert.equal(cardUzs.includes("₽"), false);
		assert.equal(cardUzs.includes(".00"), false);

		const pkgKwd = renderToStaticMarkup(
			React.createElement(DocumentsPackageSelector, {
				activePackage: "tax_certificate",
				onSelectPackage: noop,
				activeConsentSubKind: "therapy",
				onSelectConsentSubKind: noop,
				taxCode01Kopecks: 12345,
				taxCode02Kopecks: 50000,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(pkgKwd.includes("KWD\u00a012.345"));
		assert.ok(pkgKwd.includes("KWD\u00a050.000"));
		assert.ok(pkgKwd.includes("150\u00a0000\u00a0₽"), "RF statutory limit preserved");

		const pkgRub = renderToStaticMarkup(
			React.createElement(DocumentsPackageSelector, {
				activePackage: "tax_certificate",
				onSelectPackage: noop,
				activeConsentSubKind: "therapy",
				onSelectConsentSubKind: noop,
				taxCode01Kopecks: 2500000,
				taxCode02Kopecks: 5000000,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(pkgRub.includes("25\u00a0000\u00a0₽"));
		assert.ok(pkgRub.includes("50\u00a0000\u00a0₽"));
	});
});
