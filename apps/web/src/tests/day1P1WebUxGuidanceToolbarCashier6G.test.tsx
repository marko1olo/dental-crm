import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveWelcomeGuidanceIdentity } from "../components/guidance/ClinicalGuidanceHost.js";
import { DenteButton } from "../components/ui/DenteButton.js";
import { InventoryToolbarActions } from "../components/inventory/toolbarModules/InventoryToolbarActions.js";
import { createMobileStornoOpener, getMobileInventorySubtabOptions } from "../components/InventoryView.js";
import { InventoryViewMobileLayout } from "../components/inventory/viewModules/InventoryViewMobileLayout.js";
import { MobileInventoryGroupedList } from "../components/inventory/MobileInventoryGroupedList.js";
import { ScheduleChairHeaderTopBar } from "../components/schedule/grid/ScheduleChairHeaderTopBar.js";
import { DateNavigator } from "../components/schedule/toolbarModules/DateNavigator.js";
import { ScheduleMobileEmptyDay } from "../components/schedule/mobile/ScheduleMobileEmptyDay.js";
import { ScheduleOptionsMenu } from "../components/schedule/toolbarModules/ScheduleOptionsMenu.js";
import { CashRegisterStudioModal } from "../components/cashbox/CashRegisterStudioModal.js";
import { CashRegisterShiftSection } from "../components/cashbox/studioModules/CashRegisterShiftSection.js";
import { CashRegisterCheckoutSection } from "../components/cashbox/studioModules/CashRegisterCheckoutSection.js";
import { buildPaymentPayload } from "../components/cashbox/studioModules/cashRegisterApi.js";
import {
	calculateExactCashChangeKopecks,
	generateFiscalTapeText,
} from "../components/cashbox/cashRegisterCatalogData.js";
import { PricelistStudioHeader } from "../components/catalog/pricelist/PricelistStudioHeader.js";
import { FinancePatientModalsSubhost } from "../views/financeView/modalModules/FinancePatientModalsSubhost.js";
import {
	FinanceModalsHost,
	type FinanceModalsHostState,
} from "../views/financeView/modalModules/FinanceModalsHost.js";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures.js";

function encodeFakeStaffJwt(payload: { readonly role: string; readonly userId?: string }): string {
	const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
	const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
	return `${header}.${body}.sig`;
}

function getButtonClassList(html: string): string[] {
	const match = /class="([^"]*)"/.exec(html);
	if (!match?.[1]) return [];
	return match[1].split(/\s+/).filter(Boolean);
}

function makeFinanceState(overrides?: Partial<FinanceModalsHostState>): FinanceModalsHostState {
	return {
		paymentAmount: "",
		pendingCheckout: null,
		effectiveBillingSummary: null,
		activePatient: null,
		documentPatient: null,
		effectivePatient: null,
		dashboard: null,
		taxDeductionPayments: [],
		isPnlOpen: false,
		setIsPnlOpen: () => {},
		isInvoicesOpen: false,
		setIsInvoicesOpen: () => {},
		isCashboxOpen: true,
		setIsCashboxOpen: () => {},
		isShiftOpen: false,
		paymentFiscalCashierName: "",
		handleCloseShift: async () => {},
		markCheckoutSettled: () => {},
		loadDashboard: async () => {},
		isQuickExpenseOpen: false,
		setIsQuickExpenseOpen: () => {},
		isSplitPaymentOpen: false,
		setIsSplitPaymentOpen: () => {},
		isAccountingExportOpen: false,
		setIsAccountingExportOpen: () => {},
		isBillingActOpen: true,
		setIsBillingActOpen: () => {},
		isFamilyBillingOpen: false,
		setIsFamilyBillingOpen: () => {},
		isTaxModalOpen: false,
		setIsTaxModalOpen: () => {},
		isShiftTimesheetOpen: false,
		setIsShiftTimesheetOpen: () => {},
		isTimesheetT13Open: false,
		setIsTimesheetT13Open: () => {},
		...overrides,
	};
}

describe("Day 1 P1/P2 Web UX: Guidance, Toolbar, Schedule, Cashbox & Clinic Brand", () => {
	it("1. resolveWelcomeGuidanceIdentity never defaults empty cache to doctor and respects owner token", () => {
		assert.equal(resolveWelcomeGuidanceIdentity(null, null), null);
		assert.equal(resolveWelcomeGuidanceIdentity({}, ""), null);
		assert.equal(resolveWelcomeGuidanceIdentity({ role: "   " }, "invalid-token"), null);

		const ownerFromToken = resolveWelcomeGuidanceIdentity(
			null,
			encodeFakeStaffJwt({ role: "OWNER", userId: "usr-owner-1" }),
		);
		assert.deepEqual(ownerFromToken, { role: "owner" });

		const cachedOverridesToken = resolveWelcomeGuidanceIdentity(
			{ role: " Administrator ", fullName: "  Орлова Анна  " },
			encodeFakeStaffJwt({ role: "owner" }),
		);
		assert.deepEqual(cachedOverridesToken, {
			role: "administrator",
			staffName: "Орлова Анна",
		});

		const blankNameOmitted = resolveWelcomeGuidanceIdentity(
			{ role: "nurse", fullName: "   " },
			null,
		);
		assert.deepEqual(blankNameOmitted, { role: "nurse" });
		assert.equal("staffName" in (blankNameOmitted ?? {}), false);
	});

	it("2. DenteButton omits base inline-flex when caller passes bare display utilities (Tailwind v4)", () => {
		const defaultClasses = getButtonClassList(
			renderToStaticMarkup(<DenteButton>Сохранить</DenteButton>),
		);
		assert.ok(defaultClasses.includes("inline-flex"));

		const hiddenClasses = getButtonClassList(
			renderToStaticMarkup(<DenteButton className="hidden">Скрыто</DenteButton>),
		);
		assert.ok(hiddenClasses.includes("hidden"));
		assert.equal(hiddenClasses.includes("inline-flex"), false);

		const responsiveHideClasses = getButtonClassList(
			renderToStaticMarkup(
				<DenteButton className="hidden md:inline-flex">Неделя</DenteButton>,
			),
		);
		assert.ok(responsiveHideClasses.includes("hidden"));
		assert.ok(responsiveHideClasses.includes("md:inline-flex"));
		assert.equal(responsiveHideClasses.includes("inline-flex"), false);

		const maxMdHideClasses = getButtonClassList(
			renderToStaticMarkup(
				<DenteButton className="max-md:hidden">Только ПК</DenteButton>,
			),
		);
		assert.ok(maxMdHideClasses.includes("inline-flex"));
		assert.ok(maxMdHideClasses.includes("max-md:hidden"));

		const overflowHiddenClasses = getButtonClassList(
			renderToStaticMarkup(
				<DenteButton className="overflow-hidden">Текст</DenteButton>,
			),
		);
		assert.ok(overflowHiddenClasses.includes("inline-flex"));
	});

	it("3. InventoryToolbarActions drops dead hidden button and keeps waybills tab filter", () => {
		const baseProps = {
			searchQuery: "",
			setSearchQuery: () => {},
			isOpsMenuOpen: false,
			setIsOpsMenuOpen: () => {},
			setIsAcceptanceWaybillsOpen: () => {},
			setIsWarehouseManagerOpen: () => {},
			setIsMdlpScanningOpen: () => {},
			setIsClinicalWriteoffOpen: () => {},
			setIsProcedureDeductionOpen: () => {},
			setIsInventoryAuditOpen: () => {},
			setIsMdlpDisposalOpen: () => {},
			handleQuickWriteoffStandardKit: () => {},
			handleQuickWriteoffAnestheticCarpule: () => {},
			handleQuickWriteoffSterilizationKit: () => {},
			handleQuickWriteoffVisitBundle: () => {},
			handleQuickWriteoffShiftBundle: () => {},
			setIsInboundInvoiceModalOpen: () => {},
			openAddModal: () => {},
		};
		const stockHtml = renderToStaticMarkup(
			<InventoryToolbarActions {...baseProps} activeSubTab="inventory" />,
		);
		assert.equal(stockHtml.includes("btn-toggle-quick-packages"), false);
		assert.ok(stockHtml.includes("inventory-search-input"));

		const waybillsHtml = renderToStaticMarkup(
			<InventoryToolbarActions {...baseProps} activeSubTab="waybills" />,
		);
		assert.equal(waybillsHtml.includes("inventory-search-input"), false);
		assert.equal(waybillsHtml.includes("btn-toggle-quick-packages"), false);
	});

	it("4. MobileInventoryGroupedList renders honest error and retry CTA on load failure", () => {
		const errorHtml = renderToStaticMarkup(
			<MobileInventoryGroupedList
				items={[]}
				organizationId="org-test"
				searchQuery=""
				onSearchChange={() => {}}
				onClearSearch={() => {}}
				selectedCategory="all"
				onSelectCategory={() => {}}
				loadError="Сервер временно недоступен"
				onRetry={() => {}}
				money={(v) => `${v} ₽`}
			/>,
		);
		assert.ok(errorHtml.includes('data-testid="mobile-inventory-load-error"'));
		assert.ok(errorHtml.includes('data-testid="mobile-inventory-retry-btn"'));
		assert.ok(errorHtml.includes("Повторить"));
	});

	it("5. ScheduleChairHeaderTopBar uses >=28px PC and >=44px mobile icon controls", () => {
		const html = renderToStaticMarkup(
			<ScheduleChairHeaderTopBar
				chair={{ id: "chair-2", name: "Кресло 2 (Терапия)", active: true }}
				chairAccentColor="#0d9488"
				chairPalette={{ nameRu: "Бирюзовый" }}
				doctors={[{ id: "doc-1", fullName: "Смирнов Алексей" }]}
				hasDoctor={true}
				activeHeaderDoctorPopoverChairId={null}
				setActiveHeaderDoctorPopoverChairId={() => {}}
				onEditChair={() => {}}
			/>,
		);
		assert.ok(html.includes("min-h-[28px]"));
		assert.ok(html.includes("md:h-7 md:w-7 md:min-h-[28px] md:min-w-[28px]"));
		assert.ok(html.includes("max-md:min-h-[44px] max-md:min-w-[44px]"));
		assert.equal(html.includes("md:min-h-[24px]"), false);
		assert.equal(html.includes("md:h-6 md:w-6"), false);
	});

	it("6. DateNavigator week toggle stays hidden on mobile without bare inline-flex conflict; empty copy removes plus", () => {
		const navHtml = renderToStaticMarkup(
			<DateNavigator
				formattedCurrentDate="29.12.2026"
				currentDateIso="2026-12-29"
				todayIso="2026-12-29"
				isToday={true}
				onStepDay={() => {}}
				onSetDate={() => {}}
				onSelectWholeWeek={() => {}}
			/>,
		);
		const weekBtnMatch = /<button\b[^>]*data-testid="schedule-date-week-btn"[^>]*>/.exec(navHtml);
		assert.ok(weekBtnMatch?.[0], "Week toggle button must exist");
		const weekClasses = getButtonClassList(weekBtnMatch[0]);
		assert.ok(weekClasses.includes("hidden"));
		assert.ok(weekClasses.includes("md:inline-flex"));
		assert.equal(weekClasses.includes("inline-flex"), false);

		const emptyHtml = renderToStaticMarkup(
			<ScheduleMobileEmptyDay onAddAppointment={() => {}} />,
		);
		assert.ok(emptyHtml.includes("«Новая запись»"));
		assert.equal(emptyHtml.includes("«+ Новая запись»"), false);
		assert.ok(
			/<button\b[^>]*>[\s\S]*?Новая запись[\s\S]*?<\/button>/.test(emptyHtml),
			"ScheduleMobileEmptyDay must render clickable 'Новая запись' CTA button",
		);

		const menuHtml = renderToStaticMarkup(
			<ScheduleOptionsMenu
				isOpen={true}
				onToggle={() => {}}
				onClose={() => {}}
				menuRef={{ current: null }}
				onQuickBooking={() => {}}
				onSetDate={() => {}}
				localNow={new Date("2026-12-29T09:00:00.000Z")}
				onSetStatusFilter={() => {}}
				onOpenAddChair={() => {}}
			/>,
		);
		assert.ok(menuHtml.includes('title="Новая запись на приём"'));
		assert.equal(menuHtml.includes("(+ Новая запись)"), false);
	});

	it("7. CashRegister removes phantom cashier label/payload and parenthetical copy, keeps real names", () => {
		const modalNoCashier = renderToStaticMarkup(
			<CashRegisterStudioModal
				isOpen={true}
				onClose={() => {}}
				mode="shift"
				initialTab="shift"
				isShiftOpen={false}
			/>,
		);
		assert.equal(modalNoCashier.includes("· Кассир"), false);
		assert.equal(modalNoCashier.includes("Кассир:"), false);

		const shiftWithCashier = renderToStaticMarkup(
			<CashRegisterShiftSection
				shiftNumber={4}
				isShiftActive={false}
				isSubmitting={false}
				calculatedNetRevenueKopecks={0n}
				initialCashDrawerKopecks={0n}
				initialCardSumKopecks={0n}
				initialSbpSumKopecks={0n}
				initialAdvanceSumKopecks={0n}
				countedCashInput="0"
				setCountedCashInput={() => {}}
				onToggleShift={() => {}}
				cashierFullName="Орлова Мария"
			/>,
		);
		assert.ok(shiftWithCashier.includes("Кассир:"));
		assert.ok(shiftWithCashier.includes("Орлова Мария"));

		const checkoutHtml = renderToStaticMarkup(
			<CashRegisterCheckoutSection
				effectiveTotalKopecks={0n}
				baseDueKopecks={0n}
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
				changeResult={calculateExactCashChangeKopecks(0n, 0n)}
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
				installmentMonths={6}
				setInstallmentMonths={() => {}}
				fiscalize={true}
				setFiscalize={() => {}}
				printFormat="tape_80mm"
				setPrintFormat={() => {}}
				onExecutePayment={() => {}}
			/>,
		);
		assert.ok(checkoutHtml.includes("без выбора оформим свободный чек кассы"));
		assert.equal(checkoutHtml.includes("(свободный чек кассы)"), false);

		const emptyPayload = buildPaymentPayload({
			isRetailSale: true,
			isWarrantyCaseFinal: false,
			effectiveTotalKopecks: 150000n,
			method: "card",
			cashierFullName: "   ",
			payerType: "physical_person",
			buyerInn: "",
			printFormat: "tape_80mm",
			clientMutationId: "mut-1",
			splitCashKopecks: 0n,
			splitCardKopecks: 0n,
			splitSbpKopecks: 0n,
			splitDepositKopecks: 0n,
			splitBonusKopecks: 0n,
			splitCertKopecks: 0n,
			certificateNumber: "",
		});
		assert.equal("cashierFullName" in emptyPayload, false);

		const tapeNoCashier = generateFiscalTapeText({
			shiftNumber: 1,
			cashierFullName: "   ",
		});
		assert.equal(tapeNoCashier.includes("Кассир:"), false);
	});

	it("8. FinanceModalsHost and FinancePatientModalsSubhost use neutral clinic name and omit fake role string", () => {
		const hostHtml = renderToStaticMarkup(
			<FinanceModalsHost s={makeFinanceState()} />,
		);
		assert.equal(hostHtml.includes("Стоматология ДЕНТЕ Премиум"), false);
		assert.equal(hostHtml.includes("Врач-стоматолог / Кассир"), false);
		assert.equal(hostHtml.includes("· Кассир"), false);

		const subhostHtml = renderToStaticMarkup(
			<FinancePatientModalsSubhost
				s={makeFinanceState({ isTaxModalOpen: true })}
			/>,
		);
		assert.equal(subhostHtml.includes("Стоматология ДЕНТЕ Премиум"), false);
		assert.ok(subhostHtml.includes("Стоматологическая клиника"));

		const namedProfileDashboard = createTestDashboard({
			clinicName: "Улыбка Севера",
			clinicSettings: {
				profile: {
					clinicName: "Клиника Профиль",
					legalName: "ООО «Клиника Профиль»",
				},
			},
		});
		const subhostNamedHtml = renderToStaticMarkup(
			<FinancePatientModalsSubhost
				s={makeFinanceState({
					isTaxModalOpen: true,
					dashboard: namedProfileDashboard,
				})}
			/>,
		);
		assert.ok(subhostNamedHtml.includes("Клиника Профиль"));
	});

	it("9. PricelistStudioHeader keeps primary create-service CTA reachable on mobile", () => {
		const html = renderToStaticMarkup(
			<PricelistStudioHeader
				clinicName="Тест Клиника"
				activeItems={12}
				avgMarginPercent={40}
				fileInputRef={{ current: null }}
				onImportFileChange={() => {}}
				onPrintA4={() => {}}
				onExportCsv={() => {}}
				onOpenCreate={() => {}}
				onClose={() => {}}
			/>,
		);
		const btnMatch = /<button\b[^>]*data-testid="studio-create-service-btn"[^>]*>/.exec(html);
		assert.ok(btnMatch?.[0], "Create service CTA must exist");
		const classes = getButtonClassList(btnMatch[0]);
		assert.equal(classes.includes("hidden"), false);
		assert.ok(btnMatch[0].includes('aria-label="Добавить услугу"'));
	});

	it("10. Batch464: Inventory solo-doctor filter, mobile storno picker avoids items[0], and CashRegister error alert includes safety + retry", () => {
		const soloOpts = getMobileInventorySubtabOptions(true);
		assert.equal(soloOpts.some((o) => o.value === "transfers"), false);
		assert.equal(soloOpts.some((o) => o.value === "supply"), false);
		const clinicOpts = getMobileInventorySubtabOptions(false);
		assert.equal(clinicOpts.some((o) => o.value === "transfers"), true);
		assert.equal(clinicOpts.some((o) => o.value === "supply"), true);

		assert.equal(createMobileStornoOpener({ itemsCount: 0, openPicker: () => {} }), undefined);
		let pickerOpened = 0;
		const openStorno = createMobileStornoOpener({
			itemsCount: 2,
			openPicker: () => {
				pickerOpened++;
			},
		});
		assert.ok(openStorno);
		openStorno();
		assert.equal(pickerOpened, 1, "Mobile storno must open item picker instead of auto-selecting items[0]");

		const stornoPickerHtml = renderToStaticMarkup(
			<InventoryViewMobileLayout
				items={[
					{
						id: "item-1",
						name: "Материал 1",
						category: "consumables",
						unit: "шт",
						stockQuantity: 10,
						criticalThreshold: 2,
						unitCostKopecks: 10000,
						unitCostRub: 100,
					},
					{
						id: "item-2",
						name: "Материал 2",
						category: "consumables",
						unit: "шт",
						stockQuantity: 5,
						criticalThreshold: 2,
						unitCostKopecks: 20000,
						unitCostRub: 200,
					},
				]}
				organizationId="org-test"
				searchQuery=""
				setSearchQuery={() => {}}
				selectedCategory="all"
				setSelectedCategory={() => {}}
				openEditModal={() => {}}
				openAddModal={() => {}}
				setIsInboundInvoiceModalOpen={() => {}}
				setIsAcceptanceWaybillsOpen={() => {}}
				fetchItems={() => {}}
				getHeaders={() => ({})}
				showModal={false}
				setShowModal={() => {}}
				editingItem={null}
				formData={{
					name: "",
					category: "consumables",
					stockQuantity: "0",
					criticalThreshold: "5",
					unit: "шт",
					sku: "",
					barcode: "",
					lotNumber: "",
					expirationDate: "",
				}}
				setFormData={() => {}}
				handleSaveItem={async () => {}}
				isSavingItem={false}
				confirmDialog={null}
				setConfirmDialog={() => {}}
				auditInitialDoc={{
					id: "audit-1",
					number: "1",
					createdAt: "2026-12-01T00:00:00.000Z",
					status: "draft",
					items: [],
				}}
				isStornoPickerOpen={true}
				setIsStornoPickerOpen={() => {}}
				adjustingItem={null}
				setAdjustingItem={() => {}}
				adjustType="storno"
				setAdjustType={() => {}}
				adjustAmount=""
				setAdjustAmount={() => {}}
				handleAdjustStock={async () => {}}
				isAdjustingStock={false}
			/>,
		);
		assert.equal(stornoPickerHtml.includes('data-testid="inventory-stock-adjust-modal"'), false, "Must NOT auto-open adjust modal with items[0]");
	});
});
