import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorldCurrencyCode } from "@dental/shared";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { createI18nStore } from "../i18n/i18nStore";
import { activeStaffUiLocaleState } from "../i18n/activeLocaleState";
import {
	formatMinorDisplayMoney,
	parseNonNegativeMajorDraft,
} from "../i18n/formatDisplayMoney";
import { InboundWaybillItemsTable } from "../components/inventory/InboundWaybillItemsTable";
import { InventoryItemFormModal } from "../components/inventory/InventoryItemFormModal";
import { WarehouseStockTable } from "../components/inventory/WarehouseStockTable";
import { MaterialBomsFormSelects } from "../components/inventory/bomModules/MaterialBomsFormSelects";
import { useMaterialBomsComputations } from "../components/inventory/bomModules/useMaterialBomsComputations";
import { validateDeductionBalances } from "../components/inventory/deductionModules/bomDeductionValidator";
import { ExpressWaybillFormBody } from "../components/inventory/waybillsTab/ExpressWaybillFormBody";
import { CorporateContractsPanel } from "../components/settings/CorporateContractsPanel";
import { StaffProfilePayrollSection } from "../components/settings/StaffProfilePayrollSection";
import { PieceRateDeductionInputs } from "../components/settings/owner/pieceRateModules/PieceRateDeductionInputs";
import { PieceRateCategoryRevenueInputs } from "../components/settings/owner/pieceRateModules/PieceRateCategoryRevenueInputs";
import { PieceRateSummaryCard } from "../components/settings/owner/pieceRateModules/PieceRateSummaryCard";
import { InsuranceContractModal } from "../components/settings/insurance/InsuranceContractModal";
import { InsuranceContractCard } from "../components/settings/insuranceModules/InsuranceContractCard";
import { InsuranceGuaranteeLettersList } from "../components/settings/insuranceModules/InsuranceGuaranteeLettersList";
import { MaterialDeductionRulesCard } from "../components/settings/commissionsModules/MaterialDeductionRulesCard";
import {
	formatEffectiveFrom,
	getStaffRoleBenchmarks,
	percentLabel,
	STAFF_ROLE_BENCHMARKS,
} from "../components/settings/commissionsModules/staffCommissionsTypes";
import {
	EXPRESS_LAB_PRESETS,
	CANONICAL_EXPRESS_LAB_PRESETS,
} from "../components/lab/orderEngine/labExpressPresetsData";
import { createDentalLabOrder } from "../components/lab/dentalLabWorkflowEngine";
import {
	exportDentalLabOrdersToCsv,
	generateDentalLabOrderA4PrintBlank,
} from "../components/lab/dentalLabWorkflowExport";
import { MobileLabOrderCard } from "../components/lab/mobile/MobileLabOrderCard";
import { LabOrderCardDetails } from "../components/lab/orderCardModules/LabOrderCardDetails";
import { DentalLabRegistryOrderCard } from "../components/lab/ordersView/DentalLabRegistryOrderCard";
import { LabOrdersTableRow } from "../components/lab/ordersView/LabOrdersTableRow";

const noop = () => undefined;

interface LocaleCase {
	readonly code: WorldCurrencyCode;
	readonly locale: "ru-RU" | "en-US" | "de-DE" | "kk-KZ" | "uz-Latn-UZ" | "ar-AE";
	readonly expectedInputMode: "numeric" | "decimal";
	readonly expectedStep: string;
	readonly expectedPlaceholder: string;
	readonly expectedSymbol: string;
}

const LOCALE_CASES: readonly LocaleCase[] = [
	{ code: "RUB", locale: "ru-RU", expectedInputMode: "decimal", expectedStep: "0.01", expectedPlaceholder: "0.00", expectedSymbol: "₽" },
	{ code: "KWD", locale: "ar-AE", expectedInputMode: "decimal", expectedStep: "0.001", expectedPlaceholder: "0.000", expectedSymbol: "KWD" },
	{ code: "JPY", locale: "en-US", expectedInputMode: "numeric", expectedStep: "1", expectedPlaceholder: "0", expectedSymbol: "¥" },
	{ code: "UZS", locale: "uz-Latn-UZ", expectedInputMode: "decimal", expectedStep: "0.01", expectedPlaceholder: "0", expectedSymbol: "сўм" },
	{ code: "KZT", locale: "kk-KZ", expectedInputMode: "decimal", expectedStep: "0.01", expectedPlaceholder: "0.00", expectedSymbol: "₸" },
];

function renderWithLocale(
	code: WorldCurrencyCode,
	locale: LocaleCase["locale"],
	element: React.ReactElement,
): string {
	const prevCode = activeStaffUiLocaleState.currencyCode;
	const prevLocale = activeStaffUiLocaleState.current;
	activeStaffUiLocaleState.currencyCode = code;
	activeStaffUiLocaleState.current = locale;
	const testStore = createI18nStore({
		staffUiLocale: locale,
		clinicDefaultLocale: locale,
		currencyCode: code,
	});
	try {
		return renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{
					store: testStore,
					syncDocumentDir: false,
					children: element,
				},
			),
		);
	} finally {
		activeStaffUiLocaleState.currencyCode = prevCode;
		activeStaffUiLocaleState.current = prevLocale;
	}
}

function withActiveLocale<T>(
	code: WorldCurrencyCode,
	locale: LocaleCase["locale"],
	fn: () => T,
): T {
	const prevCode = activeStaffUiLocaleState.currencyCode;
	const prevLocale = activeStaffUiLocaleState.current;
	activeStaffUiLocaleState.currencyCode = code;
	activeStaffUiLocaleState.current = locale;
	try {
		return fn();
	} finally {
		activeStaffUiLocaleState.currencyCode = prevCode;
		activeStaffUiLocaleState.current = prevLocale;
	}
}

describe("Batch521 — D-W3c Inventory / Lab / Settings Multi-Currency & Day-1 Purity (6G)", () => {
	it("1. parseNonNegativeMajorDraft respects currency minor digits and rejects garbage instead of silent 0", () => {
		assert.deepEqual(parseNonNegativeMajorDraft("12.345", "KWD"), {
			kind: "valid",
			minorUnits: 12345n,
			majorAmount: 12.345,
		});
		assert.equal(parseNonNegativeMajorDraft("12.345", "RUB").kind, "invalid");
		assert.deepEqual(parseNonNegativeMajorDraft("1500", "JPY"), {
			kind: "valid",
			minorUnits: 1500n,
			majorAmount: 1500,
		});
		assert.equal(parseNonNegativeMajorDraft("15.5", "JPY").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("abc", "KZT").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("-50", "UZS").kind, "invalid");
		assert.equal(parseNonNegativeMajorDraft("", "RUB").kind, "empty");
	});

	it("2. Inventory UI components adapt symbol/inputMode/display across RUB/KWD/JPY/UZS/KZT and never turn null price into 0", () => {
		const unpricedWaybillLines = [
			JSON.parse(
				'{"id":"line-null","name":"Материал без цены","quantity":2,"priceKopecks":0,"unit":"шт."}',
			),
		];
		for (const lc of LOCALE_CASES) {
			const waybillTableHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(InboundWaybillItemsTable, {
					lines: unpricedWaybillLines,
					inventoryItems: [],
					onAddLine: noop,
					onRemoveLine: noop,
					onUpdateLine: noop,
					currencyCode: lc.code,
					locale: lc.locale,
				}),
			);
			assert.ok(waybillTableHtml.includes(`inputMode="${lc.expectedInputMode}"`), `${lc.code} waybill inputMode`);
			assert.ok(waybillTableHtml.includes("—"), `${lc.code} waybill null price must show —`);
			if (lc.code !== "RUB") {
				assert.equal(waybillTableHtml.includes("₽"), false, `${lc.code} waybill leaked ₽`);
			}

			const itemModalHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(InventoryItemFormModal, {
					isOpen: true,
					onClose: noop,
					editingItem: null,
					formData: {
						name: "",
						threshold: "",
						unitCostRub: "",
						lotNumber: "",
						expirationDate: "",
						sku: "",
						barcode: "",
					},
					setFormData: noop,
					onSubmit: noop,
					isSaving: false,
					currencyCode: lc.code,
				}),
			);
			assert.ok(itemModalHtml.includes(`placeholder="${lc.expectedPlaceholder}"`), `${lc.code} item modal placeholder`);
			assert.ok(itemModalHtml.includes(`inputMode="${lc.expectedInputMode}"`), `${lc.code} item modal inputMode`);
			if (lc.code !== "RUB") {
				assert.equal(itemModalHtml.includes("₽"), false, `${lc.code} item modal leaked ₽`);
			}

			const stockHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(WarehouseStockTable, {
					items: [
						{
							id: "wh-null",
							name: "Без себестоимости",
							stockQuantity: 3,
							unitCostRub: null,
						},
						{
							id: "wh-bad",
							name: "Битая строка цены",
							stockQuantity: 2,
							unitCostRub: "abc",
						},
						{
							id: "wh-priced",
							name: "С ценой",
							stockQuantity: 2,
							unitCostRub: lc.code === "KWD" ? "12.345" : "500",
						},
					],
					currencyCode: lc.code,
					locale: lc.locale,
				}),
			);
			assert.ok(stockHtml.includes("—"), `${lc.code} stock null/bad price shows —`);
			if (lc.code !== "RUB") {
				assert.equal(stockHtml.includes("₽"), false, `${lc.code} stock leaked ₽`);
			}
			if (lc.code === "KWD") {
				assert.ok(stockHtml.includes("24.690") || stockHtml.includes("24.69"), `KWD stock total must reflect 2 × 12.345, got snippet`);
			}

			const selectsHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(MaterialBomsFormSelects, {
					modalState: {
						isOpen: true,
						mode: "create",
						serviceId: "",
						inventoryItemId: "",
						quantityToDeduct: "1",
						unit: "шт.",
						notes: "",
					},
					availableServices: [],
					warehouseItems: [
						{ id: "i-null", name: "Без цены", stockQuantity: 5, unitCostRub: null, unit: "шт." },
						{ id: "i-bad", name: "Битая цена", stockQuantity: 5, unitCostRub: "notnum", unit: "шт." },
						{ id: "i-ok", name: "С ценой", stockQuantity: 5, unitCostRub: "450", unit: "шт." },
					],
					onChangeModalState: noop,
					currencyCode: lc.code,
					locale: lc.locale,
				}),
			);
			assert.ok(selectsHtml.includes("Выберите материал на складе"));
			if (lc.code !== "RUB") {
				assert.equal(selectsHtml.includes("₽"), false, `${lc.code} BOM selects leaked ₽`);
			}

			const expressHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(ExpressWaybillFormBody, {
					supplierId: "",
					waybillNum: "",
					receiptDate: "2027-01-01",
					amountRub: "",
					onSupplierIdChange: noop,
					onWaybillNumChange: noop,
					onReceiptDateChange: noop,
					onAmountRubChange: noop,
					currencyCode: lc.code,
				}),
			);
			assert.ok(expressHtml.includes(`inputMode="${lc.expectedInputMode}"`), `${lc.code} express wb inputMode`);
			if (lc.code !== "RUB") {
				assert.equal(expressHtml.includes("₽"), false, `${lc.code} express wb leaked ₽`);
			}
		}
	});

	it("3. useMaterialBomsComputations & bomDeductionValidator never emit fake 0 ₽", () => {
		let unpricedStats: ReturnType<typeof useMaterialBomsComputations>["stats"] | null = null;
		const Probe: React.FC<{ currencyCode: WorldCurrencyCode; locale: LocaleCase["locale"]; unitCost: string | null }> = ({
			currencyCode,
			locale,
			unitCost,
		}) => {
			const res = useMaterialBomsComputations({
				rules: [
					{
						id: "r1",
						serviceId: "s1",
						serviceCode: "S1",
						serviceTitle: "Услуга",
						serviceCategory: "therapy",
						specialty: "therapist",
						inventoryItemId: "i1",
						itemName: "Материал",
						quantityToDeduct: "2",
						unit: "шт.",
						unitCostRub: unitCost,
						stockQuantity: "10",
					},
				],
				searchQuery: "",
				selectedCategory: "all",
				currencyCode,
				locale,
			});
			unpricedStats = res.stats;
			return null;
		};

		renderToStaticMarkup(React.createElement(Probe, { currencyCode: "RUB", locale: "ru-RU", unitCost: null }));
		assert.equal(unpricedStats!.avgCostFormatted, "Не задана");

		renderToStaticMarkup(React.createElement(Probe, { currencyCode: "KWD", locale: "en-US", unitCost: "12.345" }));
		assert.equal(unpricedStats!.avgCostFormatted.includes("₽"), false);
		assert.ok(unpricedStats!.avgCostFormatted.includes("24.69"));

		const noCostToast = validateDeductionBalances(
			[
				{
					inventoryItemId: "i1",
					itemName: "Материал",
					deductedQty: 1,
					remainingQty: 5,
					isOverdraft: false,
					unitCostPriceKopecks: 0,
				},
			],
			{ visitId: "v1" },
		);
		assert.equal(noCostToast.toastMessage.includes("0 ₽"), false);
		assert.ok(noCostToast.toastMessage.endsWith("списано со склада."));

		const kwdToast = validateDeductionBalances(
			[
				{
					inventoryItemId: "i1",
					itemName: "Материал",
					deductedQty: 1,
					remainingQty: 5,
					isOverdraft: false,
					unitCostPriceKopecks: 12345,
				},
			],
			{ visitId: "v2", totalCostPriceRub: "12.345 ₽", currencyCode: "KWD", locale: "en-US" },
		);
		assert.equal(kwdToast.toastMessage.includes("₽"), false);
		assert.ok(kwdToast.toastMessage.includes("12.345"));
	});

	it("4. Settings components (CorporateContractsPanel, PieceRate*, StaffProfilePayroll, Insurance*, Commissions) adapt currency & step", () => {
		const soloHidden = renderWithLocale(
			"RUB",
			"ru-RU",
			React.createElement(CorporateContractsPanel, {
				userRole: "owner",
				isSoloDoctor: true,
				skipInitialFetch: true,
			}),
		);
		assert.equal(soloHidden, "");

		const doctorHidden = renderWithLocale(
			"RUB",
			"ru-RU",
			React.createElement(CorporateContractsPanel, {
				userRole: "doctor",
				isSoloDoctor: false,
				skipInitialFetch: true,
			}),
		);
		assert.equal(doctorHidden, "");

		for (const lc of LOCALE_CASES) {
			const corpHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(CorporateContractsPanel, {
					userRole: "owner",
					isSoloDoctor: false,
					skipInitialFetch: true,
					currencyCode: lc.code,
					locale: lc.locale,
					initialContracts: [
						{
							id: "cc-1",
							organizationId: "org-1",
							companyName: "ООО Тест",
							companyInn: null,
							depositBalanceKopecks: "",
							defaultEmployeeLimitKopecks: null,
							defaultCopayCompanyBps: 5000,
							validFrom: "2027-01-01",
							validTo: "2027-12-31",
							isActive: true,
							members: [],
						},
						{
							id: "cc-2",
							organizationId: "org-1",
							companyName: "ООО Сумма",
							companyInn: null,
							depositBalanceKopecks: "12345",
							defaultEmployeeLimitKopecks: null,
							defaultCopayCompanyBps: 5000,
							validFrom: "2027-01-01",
							validTo: "2027-12-31",
							isActive: true,
							members: [],
						},
					],
				}),
			);
			assert.ok(corpHtml.includes("—"), `${lc.code} corporate null deposit must render —`);
			assert.ok(corpHtml.includes(`inputMode="${lc.expectedInputMode}"`), `${lc.code} corporate inputMode`);
			if (lc.code !== "RUB") {
				assert.equal(corpHtml.includes("₽"), false, `${lc.code} corporate panel leaked ₽`);
			}

			const deductionHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(PieceRateDeductionInputs, {
					labCostRub: 100,
					setLabCostRub: noop,
					labDeductionPct: 100,
					setLabDeductionPct: noop,
					materialCostRub: 50,
					setMaterialCostRub: noop,
					materialDeductionPct: 0,
					setMaterialDeductionPct: noop,
					baseSalaryRub: 0,
					setBaseSalaryRub: noop,
					currencyCode: lc.code,
				}),
			);
			assert.ok(deductionHtml.includes(`placeholder="${lc.expectedPlaceholder}"`), `${lc.code} PieceRateDeductionInputs placeholder`);
			assert.ok(deductionHtml.includes(`inputMode="${lc.expectedInputMode}"`), `${lc.code} PieceRateDeductionInputs inputMode`);
			if (lc.code !== "RUB") {
				assert.equal(deductionHtml.includes("₽"), false, `${lc.code} PieceRateDeductionInputs leaked ₽`);
			}

			const revenueHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(PieceRateCategoryRevenueInputs, {
					therapyRub: 1000,
					setTherapyRub: noop,
					therapyRatePct: 25,
					setTherapyRatePct: noop,
					orthopedicsRub: 500,
					setOrthopedicsRub: noop,
					orthopedicsRatePct: 20,
					setOrthopedicsRatePct: noop,
					surgeryRub: 200,
					setSurgeryRub: noop,
					surgeryRatePct: 25,
					setSurgeryRatePct: noop,
					hygieneRub: 100,
					setHygieneRub: noop,
					hygieneRatePct: 30,
					setHygieneRatePct: noop,
					currencyCode: lc.code,
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(revenueHtml.includes("₽"), false, `${lc.code} PieceRateCategoryRevenueInputs leaked ₽`);
			}

			const summaryHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(PieceRateSummaryCard, {
					currencyCode: lc.code,
					locale: lc.locale,
					calculation: {
						totalRevenueKopecks: 12345,
						accruedTherapyKopecks: 1000,
						accruedOrthopedicsKopecks: 0,
						accruedSurgeryKopecks: 0,
						accruedHygieneKopecks: 0,
						grossAccruedCommissionKopecks: 1000,
						withheldLabKopecks: 0,
						withheldMaterialKopecks: 0,
						baseShiftSalaryKopecks: 0,
						netPayoutKopecks: 1000,
						clinicMarginPct: 91.9,
					},
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(summaryHtml.includes("₽"), false, `${lc.code} PieceRateSummaryCard leaked ₽`);
			}

			const payrollHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(StaffProfilePayrollSection, {
					role: "doctor",
					setRole: noop,
					specialties: [],
					handleSpecialtyToggle: noop,
					clinicsList: [],
					assignedBranches: [],
					handleBranchToggle: noop,
					chairsList: [],
					assignedChairIds: [],
					handleChairToggle: noop,
					priceCategory: "standard",
					setPriceCategory: noop,
					baseSalaryRub: 0,
					setBaseSalaryRub: noop,
					commissionPct: 25,
					setCommissionPct: noop,
					materialCostDeductionPct: 0,
					setMaterialCostDeductionPct: noop,
					labCostDeductionPct: 0,
					setLabCostDeductionPct: noop,
					activeTabMobile: "payroll",
					currencyCode: lc.code,
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(payrollHtml.includes("₽"), false, `${lc.code} StaffProfilePayrollSection leaked ₽`);
			}

			const modalHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(InsuranceContractModal, {
					isOpen: true,
					isSaving: false,
					editingContract: null,
					formData: {
						companyName: "",
						policyNumberMask: "",
						coverageTherapyPct: "100",
						coverageSurgeryPct: "100",
						coverageOrthoPct: "50",
						coverageHygienePct: "100",
						annualLimitRub: "",
						patientFranchisePct: "0",
						requiresGuaranteeLetter: true,
					},
					setFormData: noop,
					onClose: noop,
					onSave: noop,
					currencyCode: lc.code,
				}),
			);
			assert.ok(modalHtml.includes(`step="${lc.expectedStep}"`), `${lc.code} InsuranceContractModal step`);
			if (lc.code !== "RUB") {
				assert.equal(modalHtml.includes("₽"), false, `${lc.code} InsuranceContractModal leaked ₽`);
			}

			const cardHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(InsuranceContractCard, {
					contract: {
						id: "ic-1",
						companyName: "Test",
						coverageTherapyPct: 100,
						coverageSurgeryPct: 100,
						coverageOrthoPct: 50,
						coverageHygienePct: 100,
						annualLimitRub: 50000,
						isActive: true,
						createdAt: "2027-01-01T00:00:00.000Z",
					},
					guaranteeLetters: [],
					onEdit: noop,
					onDeactivate: noop,
					currencyCode: lc.code,
					locale: lc.locale,
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(cardHtml.includes("₽"), false, `${lc.code} InsuranceContractCard leaked ₽`);
			}

			const lettersHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(InsuranceGuaranteeLettersList, {
					letters: [
						{
							id: "gl-1",
							patientId: "p1",
							patientFullName: "Пациент",
							policyNumber: "POL-1",
							insurerName: "Ins",
							letterNumber: "L-1",
							validFrom: "2027-01-01",
							validUntil: "2027-12-31",
							maxCoverageRub: 50000,
							usedAmountRub: 10000,
							franchisePct: 0,
							status: "active",
						},
					],
					currencyCode: lc.code,
					locale: lc.locale,
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(lettersHtml.includes("₽"), false, `${lc.code} InsuranceGuaranteeLettersList leaked ₽`);
			}

			const rulesCardHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(MaterialDeductionRulesCard, {
					currencyCode: lc.code,
					locale: lc.locale,
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(rulesCardHtml.includes("₽"), false, `${lc.code} MaterialDeductionRulesCard leaked ₽`);
			}

			const dynamicBenchmarks = getStaffRoleBenchmarks(lc.code, lc.locale);
			for (const b of dynamicBenchmarks) {
				if (lc.code !== "RUB") {
					assert.equal(b.typicalRate.includes("₽"), false, `${lc.code} benchmark leaked ₽: ${b.typicalRate}`);
				}
			}
			for (const b of STAFF_ROLE_BENCHMARKS) {
				assert.equal(b.typicalRate.includes("₽"), false, `static benchmark leaked ₽: ${b.typicalRate}`);
			}
		}

		assert.equal(percentLabel(25.5, "en-US"), "25.5 %");
		assert.equal(formatEffectiveFrom("2027-01-15T00:00:00.000Z", "en-US").includes("January"), true);
	});

	it("5. labExpressPresetsData has zero phantom Day-1 prices and zero hardcoded ₽ across all presets", () => {
		assert.ok(CANONICAL_EXPRESS_LAB_PRESETS.length >= 4);
		for (const p of EXPRESS_LAB_PRESETS) {
			assert.equal(p.title.includes("₽"), false, `Preset title leaked ₽: ${p.id}`);
			assert.equal(p.shortDesc.includes("₽"), false, `Preset shortDesc leaked ₽: ${p.id}`);
			assert.equal(p.badge.includes("₽"), false, `Preset badge leaked ₽: ${p.id}`);
			if (p.id === "warranty_rework_free") {
				assert.equal(p.priceRub, 0);
				assert.equal(p.labCostRub, 0);
				assert.equal(p.patientPriceKopecks, 0);
				assert.equal(p.labCostKopecks, 0);
			} else {
				assert.equal(p.priceRub, null, `Preset ${p.id} has phantom priceRub`);
				assert.equal(p.labCostRub, null, `Preset ${p.id} has phantom labCostRub`);
				assert.equal(p.patientPriceRub, null, `Preset ${p.id} has phantom patientPriceRub`);
				assert.equal(p.patientPriceKopecks, null, `Preset ${p.id} has phantom patientPriceKopecks`);
				assert.equal(p.labCostKopecks, null, `Preset ${p.id} has phantom labCostKopecks`);
			}
		}
	});

	it("6. dentalLabWorkflowExport & lab UI cards respect non-RUB currencies and null prices", () => {
		const order = createDentalLabOrder({
			patientId: "pat-1",
			patientName: "Тест Пациент",
			doctorId: "doc-1",
			doctorName: "Врач Тест",
			clinicName: "Clinic",
			labName: "Lab",
			workTypeId: "crown_emax",
			selectedTeeth: [11],
			shadeCode: "A2",
			pricePerUnitRub: 240,
			costPerUnitRub: 80,
			isWarrantyRework: true,
			initialStatus: "warranty_rework",
		});

		for (const lc of LOCALE_CASES) {
			const html = generateDentalLabOrderA4PrintBlank(order, {
				currencyCode: lc.code,
				locale: lc.locale,
			});
			const csv = exportDentalLabOrdersToCsv([order], {
				currencyCode: lc.code,
				locale: lc.locale,
			});
			assert.ok(csv.includes(`Стоимость пациента (${lc.code})`), `${lc.code} CSV header`);
			assert.equal(csv.includes("(руб)"), false, `${lc.code} CSV leaked (руб)`);
			if (lc.code !== "RUB") {
				assert.equal(html.includes("₽"), false, `${lc.code} A4 blank leaked ₽`);
			}

			const mobileCardHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(MobileLabOrderCard, {
					order: { id: "o-1", patientId: "p-1", patientName: "Пациент", status: "in_progress", priceRub: null },
					onSelect: noop,
				}),
			);
			assert.ok(mobileCardHtml.includes("—"), `${lc.code} MobileLabOrderCard null price shows —`);
			if (lc.code !== "RUB") {
				assert.equal(mobileCardHtml.includes("₽"), false, `${lc.code} MobileLabOrderCard leaked ₽`);
			}

			const detailsHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(LabOrderCardDetails, {
					order: { id: "o-2", patientId: "p-1", patientName: "Пациент", isWarrantyRework: true, priceRub: null },
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(detailsHtml.includes("₽"), false, `${lc.code} LabOrderCardDetails leaked ₽`);
			}

			const registryHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(DentalLabRegistryOrderCard, {
					ord: {
						id: "o-3",
						orderNumber: "L-3",
						patientName: "Пациент",
						laboratoryName: "Lab",
						materialId: "zirconia_multilayer",
						shadeCode: "A2",
						stage: "in_production",
						teeth: [11],
						dueDate: "2027-02-01",
						labCostKopecks: 12345,
						isWarranty: true,
					},
					onMarkInClinic: noop,
					onCallPatient: noop,
					onPrintOrder: noop,
					onAdvanceStage: noop,
				}),
			);
			if (lc.code !== "RUB") {
				assert.equal(registryHtml.includes("₽"), false, `${lc.code} DentalLabRegistryOrderCard leaked ₽`);
			}

			const rowHtml = renderWithLocale(
				lc.code,
				lc.locale,
				React.createElement(
					"table",
					null,
					React.createElement(
						"tbody",
						null,
						React.createElement(LabOrdersTableRow, {
							order: { id: "o-4", patientId: "p-1", patientName: "Пациент", priceRub: 123.45, status: "in_progress" },
							openMenuOrderId: null,
							setOpenMenuOrderId: noop,
							onSelectTimelineOrder: noop,
							onOpenReadyInClinicPrompt: noop,
							onOpenPrintOrder: noop,
							onOpenTracking: noop,
							onView3DScan: noop,
							getStatusBadge: () => "В работе",
							onPayFromCashbox: noop,
							onMarkInstalled: noop,
							onAttach3DScan: noop,
							onAttachBitePhoto: noop,
							onTechnicianComment: noop,
							onOpenPrintOrder: noop,
							onRepeatFitting: noop,
							onReclamation: noop,
							onOpenEditOrder: noop,
							copyPortalLink: noop,
						}),
					),
				),
			);
			if (lc.code !== "RUB") {
				assert.equal(rowHtml.includes("₽"), false, `${lc.code} LabOrdersTableRow leaked ₽`);
			}
		}

		const kwdZero = withActiveLocale("KWD", "en-US", () =>
			formatMinorDisplayMoney(0n, { currencyCode: "KWD", locale: "en-US", trimWholeFraction: true }),
		);
		assert.equal(kwdZero.includes("₽"), false);
	});
});
