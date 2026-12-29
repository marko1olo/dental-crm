import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import { acquireRootInertLock, type RootInertTarget } from "../hooks/useRootInertLock.js";
import { CashRegisterStudioModal } from "../components/cashbox/CashRegisterStudioModal.js";
import { CashRegisterCheckoutSection } from "../components/cashbox/studioModules/CashRegisterCheckoutSection.js";
import { CashRegisterShiftSection } from "../components/cashbox/studioModules/CashRegisterShiftSection.js";
import { CheckoutFiscalReceiptOptions } from "../components/cashbox/studioModules/checkout/CheckoutFiscalReceiptOptions.js";
import { CASHBOX_TENDER_PRESETS } from "../components/cashbox/cashRegisterCatalogData.js";
import { getFastCombinedTenderPresets } from "../components/cashbox/fastCheckoutPresetEngine.js";
import { calculatePricelistStats } from "../components/catalog/pricelist/pricelistCatalogTypes.js";
import { PricelistStudioHeader } from "../components/catalog/pricelist/PricelistStudioHeader.js";
import { PricelistStudioTableView } from "../components/catalog/pricelist/PricelistStudioTableView.js";
import { InventoryToolbarActions } from "../components/inventory/toolbarModules/InventoryToolbarActions.js";
import { MobileInventoryBottomBar } from "../components/inventory/mobileGroupedListModules/MobileInventoryBottomBar.js";
import { MobileInventoryHeaderBar } from "../components/inventory/mobileGroupedListModules/MobileInventoryHeaderBar.js";
import { InventoryLocationScopeBar } from "../components/inventory/viewModules/InventoryLocationScopeBar.js";
import { buildModalOrchestratorContext } from "../app/orchestratorModules/orchestratorShared.js";
import { PricelistStudioModal } from "../components/catalog/PricelistStudioModal.js";
import { IntakeCockpitHeader } from "../components/visit/intakeCockpitModules/IntakeCockpitHeader.js";
import { MobileInventoryGroupedList } from "../components/inventory/MobileInventoryGroupedList.js";

function createFakeElement(initialAttrs?: Record<string, string>): RootInertTarget {
	const attrs = new Map<string, string>(Object.entries(initialAttrs ?? {}));
	return {
		hasAttribute: (name: string) => attrs.has(name),
		getAttribute: (name: string) => attrs.get(name) ?? null,
		setAttribute: (name: string, value: string) => {
			attrs.set(name, value);
		},
		removeAttribute: (name: string) => {
			attrs.delete(name);
		},
	};
}

function countPrimaryButtons(html: string): number {
	const matches = html.match(/class="[^"]*\bbg-\[var\(--primary\)\][^"]*"/g);
	return matches ? matches.length : 0;
}

describe("Day 1 UX Fixes (Cashbox, PricelistStudio, Inventory 503, Root Inert Lock)", () => {
	describe("1. Refcounted #root inert lock", () => {
		it("locks #root on first acquire, keeps locked across nested locks, and restores exact attributes on last release", () => {
			const root = createFakeElement({ "aria-hidden": "false" });
			const releaseOuter = acquireRootInertLock(root);
			assert.equal(root.hasAttribute("inert"), true);
			assert.equal(root.getAttribute("aria-hidden"), "true");

			const releaseInner = acquireRootInertLock(root);
			releaseOuter();
			// Double release must be idempotent and never break inner lock
			releaseOuter();
			assert.equal(root.hasAttribute("inert"), true);
			assert.equal(root.getAttribute("aria-hidden"), "true");

			releaseInner();
			assert.equal(root.hasAttribute("inert"), false);
			assert.equal(root.getAttribute("aria-hidden"), "false");
		});

		it("preserves pre-existing inert attribute and removes aria-hidden if previously absent", () => {
			const root = createFakeElement({ inert: "" });
			const release = acquireRootInertLock(root);
			assert.equal(root.hasAttribute("inert"), true);
			assert.equal(root.getAttribute("aria-hidden"), "true");

			release();
			assert.equal(root.hasAttribute("inert"), true);
			assert.equal(root.hasAttribute("aria-hidden"), false);
		});
	});

	describe("2. PricelistStudio pluralization, honest margin, table actions", () => {
		it("computes hasAvgMargin=false when no items have cost and hides fake 0% margin in header", () => {
			const statsNoCost = calculatePricelistStats([
				{
					id: "s-1",
					code: "К-01",
					title: "Осмотр",
					category: "diagnostics",
					priceKopecks: 150000,
					costKopecks: 0,
					durationMin: 30,
					isActive: true,
				},
			]);
			assert.equal(statsNoCost.hasAvgMargin, false);
			assert.equal(statsNoCost.itemsWithCostCount, 0);
			assert.equal(statsNoCost.avgMarginPercent, 0);

			const fileRef = { current: null };
			const html33 = renderToString(
				<PricelistStudioHeader
					clinicName="Клиника"
					activeItems={33}
					avgMarginPercent={statsNoCost.avgMarginPercent}
					hasAvgMargin={statsNoCost.hasAvgMargin}
					fileInputRef={fileRef}
					onImportFileChange={() => {}}
					onPrintA4={() => {}}
					onExportCsv={() => {}}
					onOpenCreate={() => {}}
					onClose={() => {}}
				/>,
			);
			assert.ok(html33.includes("33 активные позиции"));
			assert.ok(html33.includes("33 позиции"));
			assert.equal(html33.includes("33 поз."), false);
			assert.equal(html33.includes("33 активных позиций"), false);
			assert.equal(html33.includes("Средняя маржа 0%"), false);
			assert.equal(html33.includes("Маржа 0%"), false);
			assert.ok(html33.includes("Прейскурант"));
			assert.ok(html33.includes('data-testid="pricelist-mobile-more-btn"'));
			assert.equal(html33.includes("lucide-ellipsis"), false);
			assert.equal(html33.includes("lucide-more-horizontal"), false);
			assert.ok(html33.includes("hidden md:flex"));
			assert.equal(html33.includes('data-testid="studio-mobile-create-service-btn"'), false);

			const modalHtml = renderToString(
				<PricelistStudioModal
					isOpen={true}
					onClose={() => {}}
					initialItems={[
						{
							id: "s-1",
							code: "К-01",
							title: "Осмотр",
							category: "diagnostics",
							priceKopecks: 150000,
							costKopecks: 0,
							durationMin: 30,
							isActive: true,
						},
					]}
				/>,
			);
			assert.ok(modalHtml.includes('data-testid="pricelist-mobile-category-select"'));
			assert.ok(modalHtml.includes('data-testid="pricelist-mobile-bundle-select"'));
			assert.ok(modalHtml.includes('data-testid="pricelist-mobile-bottom-fade"'));
			assert.ok(modalHtml.includes('data-testid="studio-mobile-create-service-btn"'));
			assert.ok(modalHtml.includes("pricelist-floating-bottom-bar md:hidden"));
			assert.equal(modalHtml.includes("несъемных"), false);
			assert.equal(modalHtml.includes("Детство под ключ"), false);
			assert.ok(modalHtml.includes("Детский комплекс"));
			assert.ok(modalHtml.includes("1 позиция"));
			assert.equal(modalHtml.includes("1 поз."), false);

			const intakeHtml = renderToString(
				<IntakeCockpitHeader
					hasAppointments={true}
					onStartNextInQueue={() => {}}
					isChairsideTriageOpen={false}
					onToggleChairsideTriage={() => {}}
					onOpenPricelist={() => {}}
				/>,
			);
			assert.ok(intakeHtml.includes('data-testid="btn-intake-open-pricelist"'));
			assert.ok(intakeHtml.includes("Прейскурант"));

			const html1 = renderToString(
				<PricelistStudioHeader
					clinicName="Клиника"
					activeItems={1}
					avgMarginPercent={72}
					hasAvgMargin={true}
					fileInputRef={fileRef}
					onImportFileChange={() => {}}
					onPrintA4={() => {}}
					onExportCsv={() => {}}
					onOpenCreate={() => {}}
					onClose={() => {}}
				/>,
			);
			assert.ok(html1.includes("1 активная позиция"));
			assert.ok(html1.includes("Средняя маржа 72%"));
		});

		it("renders explicit active toggle (Активна / Скрыта) without duplicate pencil icon in Price cell", () => {
			const html = renderToString(
				<PricelistStudioTableView
					items={[
						{
							id: "p-1",
							code: "Т-01",
							title: "Лечение кариеса",
							category: "therapy",
							priceKopecks: 450000,
							costKopecks: 0,
							durationMin: 45,
							isActive: true,
						},
						{
							id: "p-2",
							code: "Т-02",
							title: "Временная пломба",
							category: "therapy",
							priceKopecks: 95000,
							costKopecks: 0,
							durationMin: 20,
							isActive: false,
						},
					]}
					searchQuery=""
					editingPriceId={null}
					inlinePriceInput=""
					onStartEditPrice={() => {}}
					onInlinePriceInputChange={() => {}}
					onInlinePriceSave={() => {}}
					onCancelEditPrice={() => {}}
					onOpenEdit={() => {}}
					onToggleActive={() => {}}
				/>,
			);
			assert.ok(html.includes('aria-pressed="true"'));
			assert.ok(html.includes('aria-pressed="false"'));
			assert.ok(html.includes("Активна"));
			assert.equal(html.includes(">Вкл<"), false);
			assert.ok(html.includes("Скрыта"));
			assert.ok(html.includes("Изменить цену услуги Лечение кариеса"));
		});
	});

	describe("3. Cashbox copy, contrast classes, mobile receipt wrap, shift padding", () => {
		it("removes marketing filler and POS-терминал across presets and checkout UI", () => {
			for (const preset of CASHBOX_TENDER_PRESETS) {
				assert.equal(preset.description.includes("POS-терминал"), false);
			}
			for (const preset of getFastCombinedTenderPresets({ totalDueRub: 5000 })) {
				assert.equal(preset.description.includes("POS-терминал"), false);
			}

			const html = renderToString(
				<CashRegisterStudioModal
					isOpen={true}
					onClose={() => {}}
					mode="checkout"
					totalDueKopecks={500000n}
					patientId="pat-1"
					patientName="Петров Пётр"
					defaultMethod="card"
				/>,
			);
			assert.equal(html.includes("POS-терминал"), false);
			assert.equal(html.includes("Без скрытых комиссий"), false);
			assert.equal(html.includes("без доплат и комиссий"), false);
			assert.equal(html.includes("Сплит, депозит"), false);
			assert.equal(html.includes("Пациент (физлицо)"), false);
			assert.equal(html.includes("Частное лицо"), false);
			assert.ok(html.includes("Частями, депозит"));
			assert.ok(html.includes("Пациент"));
			assert.ok(html.includes("Оплата картой через терминал"));
			assert.ok(html.includes("dente-pill-active"));

			const globalCashboxCtxInitial = buildModalOrchestratorContext({
				effectiveSurface: { kind: "cashbox" },
				resolvedPatientId: undefined,
				resolvedPatient: undefined,
				resolvedPatientName: undefined,
				doctorName: "",
				clinicName: "Клиника",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 0,
				handleClose: () => {},
				openSurface: () => {},
			});
			const globalCashboxCtxHydrated = buildModalOrchestratorContext({
				effectiveSurface: { kind: "cashbox" },
				resolvedPatientId: "pat-hydrated-1",
				resolvedPatient: undefined,
				resolvedPatientName: "Пациент",
				doctorName: "",
				clinicName: "Клиника",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 0,
				handleClose: () => {},
				openSurface: () => {},
			});
			assert.equal(globalCashboxCtxInitial.remountKey, globalCashboxCtxHydrated.remountKey);

			const explicitCashboxA = buildModalOrchestratorContext({
				effectiveSurface: { kind: "cashbox", patientId: "pat-a" },
				resolvedPatientId: "pat-a",
				resolvedPatient: undefined,
				resolvedPatientName: "Пациент А",
				doctorName: "",
				clinicName: "Клиника",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 0,
				handleClose: () => {},
				openSurface: () => {},
			});
			const explicitCashboxB = buildModalOrchestratorContext({
				effectiveSurface: { kind: "cashbox", patientId: "pat-b" },
				resolvedPatientId: "pat-b",
				resolvedPatient: undefined,
				resolvedPatientName: "Пациент Б",
				doctorName: "",
				clinicName: "Клиника",
				activeToothNumber: null,
				visitToothRecord: undefined,
				exportStudy: undefined,
				dashboard: null,
				backStackCount: 0,
				loyaltyPayload: null,
				bridgedSession: null,
				draftResetNonce: 0,
				handleClose: () => {},
				openSurface: () => {},
			});
			assert.notEqual(explicitCashboxA.remountKey, explicitCashboxB.remountKey);

			const zeroHtml = renderToString(
				<CashRegisterCheckoutSection
					effectiveTotalKopecks={0n}
					baseDueKopecks={0n}
					isFreeCheckoutAmountEditable={true}
					onChangeBaseDueKopecks={() => {}}
					isWarranty={false}
					setIsWarranty={() => {}}
					discountPercent={0}
					setDiscountPercent={() => {}}
					payerType="physical_person"
					setPayerType={() => {}}
					buyerInn=""
					setBuyerInn={() => {}}
					method="card"
					setMethod={() => {}}
					cashReceivedKopecks={0n}
					setCashReceivedKopecks={() => {}}
					changeResult={{
						isSurplus: false,
						isExact: true,
						isShortage: false,
						changeKopecks: 0n,
						shortageKopecks: 0n,
						formattedChange: "0 ₽",
						formattedShortage: "0 ₽",
					}}
					isSplitBalanced={true}
					splitDiffKopecks={0n}
					splitCardKopecks={0n}
					setSplitCardKopecks={() => {}}
					splitCashKopecks={0n}
					setSplitCashKopecks={() => {}}
					splitSbpKopecks={0n}
					setSplitSbpKopecks={() => {}}
					splitDepositKopecks={0n}
					setSplitDepositKopecks={() => {}}
					splitCashReceivedKopecks={0n}
					setSplitCashReceivedKopecks={() => {}}
					splitCashChange={null}
					handleBalanceSplit={() => {}}
					installmentMonths={3}
					setInstallmentMonths={() => {}}
					fiscalize={true}
					setFiscalize={() => {}}
					printFormat="80mm"
					setPrintFormat={() => {}}
					onExecutePayment={() => {}}
				/>,
			);
			assert.ok(zeroHtml.includes('data-testid="input-free-checkout-amount"'));
			assert.ok(zeroHtml.includes("₽"));
			assert.ok(zeroHtml.includes("Введите сумму выше для оплаты"));
			assert.equal(zeroHtml.includes("Без скрытых комиссий"), false);
			assert.ok(zeroHtml.includes("pb-4"));
		});

		it("wraps mobile receipt options row and keeps bottom padding on shift section", () => {
			const receiptHtml = renderToString(
				<CheckoutFiscalReceiptOptions
					fiscalize={true}
					setFiscalize={() => {}}
					printFormat="80mm"
					setPrintFormat={() => {}}
				/>,
			);
			assert.ok(receiptHtml.includes("flex-wrap"));
			assert.ok(receiptHtml.includes("80 мм"));

			const shiftHtml = renderToString(
				<CashRegisterShiftSection
					isShiftActive={true}
					isSubmitting={false}
					calculatedNetRevenueKopecks={100000n}
					initialCashDrawerKopecks={50000n}
					initialCardSumKopecks={50000n}
					initialSbpSumKopecks={0n}
					initialAdvanceSumKopecks={0n}
					countedCashInput="500"
					setCountedCashInput={() => {}}
					onToggleShift={() => {}}
				/>,
			);
			assert.ok(shiftHtml.includes("pb-6"));
			assert.ok(shiftHtml.includes("Локальная касса · ОФД не настроен"));
		});
	});

	describe("4. Inventory 503 honesty, single Primary CTA, and clean button label", () => {
		it("renders Принять накладную without literal '+ ' prefix", () => {
			const noop = () => {};
			const html = renderToString(
				<InventoryToolbarActions
					searchQuery=""
					setSearchQuery={noop}
					isOpsMenuOpen={false}
					setIsOpsMenuOpen={noop}
					setIsAcceptanceWaybillsOpen={noop}
					setIsWarehouseManagerOpen={noop}
					setIsMdlpScanningOpen={noop}
					setIsClinicalWriteoffOpen={noop}
					setIsProcedureDeductionOpen={noop}
					setIsInventoryAuditOpen={noop}
					setIsMdlpDisposalOpen={noop}
					handleQuickWriteoffStandardKit={noop}
					handleQuickWriteoffAnestheticCarpule={noop}
					handleQuickWriteoffSterilizationKit={noop}
					handleQuickWriteoffVisitBundle={noop}
					handleQuickWriteoffShiftBundle={noop}
					setIsInboundInvoiceModalOpen={noop}
					openAddModal={noop}
					setIsQuickPackagesOpen={noop}
				/>,
			);
			assert.ok(html.includes("Принять накладную"));
			assert.equal(html.includes("+ Принять накладную"), false);
		});

		it("shows em-dash placeholders and exactly 1 Primary CTA (Повторить) on 503 load error", () => {
			const headerErrHtml = renderToString(
				<MobileInventoryHeaderBar
					totalCount={0}
					lowStockCount={2}
					searchQuery=""
					onSearchChange={() => {}}
					onClearSearch={() => {}}
					isLoadError={true}
				/>,
			);
			assert.ok(headerErrHtml.includes("— поз."));
			assert.equal(headerErrHtml.includes("0 поз."), false);
			assert.equal(headerErrHtml.includes("Дефицит:"), false);

			const scopeErrHtml = renderToString(
				<InventoryLocationScopeBar
					locationScope="all"
					onChangeLocationScope={() => {}}
					counts={{ allCount: 0, mainCount: 0, chairsideCount: 0, hasAnyChairsideStock: false }}
					chairs={[]}
					selectedChairId="all"
					onChangeSelectedChairId={() => {}}
					showChairSelector={false}
					isLoadError={true}
				/>,
			);
			assert.ok(scopeErrHtml.includes("—"));
			assert.equal(scopeErrHtml.includes(">0<"), false);

			const bottomErrHtml = renderToString(
				<MobileInventoryBottomBar
					onOpenInboundDrawer={() => {}}
					hasLoadError={true}
				/>,
			);
			assert.equal(countPrimaryButtons(bottomErrHtml), 0);

			const listErrHtml = renderToString(
				<MobileInventoryGroupedList
					items={[]}
					organizationId="org-test"
					searchQuery=""
					onSearchChange={() => {}}
					onClearSearch={() => {}}
					selectedCategory="all"
					onSelectCategory={() => {}}
					loadError="Сервер склада временно недоступен (503)"
					onRetry={() => {}}
				/>,
			);
			assert.ok(listErrHtml.includes("— поз."));
			assert.ok(listErrHtml.includes("Повторить"));
			assert.equal(countPrimaryButtons(listErrHtml), 1);
		});
	});
});
