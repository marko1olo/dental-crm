/**
 * batch106CatalogPayrollChatFinanceWcag6G.test.tsx
 *
 * Pure behavioral, PostCSS AST, 11-theme + OLED WCAG 2.1 AA, print-HTML contrast,
 * honesty, and live SSR renderToStaticMarkup suite for Batch 106:
 * - apps/web/src/components/catalog/**
 * - apps/web/src/components/payroll/**
 * - apps/web/src/components/chat/**
 * - apps/web/src/components/finance/**
 *
 * Zero test-source-grep: parses real stylesheets via PostCSS, computes WCAG ratios
 * from 01-tokens.css, invokes print HTML generators & domain engines directly, and
 * renders real React components via renderToStaticMarkup.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { toExactKopecks } from "@dental/shared";
import type { ManagerialPnlReport } from "@dental/shared";
import type { DoctorPayrollResult } from "@dental/shared/payroll";
import type { PartialRefundCalculationResult } from "@dental/shared";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PriceDiffSummaryBar, PriceDiffToolbar } from "../components/catalog/mappingDiff/PriceDiffControls";
import { PriceDiffComparisonRow } from "../components/catalog/mappingDiff/panes/PriceDiffComparisonRow";
import { PriceDiffItemRow } from "../components/catalog/mappingDiff/panes/PriceDiffItemRow";
import { BulkPriceAdjusterSheet } from "../components/catalog/pricelist/BulkPriceAdjusterSheet";
import { PricelistStudioTableView } from "../components/catalog/pricelist/PricelistStudioTableView";
import { PRICELIST_PRINT_CSS } from "../components/catalog/pricelist/servicePricelist/pricelistHtmlPrinterStyles";
import { DoctorPayrollStudioModal } from "../components/payroll/DoctorPayrollStudioModal";
import { PayrollClosedPeriodsTable } from "../components/payroll/PayrollClosedPeriodsTable";
import { PayrollSummaryTable } from "../components/payroll/PayrollSummaryTable";
import { generateDoctorPayslipHtml } from "../components/payroll/exports/doctorPayslipHtmlExporter";
import { renderDoctorPayslipServicesTableHtml } from "../components/payroll/exports/doctorPayslipHtmlServices";
import {
	calculateAssistantStaffPayroll,
	validateStaffPayrollInput,
} from "../components/payroll/staffPayrollEngine";
import { WhatsAppChatHeader } from "../components/chat/WhatsAppChatHeader";
import { WhatsAppEmptyStatePresets } from "../components/chat/WhatsAppEmptyStatePresets";
import { WhatsAppMessageBubble } from "../components/chat/WhatsAppMessageBubble";
import { WhatsAppMessageList } from "../components/chat/WhatsAppMessageList";
import { WhatsAppPatientSummaryStrip } from "../components/chat/WhatsAppPatientSummaryStrip";
import { WhatsAppQuickBar } from "../components/chat/WhatsAppQuickBar";
import { buildQuickTemplates } from "../components/chat/whatsAppChatTemplates";
import { ChannelConversationList } from "../components/chat/operatorDesk/ChannelConversationList";
import { OperatorMessageStream } from "../components/chat/operatorDesk/OperatorMessageStream";
import { PatientChatContextPane } from "../components/chat/operatorDesk/PatientChatContextPane";
import { ServiceReceiptPrintDocument } from "../components/finance/ServiceReceiptPrintDocument";
import { CashFlowCatalogPresets } from "../components/finance/cashFlowModalModules/CashFlowCatalogPresets";
import { CashFlowModalHeader } from "../components/finance/cashFlowModalModules/CashFlowModalHeader";
import { CashReceiptA4Document } from "../components/finance/cashReceiptPrintModules/CashReceiptA4Document";
import { CashReceiptModalHeader } from "../components/finance/cashReceiptPrintModules/CashReceiptModalHeader";
import { DoctorShiftDetailSheet } from "../components/finance/doctorPayoutWallet/DoctorShiftDetailSheet";
import { generateCompletedActAndWarrantyHtml } from "../components/finance/invoiceEngineModules/invoiceHtmlTemplates";
import { OneCExportRequisitesTab } from "../components/finance/one-c/OneCExportRequisitesTab";
import { OneCRequisitesStrip } from "../components/finance/one-c/OneCRequisitesStrip";
import { PnlActionFooter } from "../components/finance/pnl/dashboardModules/PnlActionFooter";
import { PnlIndirectCostsSection } from "../components/finance/pnl/dashboardModules/PnlIndirectCostsSection";
import { PnlMobileCards } from "../components/finance/pnl/dashboardModules/PnlMobileCards";
import { PnlModalContainer } from "../components/finance/pnl/dashboardModules/PnlModalContainer";
import { PnlRevenueSection } from "../components/finance/pnl/dashboardModules/PnlRevenueSection";
import { PnlSummaryCards } from "../components/finance/pnl/dashboardModules/PnlSummaryCards";
import { RefundItemsSelectionTable } from "../components/finance/refunds/refundServiceModalModules/RefundItemsSelectionTable";
import { RefundModalHeader } from "../components/finance/refunds/refundServiceModalModules/RefundModalHeader";
import { RefundPaymentMethodSelector } from "../components/finance/refunds/refundServiceModalModules/RefundPaymentMethodSelector";
import { RefundReceiptVerificationView } from "../components/finance/refunds/refundServiceModalModules/RefundReceiptVerificationView";
import { RefundSummaryCalculationPanel } from "../components/finance/refunds/refundServiceModalModules/RefundSummaryCalculationPanel";
import { FinanceToolbarLeft } from "../components/finance/toolbar/FinanceToolbarLeft";
import type { FiscalReceipt54FzResult } from "../components/finance/fiscalReceiptEngine";
import {
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
	type Rgba,
} from "./helpers/cssTokenContrast";

const WEB_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARSED_TOKENS = parseTokensCss(
	readFileSync(path.join(WEB_SRC, "styles/layers/01-tokens.css"), "utf8"),
);

const ALL_11_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;

const FORBIDDEN_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|0f172a)\b/i;
const FORBIDDEN_CLASS_RE =
	/(?:^|[\s"'`:])(?:[a-z0-9-]+:)*(?:text-\[var\(--(?:primary|teal|brand-primary)(?:\)|,)|bg-\[var\(--(?:primary|teal)\)\]\/(?:5|8|10|12|15|20)|text-teal-(?:100|300|400|500|600|700)|text-cyan-300|text-emerald-400|text-sky-400|text-amber-400|text-violet-400|bg-sky-50|bg-purple-50|bg-emerald-500\/15)/;
const BARE_FG_CSS_RE = /^var\(\s*--(?:primary|primary-strong|primary-hover|teal|teal-dark)(?:\s*,|\s*\))/;

function collectCssFiles(dir: string): string[] {
	const results: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...collectCssFiles(full));
		} else if (entry.isFile() && entry.name.endsWith(".css")) {
			results.push(full);
		}
	}
	return results.sort();
}

function alphaOver(top: Rgba, bottom: Rgba): Rgba {
	return [
		top[3] * top[0] + (1 - top[3]) * bottom[0],
		top[3] * top[1] + (1 - top[3]) * bottom[1],
		top[3] * top[2] + (1 - top[3]) * bottom[2],
		1,
	];
}

function resolvePairContrast(
	fgToken: string,
	bgToken: string,
	theme: string,
	backdropToken = "--paper",
): number {
	const fgEntry = resolveToken(PARSED_TOKENS, fgToken, theme);
	const bgEntry = resolveToken(PARSED_TOKENS, bgToken, theme);
	const backdropEntry = resolveToken(PARSED_TOKENS, backdropToken, theme);
	assert.ok(fgEntry, `${theme}: missing fg token ${fgToken}`);
	assert.ok(bgEntry, `${theme}: missing bg token ${bgToken}`);
	assert.ok(backdropEntry, `${theme}: missing backdrop token ${backdropToken}`);
	const backdrop = parseColor(backdropEntry.value);
	const rawBg = parseColor(bgEntry.value);
	const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
	const rawFg = parseColor(fgEntry.value);
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function inspectCssAst(cssFiles: readonly string[]): Map<string, { color?: string; bg?: string }> {
	const pairs = new Map<string, { color?: string; bg?: string }>();
	for (const file of cssFiles) {
		const root: Root = postcss.parse(readFileSync(file, "utf8"), { from: file });
		root.walkRules((rule) => {
			const sel = rule.selector.trim();
			const entry = pairs.get(sel) ?? {};
			rule.walkDecls((decl) => {
				const prop = decl.prop.toLowerCase();
				const val = decl.value.trim();
				const loc = `${path.relative(WEB_SRC, file)}:${decl.source?.start?.line ?? "?"}`;
				if (FORBIDDEN_HEX_RE.test(val)) {
					assert.fail(`${loc} ${sel} contains forbidden hex in "${prop}: ${val}"`);
				}
				if (prop === "color" && BARE_FG_CSS_RE.test(val)) {
					assert.fail(`${loc} ${sel} uses low-contrast foreground token "${prop}: ${val}"`);
				}
				const tokenMatch = /^var\(\s*(--[\w-]+)\s*\)$/.exec(val);
				if (prop === "color" && tokenMatch?.[1]) {
					entry.color = tokenMatch[1];
				}
				if ((prop === "background" || prop === "background-color") && tokenMatch?.[1]) {
					entry.bg = tokenMatch[1];
				}
			});
			if (entry.color || entry.bg) {
				pairs.set(sel, entry);
			}
		});
	}
	return pairs;
}

const SAMPLE_RECEIPT: FiscalReceipt54FzResult = {
	receiptNumber: "Ч-106",
	receiptDateRu: "30.12.2026 10:00",
	shiftNumber: 7,
	cashierFullName: "Кассир А.Б.",
	clinicLegalName: "ООО Клиника",
	clinicInn: "7701234567",
	clinicAddress: "ул. Тестовая, 1",
	taxationSystemName: "УСН",
	patientName: "Тестов Иван",
	customerContact: "+79991234567",
	operationType: "income",
	isCorrection: true,
	correctionTypeName: "Самостоятельно",
	correctionDocNumber: "АКТ-1",
	correctionDocDate: "30.12.2026",
	correctionReason: "Уточнение позиции",
	isWarrantyZeroAct: false,
	hasMixedItems: true,
	totalRub: 10000,
	totalKopecks: toExactKopecks(1_000_000),
	medicalTotalKopecks: toExactKopecks(800_000),
	retailTotalKopecks: toExactKopecks(200_000),
	vatNoneKopecks: toExactKopecks(800_000),
	vat20Kopecks: toExactKopecks(33_333),
	vat20Rub: 333.33,
	taxDeductionCategory: "2",
	fnSerial: "9999078900001234",
	fiscalDocumentNumber: "1024",
	fiscalSign: "987654321",
	ofdUrl: "https://check.example.test/1024",
	items: [
		{
			id: "ri-1",
			code804n: "A16.07.002",
			name: "Лечение кариеса",
			quantity: 1,
			unitPriceRub: 8000,
			unitPriceKopecks: toExactKopecks(800_000),
			discountRub: 0,
			discountKopecks: toExactKopecks(0),
			amountRub: 8000,
			amountKopecks: toExactKopecks(800_000),
			vatRate: "none",
			taxRateKopecks: toExactKopecks(0),
			taxDeductionCategory: "1",
			isRetail: false,
			isMarkedItem: false,
		},
		{
			id: "ri-2",
			code804n: "R-01",
			name: "Зубная щётка",
			quantity: 1,
			unitPriceRub: 2000,
			unitPriceKopecks: toExactKopecks(200_000),
			discountRub: 0,
			discountKopecks: toExactKopecks(0),
			amountRub: 2000,
			amountKopecks: toExactKopecks(200_000),
			vatRate: "vat_20",
			taxRateKopecks: toExactKopecks(33_333),
			taxDeductionCategory: "1",
			isRetail: true,
			isMarkedItem: true,
		},
	],
	payments: {
		cashRub: 2000,
		cashKopecks: toExactKopecks(200_000),
		receivedCashRub: 2500,
		receivedCashKopecks: toExactKopecks(250_000),
		changeRub: 500,
		changeKopecks: toExactKopecks(50_000),
		cardRub: 2000,
		cardKopecks: toExactKopecks(200_000),
		sbpRub: 2000,
		sbpKopecks: toExactKopecks(200_000),
		insuranceRub: 2000,
		insuranceKopecks: toExactKopecks(200_000),
		patientCoPayRub: 2000,
		patientCoPayKopecks: toExactKopecks(200_000),
		depositRub: 1000,
		depositKopecks: toExactKopecks(100_000),
		familyWalletRub: 500,
		familyWalletKopecks: toExactKopecks(50_000),
		certificateRub: 500,
		certificateKopecks: toExactKopecks(50_000),
	},
	guaranteeLetterNumber: "ГП-106",
	originalReceiptNumber: "Ч-105",
	refundReason: "Отказ пациента",
} as FiscalReceipt54FzResult;

const SAMPLE_PNL: ManagerialPnlReport = {
	clinicName: "ООО Клиника",
	period: { from: "2026-12-01", to: "2026-12-30" },
	grossRevenueRub: 1_000_000,
	totalCogsRub: 250_000,
	directLabCostRub: 120_000,
	grossProfitRub: 750_000,
	grossMarginPct: 75,
	totalOpexRub: 300_000,
	ebitdaRub: 450_000,
	ebitdaMarginPct: 45,
	taxesRub: 50_000,
	netProfitRub: 400_000,
	netMarginPct: 40,
	totalExpensesRub: 600_000,
	isProfitable: true,
	departmentRevenue: [
		{
			department: "therapy",
			titleRu: "Терапия",
			revenueRub: 1_000_000,
			sharePct: 100,
			directCostsRub: 250_000,
			marginRub: 750_000,
			marginPct: 75,
			servicesCount: 50,
			averageBillRub: 20_000,
		},
	],
	cashBoxRevenue: [
		{ boxId: "main", boxName: "Главная касса", boxType: "main", revenueRub: 1_000_000, sharePct: 100, paymentsCount: 50 },
	],
	statutoryExpenses: [
		{ reasonId: "rent", titleRu: "Аренда", costNature: "opex", amountRub: 300_000, shareOfExpensesPct: 50 },
	],
	breakEven: {
		breakEvenRevenueRub: 400_000,
		breakEvenVisitsCount: 20,
		fixedCostsRub: 300_000,
		variableCostsRub: 250_000,
		contributionMarginRatio: 0.75,
		contributionMarginRub: 750_000,
		marginOfSafetyRub: 600_000,
		marginOfSafetyPct: 60,
		isBreakEvenReached: true,
	},
	chairEconomics: {
		activeChairsCount: 2,
		totalOperatingHours: 320,
		totalOccupiedHours: 240,
		chairOccupancyRatePct: 75,
		costPerAvailableChairHourRub: 1875,
		costPerOccupiedChairHourRub: 2500,
		revenuePerChairRub: 500_000,
		profitPerChairRub: 200_000,
		chairs: [],
	},
} as ManagerialPnlReport;

const SAMPLE_REFUND_CALC: PartialRefundCalculationResult = {
	refundOperationNumber: "VOZ-2026-0106",
	cashierFullName: "Кассир А.Б.",
	dateIso: "2026-12-30T10:00:00Z",
	patientName: "Тестов Иван",
	reasonLabelRu: "Отказ пациента",
	totalRefundKop: 500_000,
	totalRefundRub: 5000,
	totalDoctorClawbackKop: 150_000,
	totalDoctorClawbackRub: 1500,
	totalRemainingInvoiceKop: 500_000,
	totalRemainingInvoiceRub: 5000,
	remainingActiveItemsCount: 1,
	refundedItems: [],
	activeItems: [],
	taxDeductionDeltaKop: 0,
	refundReceiptTextLines: [],
	vatSummary: { vatRateLabelRu: "Без НДС", vatAmountRub: 0, vatAmountKop: 0 },
	fiscal54FzPayload: {
		tag1031_cashRub: 0,
		tag1081_electronicRub: 5000,
		tag1215_advanceOffsetRub: 0,
	},
} as PartialRefundCalculationResult;

describe("Batch 106: Catalog, Payroll, Chat & Finance WCAG 2.1 AA (11 themes + OLED), Print Contrast & Honesty (6G)", () => {
	it("1. PostCSS AST verifies zero forbidden hex/bare foreground tokens and >=4.5:1 AA across all 11 themes + OLED", () => {
		const cssFiles = [
			...collectCssFiles(path.join(WEB_SRC, "components/catalog")),
			...collectCssFiles(path.join(WEB_SRC, "components/payroll")),
			...collectCssFiles(path.join(WEB_SRC, "components/finance")),
		];
		assert.ok(cssFiles.length >= 15, `Expected >=15 CSS files, got ${cssFiles.length}`);

		const rulePairs = inspectCssAst(cssFiles);

		const pairChecks: ReadonlyArray<readonly [string, string, string]> = [
			[".cashier-tab-btn-active", "--primary-text", "--teal-surface"],
			[".cashier-primary-cta", "--primary-fg", "--primary"],
			[".cash-shift-actions-btn-primary", "--primary-text", "--paper"],
			[".payroll-studio-tab-btn.active", "--primary-fg", "--primary"],
			[".payroll-studio-hero-accrued", "--primary-text", "--teal-surface"],
			[".payroll-studio-primary-cta", "--primary-fg", "--primary"],
			[".dente-btn-primary", "--primary-fg", "--primary"],
			[".dente-filter-chip.active", "--primary-text", "--teal-soft"],
			[".pnl-date-btn.active", "--primary-fg", "--primary"],
			[".pnl-title-icon", "--primary-text", "--paper-strong"],
			[".pnl-kpi-val.revenue", "--primary-text", "--paper-strong"],
			[".pnl-kpi-val.ebitda", "--info-fg", "--paper-strong"],
			[".pricelist-studio-modal .pricelist-category-active", "--primary-text", "--primary-soft"],
			[".pricelist-tag-match-chip", "--primary-text", "--teal-surface"],
			[".pricelist-diff-statutory-code", "--primary-text", "--teal-surface"],
			[".pricelist-diff-confidence-badge.exact", "--primary-text", "--teal-surface"],
			[".pricelist-diff-action-tag.link", "--primary-text", "--teal-surface"],
		];

		// Composite rule: .cash-shift-btn sets color: var(--primary-fg); modifiers set background: var(--primary)
		const shiftBtnBase = rulePairs.get(".cash-shift-btn");
		assert.equal(shiftBtnBase?.color, "--primary-fg", ".cash-shift-btn must set color: var(--primary-fg)");
		for (const modSel of [".cash-shift-btn-open", ".cash-shift-btn-closed"] as const) {
			const modRule = rulePairs.get(modSel);
			assert.equal(modRule?.bg, "--primary", `${modSel} must set background: var(--primary)`);
			for (const theme of ALL_11_THEMES) {
				const ratio = resolvePairContrast("--primary-fg", "--primary", theme);
				assert.ok(ratio >= 4.5, `${theme} ${modSel} = ${ratio.toFixed(2)}:1 < 4.5:1`);
			}
		}

		for (const [sel, expectedFg, expectedBg] of pairChecks) {
			const ast = rulePairs.get(sel);
			assert.ok(ast, `Missing selector ${sel} in parsed CSS AST`);
			assert.equal(ast.color, expectedFg, `${sel} color token mismatch`);
			if (ast.bg) {
				assert.equal(ast.bg, expectedBg, `${sel} bg token mismatch`);
			}
			for (const theme of ALL_11_THEMES) {
				const ratio = resolvePairContrast(expectedFg, expectedBg, theme);
				assert.ok(
					ratio >= 4.5,
					`${theme} ${sel} (${expectedFg} on ${expectedBg}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
				);
			}
		}

		// Negative proof: pre-Batch106 regressions fail WCAG 2.1 AA mathematically
		assert.ok(contrastRatio(parseColor("#0d9488"), parseColor("#ffffff")) < 4.5, "Old #0d9488 on white must fail AA");
		assert.ok(contrastRatio(parseColor("#0d9488"), parseColor("#ccfbf1")) < 4.5, "Old #0d9488 on #ccfbf1 must fail AA");
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#111918")) < 4.5, "Bare --primary on dark --paper must fail AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#38bdf8")) < 4.5, "Old #fff on ocean --teal must fail AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#34d399")) < 4.5, "Old #fff on emerald --teal must fail AA");
		assert.ok(contrastRatio(parseColor("#ffffff"), parseColor("#00f0ff")) < 4.5, "Old #fff on cyber_xray --teal must fail AA");
	});

	it("2. Print CSS & HTML generators pass AA on white paper with zero banned hexes and clean ё spelling", () => {
		const printRoot = postcss.parse(PRICELIST_PRINT_CSS);
		printRoot.walkDecls((decl) => {
			assert.equal(FORBIDDEN_HEX_RE.test(decl.value), false, `PRICELIST_PRINT_CSS forbidden hex: ${decl.value}`);
		});
		assert.ok(contrastRatio(parseColor("#0f766e"), parseColor("#ffffff")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#111827"), parseColor("#ffffff")) >= 4.5);
		assert.ok(contrastRatio(parseColor("#374151"), parseColor("#ffffff")) >= 4.5);

		const payslipResult: DoctorPayrollResult = {
			doctorId: "doc-1",
			doctorName: "Врач Тестов",
			specialtyId: "therapy",
			specialtyTitleRu: "Терапевт",
			periodLabelRu: "Декабрь 2026",
			payoutModel: "percentage",
			taxRegime: "employee",
			baseCommissionPercent: 30,
			totalGrossRevenueKop: 10_000_000,
			totalLabDeductionsKop: 0,
			totalMaterialDeductionsKop: 0,
			totalNetBaseKop: 10_000_000,
			earnedBaseCommissionKop: 3_000_000,
			earnedRetailCommissionKop: 0,
			kpiTierBadgeRu: "Базовый",
			kpiBonusEarnedKop: 0,
			manualAdjustmentKop: 0,
			grossPayoutBeforeTaxKop: 3_000_000,
			ndfl13TaxKop: 390_000,
			ndflTaxKop: 390_000,
			netPayoutToDoctorKop: 2_610_000,
			advancePayoutKop: 500_000,
			mainPayoutKop: 2_110_000,
			isProgressiveTaxApplied: false,
		} as DoctorPayrollResult;

		const payslipHtml = generateDoctorPayslipHtml(payslipResult, "Клиника Тест", [
			{
				id: "s1",
				dateIso: "2026-12-10",
				patientName: "Пациент А.",
				serviceNameRu: "Пломба",
				grossRevenueKop: 1_000_000,
				isPaid: true,
			},
		] as Parameters<typeof generateDoctorPayslipHtml>[2]);
		const servicesHtml = renderDoctorPayslipServicesTableHtml(payslipResult, [
			{
				id: "s1",
				dateIso: "2026-12-10",
				patientName: "Пациент А.",
				serviceNameRu: "Пломба",
				grossRevenueKop: 1_000_000,
				isPaid: true,
			},
		] as Parameters<typeof renderDoctorPayslipServicesTableHtml>[1]);

		const actHtml = generateCompletedActAndWarrantyHtml({
			actNumber: "АКТ-106",
			contractNumber: "ДОГ-106",
			actDateIso: "2026-12-30",
			clinic: { name: "Клиника", legalName: "ООО Клиника", inn: "7701234567", address: "ул. Тест, 1" },
			patient: { id: "p-1", fullName: "Пациент А." },
			doctor: { fullName: "Врач Тестов" },
			items: [{ name: "Коронка", priceRub: 10000, quantity: 1, isWarranty: true }],
		} as Parameters<typeof generateCompletedActAndWarrantyHtml>[0]);

		for (const [label, html] of [
			["payslip", payslipHtml],
			["payslipServices", servicesHtml],
			["actWarranty", actHtml],
		] as const) {
			assert.equal(FORBIDDEN_HEX_RE.test(html), false, `${label} contains forbidden hex`);
			assert.ok(html.includes("#0f766e"), `${label} should use AA-safe #0f766e on white paper`);
		}
		assert.ok(actHtml.includes("приёме"));
		assert.ok(actHtml.includes("объёме"));
		assert.ok(actHtml.includes("объёму"));
	});

	it("3. Domain engines enforce clean Russian copy (zero ЦСО, proper ё)", () => {
		const assistant = calculateAssistantStaffPayroll({
			employeeId: "asst-1",
			employeeTabNumber: "001",
			employeeFullName: "Ассистент Тест",
			category: "first",
			periodStartIso: "2026-12-01",
			periodEndIso: "2026-12-30",
			shifts: [{ dateIso: "2026-12-01", shiftType: "standard_6h", hoursWorked: 6, isSterilizationShift: true }],
		});
		assert.equal(assistant.departmentRu.includes("ЦСО"), false);
		assert.ok(assistant.departmentRu.includes("Стерилизационная"));

		const validation = validateStaffPayrollInput({ periodStartIso: "", periodEndIso: "" });
		assert.equal(validation.isValid, false);
		assert.ok(validation.errors.every((e) => e.includes("расчётного")));
	});

	it("4. Live SSR across catalog, payroll, chat & finance renders zero low-contrast accent classes or fake online claims", () => {
		const noop = () => undefined;
		const quickTemplates = buildQuickTemplates({
			clinicName: "Клиника",
			clinicAddress: "ул. Тест, 1",
			effectiveName: "Иван",
			upcomingAppointment: null,
			financialSummary: { formattedDebt: "0 ₽" },
		});

		const catalogHtml = renderToStaticMarkup(
			<>
				<PriceDiffToolbar
					stats={{ total: 2, approvedCount: 1, exactCount: 1, newCount: 1, updateCount: 1, attentionCount: 0, avgConfidence: 90 }}
					filterTab="all"
					onFilterTabChange={noop}
					searchTerm=""
					onSearchTermChange={noop}
					searchInputId="s-1"
					onBatchMarkup={noop}
					onBatchRounding={noop}
					onBatchSetZero={noop}
					onAcceptAll={noop}
					onDeselectAll={noop}
				/>
				<PriceDiffSummaryBar approvedCount={1} totalCount={2} isLoading={true} onApply={noop} onCancel={noop} />
				<PriceDiffComparisonRow
					item={{
						id: "m1",
						rawLine: "Кариес",
						cleanedTitle: "Лечение кариеса",
						priceRub: 5000,
						oldPriceRub: 4500,
						code804n: "A16.07.002",
						statutoryTitle804n: "Восстановление зуба пломбой",
						confidence: 0.95,
						confidenceKind: "exact_code",
						suggestedAction: "update_existing",
						isApproved: true,
					}}
					formatPrice={(r) => `${r} ₽`}
					isSelected={true}
					onToggleSelect={noop}
					onModifyDelta={noop}
					onSetZero={noop}
				/>
				<PriceDiffItemRow
					item={{
						id: "m2",
						rawLine: "Осмотр",
						cleanedTitle: "Осмотр",
						priceRub: 1000,
						code804n: "B01.065.001",
						statutoryTitle804n: "Приём врача",
						confidence: 0.9,
						confidenceKind: "exact_code",
						suggestedAction: "create_new",
						isApproved: true,
					}}
					isLinking={false}
					isHovered={false}
					editingPriceId={null}
					editingPriceBuffer=""
					existingCatalog={[]}
					onHover={noop}
					onToggleApprove={noop}
					onSetCreateNew={noop}
					onStartLinking={noop}
					onCancelLinking={noop}
					onLinkExisting={noop}
					onStartEditPrice={noop}
					onPriceBufferChange={noop}
					onCommitPrice={noop}
					onCancelEditPrice={noop}
					onModifyDelta={noop}
					onSetZeroPrice={noop}
					formatPrice={(r) => `${r} ₽`}
				/>
				<BulkPriceAdjusterSheet
					open={true}
					onClose={noop}
					allItems={[{ id: "i1", code: "C1", title: "Чистка", category: "hygiene", priceKopecks: 500_000 }]}
					visibleCategoryItems={[]}
					selectedIds={[]}
					onApplied={noop}
				/>
				<PricelistStudioTableView
					items={[{
						id: "i1",
						code: "C1",
						serviceCode: "C1",
						code804n: "C1",
						statutoryCode: "C1",
						title: "Комплекс гигиены",
						commercialTitle: "Комплекс гигиены",
						category: "hygiene",
						priceKopecks: 500_000,
						basePriceRub: 5000,
						priceRub: 5000,
						costKopecks: 100_000,
						durationMin: 45,
						isActive: true,
						isArchived: false,
						tags: [],
						isBundle: true,
					}]}
					searchQuery=""
					editingPriceId={null}
					inlinePriceInput=""
					onStartEditPrice={noop}
					onInlinePriceInputChange={noop}
					onInlinePriceSave={noop}
					onCancelEditPrice={noop}
					onOpenEdit={noop}
					onToggleActive={noop}
				/>
			</>,
		);

		const payrollHtml = renderToStaticMarkup(
			<>
				<DoctorPayrollStudioModal
					isOpen={true}
					onClose={noop}
					doctorsList={[{ id: "d1", name: "Тестов А.", specialty: "Терапевт", commissionPercent: 30, commissionRateConfigured: true }]}
					orders={[]}
				/>
				<PayrollClosedPeriodsTable
					periods={[{
						id: "cp1",
						periodLabelRu: "2026-11",
						dateClosedIso: "2026-12-01",
						doctorId: "d1",
						doctorName: "Тестов А.",
						rkoReceiptNumber: "РКО-106",
						grossKopecks: 1_000_000,
						labCostKopecks: 0,
						netBaseKopecks: 1_000_000,
						payoutKopecks: 300_000,
					}]}
					onPrintPayslip={noop}
					onReopenPeriod={noop}
				/>
				<PayrollSummaryTable
					hasOrders={true}
					rows={[{
						doctor: {
							id: "d1",
							name: "Тестов А.",
							initials: "ТА",
							specialtyId: "therapy",
							specialtyTitleRu: "Терапевт",
							commissionPercent: 30,
							commissionRateConfigured: true,
							payoutModel: "percentage",
							motivationScheme: "net_percentage",
							defaultShiftRateKop: 0,
							minGuaranteeMonthlyKop: 0,
							taxRegime: "employee",
						},
						summary: {
							doctorId: "d1",
							doctorName: "Тестов А.",
							schemeType: "net_percentage",
							totalGrossKopecks: 1_000_000,
							totalLabCostKopecks: 100_000,
							totalMaterialCostKopecks: 50_000,
							totalNetBaseKopecks: 850_000,
							doctorAccruedKopecks: 255_000,
							chairRentalKopecks: 0,
							advanceKopecks: 0,
							ndfl13TaxKopecks: 33_150,
							payoutKopecks: 221_850,
							payoutStatus: "accrued",
							servicesCount: 2,
							minimumGuaranteeApplied: false,
						},
					}]}
					onSelectDoctorDetails={noop}
				/>
			</>,
		);

		const chatHtml = renderToStaticMarkup(
			<>
				<WhatsAppChatHeader
					effectiveName="Тестов Иван"
					formattedPhone="+7 999 123-45-67"
					effectivePhone="+79991234567"
					initials="ТИ"
					avatarColors={{ bg: "#eee", text: "#111", border: "#ccc" }}
					isPatient={true}
					selectedChannel="whatsapp"
					isLoading={false}
					isSearchOpen={false}
					searchQuery=""
					onToggleSearch={noop}
					onSearchChange={noop}
					onClearSearch={noop}
					onRefresh={noop}
					onCallPatient={noop}
					onLaunchWhatsAppNative={noop}
					upcomingAppointment={{ formattedDate: "30 дек", formattedTime: "10:00", doctorName: "Врач" }}
					financialSummary={{ hasDebt: true, formattedDebt: "5 000 ₽", hasInsurance: true }}
				/>
				<WhatsAppEmptyStatePresets effectiveName="Иван" quickTemplates={quickTemplates} onApplyTemplate={noop} />
				<WhatsAppMessageBubble msg={{ id: "m1", sender: "patient", senderName: "Иван", text: "Привет", timestamp: "2026-12-30T10:00:00Z" }} />
				<WhatsAppMessageBubble msg={{ id: "m2", sender: "clinic", text: "Ответ", timestamp: "2026-12-30T10:01:00Z", status: "read" }} />
				<WhatsAppMessageList
					messages={[]}
					isLoading={true}
					searchQuery=""
					effectiveName="Иван"
					quickTemplates={quickTemplates}
					onApplyTemplate={noop}
					onClearSearch={noop}
					messagesEndRef={{ current: null }}
				/>
				<WhatsAppPatientSummaryStrip
					upcomingAppointment={{ formattedDate: "30 дек", formattedTime: "10:00" }}
					financialSummary={{ hasDebt: true, formattedDebt: "5 000 ₽", hasInsurance: true }}
				/>
				<WhatsAppQuickBar
					selectedChannel="whatsapp"
					onSelectChannel={noop}
					quickTemplates={quickTemplates}
					selectedChipTemplate={null}
					isSending={false}
					onApplyTemplate={noop}
					onDirectSendTemplate={noop}
				/>
				<ChannelConversationList
					conversations={[]}
					filteredConversations={[]}
					selectedKey={null}
					isLoadingList={false}
					channelFilter="all"
					statusFilter="all"
					searchQuery=""
					isMobileThreadOpen={false}
					onSelectConversation={noop}
					onRefresh={noop}
					onSetChannelFilter={noop}
					onSetStatusFilter={noop}
					onSetSearchQuery={noop}
				/>
				<OperatorMessageStream
					activeConv={{
						key: "k1",
						channel: "whatsapp",
						senderId: "79991234567",
						senderName: "Иван",
						patientId: "p1",
						patientName: "Тестов Иван",
						phone: "+79991234567",
						lastMessage: "Здравствуйте",
						lastMessageAt: "2026-12-30T10:00:00Z",
						lastMessageDirection: "inbound",
						isIntercepted: false,
						unreadCount: 0,
					}}
					messages={[
						{
							id: "om1",
							direction: "outbound",
							sender: "bot",
							senderName: "Бот",
							text: "Автоответ",
							createdAt: "2026-12-30T10:00:00Z",
							actionExecuted: "book",
						},
					]}
					isLoadingMessages={false}
					operatorName="Оператор"
					messagesEndRef={{ current: null }}
					onCloseMobileThread={noop}
					onOpenQuickBooking={noop}
					onOpenLinkPatient={noop}
					onTakeover={noop}
					onRelease={noop}
				/>
				<PatientChatContextPane
					activeConv={null}
					onOpenQuickBooking={noop}
					onOpenLinkPatient={noop}
					onInsertTextToComposer={noop}
				/>
			</>,
		);

		const financeParts: ReadonlyArray<readonly [string, React.ReactElement]> = [
			["ServiceReceiptPrintDocument", <ServiceReceiptPrintDocument key="1" receipt={SAMPLE_RECEIPT} />],
			["ServiceReceiptPrintDocument(warranty)", <ServiceReceiptPrintDocument key="2" receipt={{ ...SAMPLE_RECEIPT, isWarrantyZeroAct: true }} />],
			["CashFlowCatalogPresets(in)", <CashFlowCatalogPresets key="3" cashFlowMode="cash_in" selectedTypeAlias="" onSelectReceiptPreset={noop} onSelectExpensePreset={noop} />],
			["CashFlowCatalogPresets(out)", <CashFlowCatalogPresets key="4" cashFlowMode="cash_out" selectedTypeAlias="" onSelectReceiptPreset={noop} onSelectExpensePreset={noop} />],
			["CashFlowModalHeader", <CashFlowModalHeader key="5" cashFlowMode="transfer" onClose={noop} />],
			["CashReceiptA4Document", <CashReceiptA4Document key="6" effectiveReceipt={SAMPLE_RECEIPT} attendingDoctorName="Врач А." />],
			["CashReceiptModalHeader", <CashReceiptModalHeader key="7" effectiveReceipt={SAMPLE_RECEIPT} format="a4" onSetFormat={noop} onClose={noop} />],
			[
				"DoctorShiftDetailSheet",
				<DoctorShiftDetailSheet
					key="8"
					activeShift={{
						dateIso: "2026-12-30",
						formattedDate: "30 дек",
						patientCount: 1,
						shiftRevenueRub: 5000,
						shiftEarnedRub: 1500,
						visits: [{
							visitId: "v1",
							patientName: "Тестов И.",
							medicalCardNumber: "106",
							revenueRub: 5000,
							earnedRub: 1500,
							services: [{ id: "sv1", title: "Пломба", priceRub: 5000, quantity: 1 }],
						}],
					}}
					currentDoctor={{ id: "d1", name: "Врач", commissionPct: 30 } as Parameters<typeof DoctorShiftDetailSheet>[0]["currentDoctor"]}
					onClose={noop}
				/>,
			],
			[
				"OneCExportRequisitesTab",
				<OneCExportRequisitesTab
					key="9"
					clinicName="Клиника"
					clinicInn="7701234567"
					clinicKpp=""
					patientName="Иван"
					patientPhone="+79991234567"
					patientInn=""
					selectedContract="ДОГ-1"
					setSelectedContract={noop}
					selectedContractDate="2026-12-30"
					setSelectedContractDate={noop}
				/>,
			],
			[
				"OneCRequisitesStrip",
				<OneCRequisitesStrip
					key="10"
					isEditingRequisites={false}
					setIsEditingRequisites={noop}
					docType="act"
					setDocType={noop}
					actNumber="АКТ-1"
					setActNumber={noop}
					docDate="2026-12-30"
					setDocDate={noop}
					customDoctorName="Врач"
					setCustomDoctorName={noop}
					todayIso="2026-12-30"
				/>,
			],
			["PnlActionFooter", <PnlActionFooter key="11" report={SAMPLE_PNL} onOpenQuickExpense={noop} />],
			["PnlIndirectCostsSection", <PnlIndirectCostsSection key="12" report={SAMPLE_PNL} />],
			["PnlMobileCards", <PnlMobileCards key="13" report={SAMPLE_PNL} />],
			["PnlModalContainer", <PnlModalContainer key="14" isOpen={true} onClose={noop} header={<div>H</div>} loading={true} hasReport={false} />],
			["PnlRevenueSection", <PnlRevenueSection key="15" report={SAMPLE_PNL} />],
			["PnlSummaryCards", <PnlSummaryCards key="16" report={SAMPLE_PNL} />],
			["RefundItemsSelectionTable", <RefundItemsSelectionTable key="17" rawServices={[]} selectedItemIds={new Set()} toggleSelectItem={noop} doctorCommissionPct={30} doctorName="Врач" />],
			["RefundModalHeader", <RefundModalHeader key="18" invoiceNumber="СЧ-106" patientName="Тестов И." onClose={noop} />],
			["RefundPaymentMethodSelector", <RefundPaymentMethodSelector key="19" reasonCategory="patient_refusal" setReasonCategory={noop} paymentMethod="card" setPaymentMethod={noop} />],
			["RefundReceiptVerificationView", <RefundReceiptVerificationView key="20" completedResult={SAMPLE_REFUND_CALC} clinicInfo={{ name: "Клиника", inn: "7701234567", address: "ул. Тест, 1" }} receiptQrPayload="t=20261230" fiscalInfo={null} />],
			["RefundSummaryCalculationPanel", <RefundSummaryCalculationPanel key="21" calculation={SAMPLE_REFUND_CALC} doctorCommissionPct={30} doctorName="Врач" />],
			["FinanceToolbarLeft", <FinanceToolbarLeft key="22" documentPatient={null} isCashShiftOpen={false} onToggleCashShift={noop} isShiftOpen={false} />],
		];

		const financeHtml = financeParts
			.map(([name, el]) => {
				try {
					const rendered = renderToStaticMarkup(el);
					return rendered;
				} catch (err) {
					assert.fail(`SSR failed for finance component "${name}": ${err instanceof Error ? err.message : String(err)}`);
				}
			})
			.join("\n");

		const combined = `${catalogHtml}\n${payrollHtml}\n${chatHtml}\n${financeHtml}`;
		const classMatch = FORBIDDEN_CLASS_RE.exec(combined);
		assert.equal(classMatch, null, `Forbidden low-contrast class found in SSR: ${classMatch?.[0]}`);
		const hexMatch = FORBIDDEN_HEX_RE.exec(combined);
		assert.equal(hexMatch, null, `Forbidden hex found in SSR: ${hexMatch?.[0]}`);

		// Honesty & editorial copy assertions
		assert.equal(catalogHtml.includes("Загрузка..."), false, "Loading button must not use ellipsis");
		assert.ok(catalogHtml.includes("Загружаем"));
		assert.equal(chatHtml.includes("WhatsApp Онлайн"), false, "Fake online status must be removed");
		assert.equal(chatHtml.includes("Telegram Бот"), false);
		assert.equal(chatHtml.includes("MAX (VK Max)"), false);
		assert.equal(financeHtml.includes("В данном счёте"), false, "Chancery phrase must be removed");
		assert.equal(financeHtml.includes("Возврат проведен"), false, "Missing ё must be fixed");
		assert.ok(financeHtml.includes("Возврат проведён в кассе"));
		assert.ok(financeHtml.includes("dente-money"), ".dente-money class must stay preserved");
		assert.ok(catalogHtml.includes("bg-[var(--primary)]"), "Primary CTA fill must stay preserved");
	});
});
