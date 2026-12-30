/**
 * batch95BillingWarehouseWcagAndCashbox6G.test.tsx
 *
 * Pure behavioral, PostCSS AST, 11-theme WCAG 2.1 AA, live SSR, and route-dedup verification
 * for Batch 95 (billing/, inventory/, Inventory*.tsx, cashbox/, MissingPriceAlertHub, SplitCatalogPanel).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { rublesToKopecks, toExactKopecks } from "@dental/shared";
import { isPlainRecord } from "../lib/apiResponseHandler";
import postcss, { type Root } from "postcss";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvoicesToolbar } from "../components/billing/invoices/InvoicesToolbar";
import { InvoiceCardItem } from "../components/billing/InvoiceCardItem";
import { InstallmentsHeader } from "../components/billing/installments/InstallmentsHeader";
import { InstallmentsKpiCards } from "../components/billing/installments/InstallmentsKpiCards";
import { InstallmentsActionBar } from "../components/billing/installments/InstallmentsActionBar";
import { InstallmentsScheduleTable } from "../components/billing/installments/InstallmentsScheduleTable";
import { SbpQrHeader } from "../components/billing/sbp/SbpQrHeader";
import { INVOICE_STATUS_CLASSES } from "../components/billing/InvoicesView";
import { generateEncashmentStatementHtml } from "../components/billing/shiftPrintModules/encashmentStatementTemplate";
import type { BillingInvoice } from "../components/billing/invoiceTypes";
import type { InstallmentPlan } from "../components/billing/installmentsEngine";
import { CashRegisterStudioModal } from "../components/cashbox/CashRegisterStudioModal";
import { CashRegisterCheckoutSection } from "../components/cashbox/studioModules/CashRegisterCheckoutSection";
import { CashRegisterShiftSection } from "../components/cashbox/studioModules/CashRegisterShiftSection";
import { CashRegisterTapeSection } from "../components/cashbox/studioModules/CashRegisterTapeSection";
import { CheckoutPaymentMethods } from "../components/cashbox/studioModules/checkout/CheckoutPaymentMethods";
import { CheckoutSplitPaymentPanel } from "../components/cashbox/studioModules/checkout/CheckoutSplitPaymentPanel";
import { CashRegisterPatientAdvancePanel } from "../components/cashbox/studioModules/checkout/CashRegisterPatientAdvancePanel";
import {
	saveCanonicalPricelist,
} from "../components/catalog/pricelist/pricelistCatalogStorage";
import { ConsumablesBatchWriteoffModal } from "../components/inventory/ConsumablesBatchWriteoffModal";
import { ClinicalWriteoffQuickStrip } from "../components/inventory/writeoff/ClinicalWriteoffQuickStrip";
import { BatchWriteoffShiftStats } from "../components/inventory/writeoff/BatchWriteoffShiftStats";
import { WarehousePackageWriteOffBar } from "../components/inventory/WarehousePackageWriteOffBar";
import { WarehouseInventoryKpis } from "../components/inventory/auditTab/WarehouseInventoryKpis";
import { MaterialBomHeaderStats } from "../components/inventory/bomModules/MaterialBomHeaderStats";
import { MaterialBomServiceCard } from "../components/inventory/bomModules/MaterialBomServiceCard";
import { InventoryToolbarIdentity } from "../components/inventory/toolbarModules/InventoryToolbarIdentity";
import { InventoryToolbarKpis } from "../components/inventory/toolbarModules/InventoryToolbarKpis";
import { WaybillDetailsEmpty } from "../components/inventory/waybillsTab/WaybillDetailsEmpty";
import { WaybillsListTable } from "../components/inventory/waybillsTab/WaybillsListTable";
import { getCategoryBadge } from "../components/inventory/inventoryCategoryBadges";
import { getExpiryTrafficLight } from "../components/inventory/fefo/fefoTrafficLightCore";
import { TECH_MAP_CATEGORY_COLORS } from "../components/inventory/math/inventoryMathTypes";
import { calculateFefoStatus } from "../components/inventory/acceptanceWaybills/acceptanceWaybillFefo";
import { handlePackageWriteOff } from "../components/inventory/packageWriteoff/packageWriteoffExecution";
import { apiQuickWriteoffSterilizationKit } from "../components/inventory/quickWriteoff/quickWriteoffApiClient";
import { InventoryBatchFefoPanel } from "../components/InventoryBatchFefoPanel";
import { InventoryServiceUsagePanel } from "../components/InventoryServiceUsagePanel";
import { MissingPriceAlert } from "../components/treatment-plans/MissingPriceAlertHub";
import { SplitCatalogPanel } from "../components/treatment-plans/splitCatalog/SplitCatalogPanel";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { clearInMemoryStorageCache } from "../lib/safeLocalStorage";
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

const FORBIDDEN_HEX_RE = /#(?:0d9488|2dd4bf|1e293b|334155|3b82f6|134e4a|78350f|fbbf24|f87171)\b/i;
const FORBIDDEN_CLASS_RE =
	/(?:^|[\s"'`:])(?:[a-z0-9-]+:)*(?:text-\[var\(--(?:primary|teal)\)\]|bg-\[var\(--(?:primary|teal)\)\]\/(?:5|8|10|12|15|20)|text-teal-(?:300|400|500|600|700)|bg-teal-(?:500|600)\/10|border-teal-500\/\d+)/;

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

function resolveVarPairContrast(
	fgToken: string,
	bgToken: string,
	theme: string,
	backdropToken = "--paper",
): number {
	const fgEntry = resolveToken(PARSED_TOKENS, fgToken, theme);
	const bgEntry = resolveToken(PARSED_TOKENS, bgToken, theme);
	const backdropEntry = resolveToken(PARSED_TOKENS, backdropToken, theme);
	assert.ok(fgEntry, `${theme}: missing token ${fgToken}`);
	assert.ok(bgEntry, `${theme}: missing token ${bgToken}`);
	assert.ok(backdropEntry, `${theme}: missing token ${backdropToken}`);
	const backdrop = parseColor(backdropEntry.value);
	const rawBg = parseColor(bgEntry.value);
	const bg = rawBg[3] < 1 ? alphaOver(rawBg, backdrop) : rawBg;
	const rawFg = parseColor(fgEntry.value);
	const fg = rawFg[3] < 1 ? alphaOver(rawFg, bg) : rawFg;
	return contrastRatio(fg, bg);
}

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.has(key) ? (map.get(key) ?? null) : null;
		},
		key(index: number) {
			return Array.from(map.keys())[index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, String(value));
		},
	};
}

function parseRuleTokenPairs(cssFiles: readonly string[]): Map<string, { color?: string; bg?: string }> {
	const pairs = new Map<string, { color?: string; bg?: string }>();
	for (const file of cssFiles) {
		const root: Root = postcss.parse(readFileSync(file, "utf8"), { from: file });
		root.walkRules((rule) => {
			const sel = rule.selector.trim();
			const entry = pairs.get(sel) ?? {};
			rule.walkDecls((decl) => {
				const prop = decl.prop.toLowerCase();
				const val = decl.value.trim();
				if (FORBIDDEN_HEX_RE.test(val)) {
					assert.fail(`${path.relative(WEB_SRC, file)}:${decl.source?.start?.line ?? "?"} ${sel} has forbidden hex in "${prop}: ${val}"`);
				}
				if (prop === "color" && /^var\(\s*--(?:primary|teal)\s*(?:,|\))/.test(val)) {
					assert.fail(`${path.relative(WEB_SRC, file)}:${decl.source?.start?.line ?? "?"} ${sel} uses bare foreground token "${prop}: ${val}"`);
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

const SAMPLE_INVOICE: BillingInvoice = {
	id: "inv-b95-1",
	number: "СЧ-2026-0095",
	invoiceNumber: "СЧ-2026-0095",
	patientId: "11111111-1111-4111-8111-111111111111",
	patientName: "Тестов Иван",
	doctorName: "Петров А.С.",
	date: "30.12.2026",
	totalAmountRub: 5000,
	totalAmountKopecks: toExactKopecks(500_000),
	paidAmountRub: 0,
	status: "issued",
	paymentMethod: "card_terminal",
	items: [
		{ id: "li-1", code: "A16.07.002", name: "Лечение кариеса", quantity: 1, priceRub: 5000 },
	],
	createdAt: "2026-12-30T08:00:00Z",
};

const SAMPLE_INSTALLMENT: InstallmentPlan = {
	id: "inst-b95-1",
	contractNumber: "РАСС-095",
	patientId: "11111111-1111-4111-8111-111111111111",
	patientName: "Тестов Иван",
	treatmentTitle: "Элайнеры",
	totalAmountKopecks: toExactKopecks(36_000_000),
	downPaymentKopecks: toExactKopecks(10_800_000),
	paidAmountKopecks: toExactKopecks(10_800_000),
	remainingDebtKopecks: toExactKopecks(25_200_000),
	monthlyPaymentKopecks: toExactKopecks(4_200_000),
	monthsCount: 6,
	status: "on_schedule",
	createdAtIso: "2026-12-01T08:00:00Z",
	schedule: [
		{
			id: "tr-1",
			paymentNumber: 1,
			title: "Взнос 1",
			dueDateIso: "2027-01-15T08:00:00Z",
			amountKopecks: toExactKopecks(4_200_000),
			paidKopecks: toExactKopecks(0),
			status: "due",
			fiscalReceiptNumber: "Ч-095",
			paidAtIso: "2026-12-30T08:00:00Z",
		},
	],
};

describe("Batch 95: Billing, Inventory, Cashbox WCAG AA (PostCSS + 11 themes), UX tails & quick-writeoff dedup (6G)", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
		clearInMemoryStorageCache();
	});

	it("1. PostCSS AST verifies zero forbidden hex/bare primary color and >=4.5:1 AA across all 11 themes", () => {
		const cssFiles = [
			...collectCssFiles(path.join(WEB_SRC, "components/billing")),
			...collectCssFiles(path.join(WEB_SRC, "components/inventory")),
		];
		assert.ok(cssFiles.length >= 12, `Expected >=12 CSS files, got ${cssFiles.length}`);

		const rulePairs = parseRuleTokenPairs(cssFiles);
		const requiredSelectors = [
			".warehouse-soft-overdraft-banner.overdraft",
			".warehouse-soft-overdraft-banner.normal",
			".cw-warning-amber",
			".cw-warning-red",
			".cw-service-badge",
			".cw-btn-primary",
			".warehouse-category-pill.active",
			".warehouse-btn-primary",
			".material-boms-cat-btn.active",
			".material-boms-service-code",
			".acceptance-preset-chip--accent",
			".patient-installments-badge-completed",
		];

		for (const sel of requiredSelectors) {
			const entry = rulePairs.get(sel);
			assert.ok(entry?.color && entry?.bg, `Selector "${sel}" missing token pair in AST`);
			for (const theme of ALL_11_THEMES) {
				const ratio = resolveVarPairContrast(entry.color, entry.bg, theme);
				assert.ok(
					ratio >= 4.5,
					`${theme} ${sel} (${entry.color} on ${entry.bg}) = ${ratio.toFixed(2)}:1 < 4.5`,
				);
			}
		}

		// Negative proof: pre-Batch95 hardcoded light-only dark text failed in dark themes
		const oldOverdraftOnDark = contrastRatio(parseColor("#78350f"), parseColor("#0f172a"));
		const oldNormalOnDark = contrastRatio(parseColor("#134e4a"), parseColor("#0f172a"));
		const oldPrimaryOnLightSoft = contrastRatio(parseColor("#0d9488"), parseColor("#ccfbf1"));
		assert.ok(oldOverdraftOnDark < 4.5, `Expected old #78350f on #0f172a < 4.5, got ${oldOverdraftOnDark}`);
		assert.ok(oldNormalOnDark < 4.5, `Expected old #134e4a on #0f172a < 4.5, got ${oldNormalOnDark}`);
		assert.ok(oldPrimaryOnLightSoft < 4.5, `Expected old #0d9488 on #ccfbf1 < 4.5, got ${oldPrimaryOnLightSoft}`);

		// Encashment print template also dropped #334155
		const stmtHtml = generateEncashmentStatementHtml({
			statementNumber: "ИНК-95",
			shiftNumber: 1,
			dateRu: "30.12.2026",
			destinationLabel: "Сейф клиники",
			encashmentAmountRub: 12000,
			encashmentAmountWordsRu: "Двенадцать тысяч рублей",
			cashierFullName: "Кассир А.",
			clinic: { legalName: "ООО Клиника", inn: "7701234567", address: "ул. Тестовая, 1" },
		});
		assert.equal(FORBIDDEN_HEX_RE.test(stmtHtml), false);
		assert.equal(INVOICE_STATUS_CLASSES.warranty.includes("#0d9488"), false);
		assert.equal(INVOICE_STATUS_CLASSES.warranty.includes("var(--teal-soft)"), true);
	});

	it("2. Live SSR renders billing, inventory, cashbox & treatment-plan components with zero low-contrast classes", () => {
		const noop = () => undefined;
		const billingHtml = renderToStaticMarkup(
			<>
				<InvoicesToolbar
					invoices={[SAMPLE_INVOICE]}
					filterTab="all"
					setFilterTab={noop}
					searchQuery=""
					setSearchQuery={noop}
					onOpenCreate={noop}
					onOpenCashDrawer={noop}
					onOpenShift={noop}
					onOpenInstallments={noop}
					onOpenFiscalControl={noop}
					isToolbarMenuOpen={false}
					setIsToolbarMenuOpen={noop}
					toolbarMenuRef={{ current: null }}
					onPrintRegistry={noop}
				/>
				<InvoiceCardItem
					invoice={SAMPLE_INVOICE}
					isMenuOpen={false}
					onToggleMenu={noop}
					onPay={noop}
					onPrintInvoice={noop}
					onPrintAct={noop}
					onApplyWarranty={noop}
					onPrepareFnsTaxDeduction={noop}
				/>
				<InstallmentsHeader
					plan={SAMPLE_INSTALLMENT}
					patientName="Тестов Иван"
					lastReceipt={null}
					onClose={noop}
					onDismissReceipt={noop}
				/>
				<InstallmentsKpiCards plan={SAMPLE_INSTALLMENT} />
				<InstallmentsActionBar
					activeSubView="schedule"
					setActiveSubView={noop}
					isPlanCompleted={false}
					onInitiateQuickPay={noop}
				/>
				<InstallmentsScheduleTable plan={SAMPLE_INSTALLMENT} onInitiateQuickPay={noop} />
				<SbpQrHeader status="awaiting" secondsLeft={25} />
			</>,
		);

		const inventoryHtml = renderToStaticMarkup(
			<>
				<ConsumablesBatchWriteoffModal
					isOpen={true}
					onClose={noop}
					initialServices={[{ id: "s1", serviceCode: "A16.07.002", serviceTitle: "Лечение кариеса", toothNumber: "16" }]}
				/>
				<ClinicalWriteoffQuickStrip
					onQuickCarpuleWriteoff={noop}
					onQuickTherapyWriteoff={noop}
					onQuickSurgeryWriteoff={noop}
				/>
				<BatchWriteoffShiftStats
					date="2026-12-30"
					shiftStats={{ completedVisitsCount: 3, totalProceduresCount: 5, breakdown: [] }}
					hasOverdraft={true}
				/>
				<WarehousePackageWriteOffBar />
				<WarehouseInventoryKpis
					totals={{
						totalItemsCount: 10,
						matchedItemsCount: 8,
						shortageItemsCount: 1,
						surplusItemsCount: 1,
						totalBookCostKopecks: 100_000,
						totalActualCostKopecks: 95_000,
						totalShortageCostKopecks: 5_000,
						totalSurplusCostKopecks: 0,
						totalDiscrepancyCostKopecks: -5_000,
					}}
				/>
				<MaterialBomHeaderStats
					isLoading={false}
					isSeeding={false}
					stats={{ totalServices: 2, totalRules: 4, averageCostRub: 500, deficitRulesCount: 0 }}
					searchQuery=""
					selectedCategory="all"
					onRefresh={noop}
					onSeedDefaults={noop}
					onOpenAddModal={noop}
					onSearchChange={noop}
					onCategoryChange={noop}
				/>
				<MaterialBomServiceCard
					serviceGroup={{
						serviceId: "srv-1",
						serviceCode: "A16.07.002",
						serviceTitle: "Лечение кариеса",
						totalCostRub: 350,
						rules: [
							{
								id: "r1",
								serviceId: "srv-1",
								itemId: "i1",
								itemName: "Карпула",
								quantityToDeduct: 1,
								unit: "шт",
								unitCostRub: 100,
								stockQuantity: 10,
								criticalThreshold: 2,
							},
						],
					}}
					onAddMaterialToService={noop}
					onEditRule={noop}
					onDeleteRule={noop}
				/>
				<InventoryToolbarIdentity
					activeSubTab="inventory"
					setActiveSubTab={noop}
					stockViewMode="standard"
					setStockViewMode={noop}
					itemsCount={5}
					rulesCount={2}
				/>
				<InventoryToolbarKpis totalItems={5} lowStockCount={0} />
				<WaybillDetailsEmpty totalWaybillsCount={0} />
				<WaybillsListTable
					waybills={[]}
					totalWaybillsCount={0}
					selectedWaybillId={null}
					isCreatingNew={false}
					onSelectWaybill={noop}
					onStartCreateNew={noop}
				/>
				<InventoryBatchFefoPanel
					items={[]}
					isLoading={true}
					onDeductItem={noop}
					onReceiveItem={noop}
					onSelectItem={noop}
				/>
				<InventoryServiceUsagePanel organizationId="org-test" />
			</>,
		);

		const cashboxHtml = renderToStaticMarkup(
			<>
				<CashRegisterCheckoutSection
					effectiveTotalKopecks={500_000n}
					baseDueKopecks={500_000n}
					isWarranty={false}
					setIsWarranty={noop}
					discountPercent={0}
					setDiscountPercent={noop}
					payerType="patient"
					setPayerType={noop}
					buyerInn=""
					setBuyerInn={noop}
					method="card"
					setMethod={noop}
					cashReceivedKopecks={500_000n}
					setCashReceivedKopecks={noop}
					changeResult={{ isSurplus: false, isExact: true, isShortage: false, changeKopecks: 0n, shortageKopecks: 0n, formattedChange: "0 ₽", formattedShortage: "0 ₽" }}
					isSplitBalanced={true}
					splitDiffKopecks={0n}
					splitCardKopecks={500_000n}
					setSplitCardKopecks={noop}
					splitCashKopecks={0n}
					setSplitCashKopecks={noop}
					splitSbpKopecks={0n}
					setSplitSbpKopecks={noop}
					splitDepositKopecks={0n}
					setSplitDepositKopecks={noop}
					splitCashReceivedKopecks={0n}
					setSplitCashReceivedKopecks={noop}
					splitCashChange={null}
					handleBalanceSplit={noop}
					installmentMonths={3}
					setInstallmentMonths={noop}
					fiscalize={false}
					setFiscalize={noop}
					printFormat="thermal"
					setPrintFormat={noop}
					onExecutePayment={noop}
					appliedDmsSplit={{ insurerName: "Страховая", letterNumber: "ГП-1", dmsKopecks: 300_000n, patientKopecks: 200_000n }}
				/>
				<CashRegisterShiftSection
					isShiftActive={false}
					isSubmitting={false}
					calculatedNetRevenueKopecks={0n}
					initialCashDrawerKopecks={0n}
					initialCardSumKopecks={0n}
					initialSbpSumKopecks={0n}
					initialAdvanceSumKopecks={0n}
					countedCashInput=""
					setCountedCashInput={noop}
					onToggleShift={noop}
				/>
				<CashRegisterTapeSection tapeText="Чек" isCopied={false} onCopyTape={noop} />
				<CheckoutPaymentMethods
					method="installment"
					setMethod={noop}
					isWarranty={false}
					setIsWarranty={noop}
					discountPercent={0}
					setDiscountPercent={noop}
					baseDueKopecks={500_000n}
					effectiveTotalKopecks={500_000n}
					cashReceivedKopecks={500_000n}
					setCashReceivedKopecks={noop}
					changeResult={{ isSurplus: false, isExact: true, isShortage: false, changeKopecks: 0n, shortageKopecks: 0n, formattedChange: "0 ₽", formattedShortage: "0 ₽" }}
					setSplitCardKopecks={noop}
					setSplitCashKopecks={noop}
					setSplitSbpKopecks={noop}
					setSplitDepositKopecks={noop}
					installmentMonths={3}
					setInstallmentMonths={noop}
					onExecutePayment={noop}
				/>
				<CheckoutSplitPaymentPanel
					effectiveTotalKopecks={500_000n}
					isSplitBalanced={true}
					splitDiffKopecks={0n}
					splitCardKopecks={500_000n}
					setSplitCardKopecks={noop}
					splitCashKopecks={0n}
					setSplitCashKopecks={noop}
					splitSbpKopecks={0n}
					setSplitSbpKopecks={noop}
					splitDepositKopecks={0n}
					setSplitDepositKopecks={noop}
					splitCashReceivedKopecks={0n}
					setSplitCashReceivedKopecks={noop}
					splitCashChange={null}
					handleBalanceSplit={noop}
				/>
				<CashRegisterPatientAdvancePanel
					patientId="11111111-1111-4111-8111-111111111111"
					effectiveTotalKopecks={500_000n}
					patientDepositKopecks={100_000n}
					patientFamilyBalanceKopecks={50_000n}
				/>
			</>,
		);

		const combined = `${billingHtml}\n${inventoryHtml}\n${cashboxHtml}`;
		assert.equal(FORBIDDEN_CLASS_RE.test(combined), false, `Forbidden class matched in SSR: ${combined.match(FORBIDDEN_CLASS_RE)?.[0]}`);
		assert.equal(FORBIDDEN_HEX_RE.test(combined), false, `Forbidden hex matched in SSR: ${combined.match(FORBIDDEN_HEX_RE)?.[0]}`);
		assert.ok(billingHtml.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-fg)]"), "InvoicesToolbar Primary CTA preserved");
		assert.equal(billingHtml.includes("bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white"), false, "InvoicesToolbar must not hardcode text-white");
		assert.ok(billingHtml.includes("dente-money"), ".dente-money preserved in billing");
		assert.ok(cashboxHtml.includes("dente-money"), ".dente-money preserved in cashbox");
		assert.ok(inventoryHtml.includes("bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]"));
		assert.ok(inventoryHtml.includes("bg-[var(--teal-surface)]"));

		// Helper token checks
		const badge = getCategoryBadge("anesthesia");
		assert.equal(FORBIDDEN_CLASS_RE.test(badge.className), false);
		assert.ok(badge.className.includes("var(--teal-text)"));

		const refDate = new Date("2026-12-30T00:00:00Z");
		const normalFefo = getExpiryTrafficLight("2027-03-30", refDate);
		assert.equal(normalFefo.status, "normal");
		assert.equal(normalFefo.className.includes("teal-300"), false);
		assert.ok(normalFefo.className.includes("var(--primary-text)"));

		assert.equal(TECH_MAP_CATEGORY_COLORS.anesthesia.text, "var(--teal-text)");
		assert.equal(TECH_MAP_CATEGORY_COLORS.surgery.border, "var(--teal-border)");
		const freshStatus = calculateFefoStatus("2028-12-30", "2026-12-30", "Europe/Moscow");
		assert.equal(freshStatus.hexColor, "var(--teal)");
	});

	it("3. CashRegisterStudioModal keeps 0n invoice locked (prevents 409) with honest copy, while free checkout stays editable", () => {
		const noop = () => undefined;
		const zeroInvoiceHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={noop}
				mode="checkout"
				invoiceId="inv-zero-1"
				totalDueKopecks={0n}
			/>,
		);
		assert.equal(zeroInvoiceHtml.includes("input-free-checkout-amount"), false, "0n invoice must NOT expose editable free amount that triggers 409");
		assert.equal(zeroInvoiceHtml.includes("Свободный чек кассы"), false, "0n invoice must NOT pretend to be free checkout");
		assert.ok(
			zeroInvoiceHtml.includes("У счёта нулевая сумма — задайте цену в счёте или отметьте гарантию"),
			"Honest zero-invoice hint must appear",
		);

		const freeCheckoutHtml = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={noop}
				mode="checkout"
				totalDueKopecks={0n}
			/>,
		);
		assert.ok(freeCheckoutHtml.includes("input-free-checkout-amount"), "Free checkout without invoiceId stays editable (Mandate 8e)");
	});

	it("4. MissingPriceAlertHub & SplitCatalogPanel strictly isolate pricelist cache by organizationId (B76)", () => {
		const origWindow = globalThis.window;
		const origStorage = globalThis.localStorage;
		const storage = createMemoryStorage();
		clearInMemoryStorageCache();
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: { localStorage: storage },
		});
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			writable: true,
			value: storage,
		});
		try {
			setRuntimeDemoMode(false);
			storage.setItem("dente_organization_id", "org-a");
			saveCanonicalPricelist(
				[
					{
						id: "org-a-item",
						code: "A16.07.999",
						serviceCode: "A16.07.999",
						code804n: "A16.07.999",
						statutoryCode: "A16.07.999",
						title: "Эксклюзив филиала А",
						commercialTitle: "Эксклюзив филиала А",
						category: "therapy",
						priceKopecks: rublesToKopecks(7777),
						basePriceRub: 7777,
						priceRub: 7777,
						costKopecks: rublesToKopecks(500),
						durationMin: 30,
						isActive: true,
						isArchived: false,
						tags: [],
						isBundle: false,
					},
				],
				"org-a",
			);

			const unpricedItem = {
				id: "tp-item-1",
				name: "Процедура филиала",
				serviceCode: "A16.07.999",
				code804n: "A16.07.999",
				quantity: 1,
				priceRub: 0,
				priceKopecks: 0,
				requiresManualPricing: true,
			};

			const alertOrgA = renderToStaticMarkup(
				<MissingPriceAlert
					item={unpricedItem}
					variant="full"
					organizationId="org-a"
					onUpdatePrice={() => undefined}
				/>,
			);
			const alertOrgB = renderToStaticMarkup(
				<MissingPriceAlert
					item={unpricedItem}
					variant="full"
					organizationId="org-b"
					onUpdatePrice={() => undefined}
				/>,
			);
			assert.ok(alertOrgA.includes("7") && alertOrgA.includes("777"), "org-a must resolve its own pricelist base price");
			assert.equal(alertOrgB.includes("full-base-price-btn-tp-item-1"), false, "org-b must NOT leak org-a base price");
			assert.equal(FORBIDDEN_CLASS_RE.test(alertOrgA), false);

			const splitOrgA = renderToStaticMarkup(
				<SplitCatalogPanel
					catalog={[]}
					organizationId="org-a"
					activeStageNumber={1}
					activeStageTitle="Этап 1"
					selectedTooth={null}
					onSelectTooth={() => undefined}
					onAddServiceToStage={() => undefined}
					onApplyBundle={() => undefined}
				/>,
			);
			const splitOrgB = renderToStaticMarkup(
				<SplitCatalogPanel
					catalog={[]}
					organizationId="org-b"
					activeStageNumber={1}
					activeStageTitle="Этап 1"
					selectedTooth={null}
					onSelectTooth={() => undefined}
					onAddServiceToStage={() => undefined}
					onApplyBundle={() => undefined}
				/>,
			);
			assert.ok(splitOrgA.includes("Эксклюзив филиала А"), "org-a SplitCatalogPanel must load org-a cache");
			assert.equal(splitOrgB.includes("Эксклюзив филиала А"), false, "org-b SplitCatalogPanel must NOT leak org-a cache");
			assert.equal(FORBIDDEN_CLASS_RE.test(splitOrgA), false);
		} finally {
			Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: origWindow });
			Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: origStorage });
		}
	});

	it("5. quick-writeoff-package callers share apiQuickWriteoffPackage SSOT with encoded orgId & Idempotency-Key", async () => {
		const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
		const mockFetch: typeof fetch = async (input, init) => {
			calls.push({ url: String(input), init });
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};

		await handlePackageWriteOff({
			packageId: "filling",
			quantityMultiplier: 2,
			organizationId: "org/special 1",
			visitId: "visit-42",
			fetchFn: mockFetch,
			onToast: () => undefined,
		});
		assert.equal(calls.length, 1);
		assert.equal(calls[0]?.url, "/api/inventory/org%2Fspecial%201/quick-writeoff-package");
		assert.equal(calls[0]?.init?.method, "POST");
		const hdrs = new Headers(calls[0]?.init?.headers);
		const idempKey = hdrs.get("Idempotency-Key");
		assert.ok(idempKey && idempKey.length >= 32, "Expected UUIDv7 Idempotency-Key header");
		const parsed1: unknown = JSON.parse(String(calls[0]?.init?.body));
		assert.ok(isPlainRecord(parsed1), "Expected JSON object body");
		assert.equal(parsed1.packageId, "filling");
		assert.equal(parsed1.quantityMultiplier, 2);
		assert.equal(parsed1.visitId, "visit-42");

		const origFetch = globalThis.fetch;
		globalThis.fetch = mockFetch;
		try {
			await apiQuickWriteoffSterilizationKit(
				{ organizationId: "org-2", getHeaders: (extra) => ({ ...extra }) },
				{ visitId: "visit-99" },
			);
			assert.equal(calls.length, 2);
			assert.equal(calls[1]?.url, "/api/inventory/org-2/quick-writeoff-package");
			const parsed2: unknown = JSON.parse(String(calls[1]?.init?.body));
			assert.ok(isPlainRecord(parsed2), "Expected JSON object body");
			assert.equal(parsed2.packageId, "sterilization_kit");
			assert.equal(parsed2.visitId, "visit-99");
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
