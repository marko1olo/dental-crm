import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CuratorStageStats } from "@dental/shared";
import { MarketingCampaignLaunchControls } from "../components/marketing/MarketingCampaignLaunchControls";
import { CuratorFunnelStageCard } from "../components/analytics/curatorModules/CuratorFunnelStageCard";
import { formatRublesClean } from "../components/analytics/executiveTypes";
import { QuickCreatePresets } from "../components/billing/invoices/QuickCreatePresets";
import { QuickExpenseModal } from "../components/finance/QuickExpenseModal";
import { CashFlowFormInputs } from "../components/finance/cashFlowModalModules/CashFlowFormInputs";
import { RefundItemsSelectionTable } from "../components/finance/refunds/refundServiceModalModules/RefundItemsSelectionTable";
import { HygieneStudioProtocolSection } from "../components/hygiene/HygieneStudioProtocolSection";
import { CLEANING_PROTOCOLS } from "../components/hygiene/hygieneCatalogData";
import { DentalLabKanbanCard } from "../components/lab/DentalLabKanbanCard";
import { DentalLabPriceMatrixModal } from "../components/lab/DentalLabPriceMatrixModal";
import { createDentalLabOrder } from "../components/lab/dentalLabWorkflowEngine";
import {
	buildAndSortNotifications,
	PatientNotificationCenter,
} from "../components/notifications/PatientNotificationCenter";
import { FamilyDepositPresetTiles } from "../components/patients/family/familyWalletModal/FamilyDepositPresetTiles";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import {
	formatMajorDisplayMoney,
	formatMajorStringDisplayMoney,
	formatMinorDisplayMoney,
} from "../i18n/formatDisplayMoney";
import { InvoicesSecondaryModals } from "../components/billing/invoices/InvoicesSecondaryModals";
import { DoctorWalletOverlayModal } from "../components/finance/doctorPayoutWallet/DoctorWalletOverlayModal";
import { LabTrackingDrawer } from "../components/lab/LabTrackingDrawer";
import { useSbpPolling } from "../components/billing/sbp/useSbpPolling";

const noop = () => {};

const SAMPLE_CURATOR_STAGE: CuratorStageStats = {
	stage: "proposed",
	title: "План предложен",
	count: 3,
	totalRub: 12345.5,
	conversionFromPreviousPercent: 60,
	avgDaysInStage: 2,
};

const SAMPLE_LAB_ORDER = createDentalLabOrder({
	patientId: "pat-465",
	doctorId: "doc-465",
	orderNumber: "ЗТЛ-465",
	patientName: "Тестов Пациент",
	doctorName: "Врач Тест",
	labName: "ЗТЛ Тест",
	workTypeId: "crown_emax",
	selectedTeeth: [26],
	shadeCode: "A2",
	expectedLabDate: "2026-12-20",
	pricePerUnitRub: 1500.5,
	costPerUnitRub: 500.25,
	doctorPercent: 20,
	initialStatus: "sent_to_lab",
});

const SAMPLE_WARRANTY_ORDER = createDentalLabOrder({
	patientId: "pat-465-w",
	doctorId: "doc-465",
	orderNumber: "ЗТЛ-465-W",
	originalOrderNumber: "ЗТЛ-100",
	patientName: "Гарантия Пациент",
	doctorName: "Врач Тест",
	labName: "ЗТЛ Тест",
	workTypeId: "crown_emax",
	selectedTeeth: [16],
	shadeCode: "A2",
	expectedLabDate: "2026-12-20",
	pricePerUnitRub: 0,
	costPerUnitRub: 0,
	isWarrantyRework: true,
	initialStatus: "warranty_rework",
});

describe("Batch465 — Multi-currency money.ts sweep (RUB 2-dec, KWD 3-dec, JPY 0-dec, UZS 0-dec)", () => {
	it("1. formatDisplayMoney helpers enforce exact minor units across RUB/KWD/JPY/UZS without leaking ₽", () => {
		assert.equal(formatMajorDisplayMoney(1234.5, { currencyCode: "RUB", locale: "ru-RU" }), "1\u00a0234,50\u00a0₽");
		assert.equal(formatMajorDisplayMoney(12.345, { currencyCode: "KWD", locale: "en-KW" }), "KWD\u00a012.345");
		assert.equal(formatMajorDisplayMoney(1500, { currencyCode: "JPY", locale: "ja-JP" }), "￥1,500");
		assert.equal(formatMajorDisplayMoney(15000, { currencyCode: "UZS", locale: "uz-Latn-UZ" }).includes("₽"), false);
		assert.equal(formatMajorDisplayMoney(15000, { currencyCode: "UZS", locale: "uz-Latn-UZ" }).includes(".00"), false);

		assert.equal(formatMinorDisplayMoney(12345n, { currencyCode: "KWD", locale: "en-KW" }), "KWD\u00a012.345");
		assert.equal(formatMinorDisplayMoney(1500n, { currencyCode: "JPY", locale: "ja-JP" }), "￥1,500");
		assert.equal(formatMinorDisplayMoney(123456n, { currencyCode: "RUB", locale: "ru-RU" }), "1\u00a0234,56\u00a0₽");

		assert.equal(formatMajorStringDisplayMoney("1 200", { currencyCode: "RUB", locale: "ru-RU" }), "1\u00a0200,00\u00a0₽");
		assert.equal(formatMajorStringDisplayMoney("12.345", { currencyCode: "KWD", locale: "en-KW" }), "KWD\u00a012.345");
		assert.equal(formatMajorStringDisplayMoney("1 500 ₽", { currencyCode: "JPY", locale: "ja-JP" }), "￥1,500");
		assert.equal(formatMajorStringDisplayMoney("по тарифу", { currencyCode: "KWD", locale: "en-KW" }), "по тарифу");
		assert.equal(formatMajorStringDisplayMoney("12.345", { currencyCode: "RUB", locale: "ru-RU" }), "12,35\u00a0₽");
	});

	it("2. MarketingCampaignLaunchControls formats budget & channelRate in RUB/KWD/JPY without .toFixed(2) ₽", () => {
		const ruHtml = renderToStaticMarkup(
			React.createElement(MarketingCampaignLaunchControls, {
				consentOnly: true,
				onChangeConsentOnly: noop,
				estimatedCostRub: "1 200",
				activeSegmentCount: 120,
				channelRateRub: 10.5,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(ruHtml.includes("1\u00a0200,00\u00a0₽"));
		assert.ok(ruHtml.includes("10,50\u00a0₽"));

		const kwdHtml = renderToStaticMarkup(
			React.createElement(MarketingCampaignLaunchControls, {
				consentOnly: true,
				onChangeConsentOnly: noop,
				estimatedCostRub: "12.345",
				activeSegmentCount: 10,
				channelRateRub: 1.235,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(kwdHtml.includes("12.345"));
		assert.ok(kwdHtml.includes("1.235"));
		assert.equal(kwdHtml.includes("₽"), false, "KWD launch controls must not leak ₽");

		const jpyHtml = renderToStaticMarkup(
			React.createElement(MarketingCampaignLaunchControls, {
				consentOnly: true,
				onChangeConsentOnly: noop,
				estimatedCostRub: "1500",
				activeSegmentCount: 10,
				channelRateRub: 150,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(jpyHtml.includes("1,500"));
		assert.ok(jpyHtml.includes("150"));
		assert.equal(jpyHtml.includes("150.00"), false, "JPY must not emit 2 decimal places");
		assert.equal(jpyHtml.includes("₽"), false, "JPY launch controls must not leak ₽");
	});

	it("3. Analytics & Billing components format RUB/KWD/JPY cleanly with zero ₽ leaks on non-RUB", () => {
		const curatorKwd = renderToStaticMarkup(
			React.createElement(CuratorFunnelStageCard, {
				stageItem: { ...SAMPLE_CURATOR_STAGE, totalRub: 12.345 },
				index: 0,
				isSelected: false,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(curatorKwd.includes("12.345"));
		assert.equal(curatorKwd.includes("₽"), false);

		const curatorRu = renderToStaticMarkup(
			React.createElement(CuratorFunnelStageCard, {
				stageItem: SAMPLE_CURATOR_STAGE,
				index: 0,
				isSelected: false,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(curatorRu.includes("12\u00a0345,50\u00a0₽"));

		assert.equal(formatRublesClean(1500, { currencyCode: "RUB", locale: "ru-RU" }), "1\u00a0500\u00a0₽");
		assert.equal(formatRublesClean(12.345, { currencyCode: "KWD", locale: "en-KW" }), "KWD\u00a012.345");
		assert.equal(formatRublesClean(1500, { currencyCode: "JPY", locale: "ja-JP" }), "￥1,500");

		const presetsJpy = renderToStaticMarkup(
			React.createElement(QuickCreatePresets, {
				onSelectPreset: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.equal(presetsJpy.includes("₽"), false, "JPY QuickCreatePresets must not leak ₽");
		assert.equal(presetsJpy.includes(".00"), false, "JPY QuickCreatePresets must stay 0-decimal");

		const presetsKwd = renderToStaticMarkup(
			React.createElement(QuickCreatePresets, {
				onSelectPreset: noop,
				catalogServices: [{ code804n: "A16.07.051", name: "Профгигиена GBT", priceRub: 12.345 }],
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(presetsKwd.includes("12.345"));
		assert.equal(presetsKwd.includes("₽"), false, "KWD QuickCreatePresets must not leak ₽");
	});

	it("4. Finance components (QuickExpense, CashFlowFormInputs, RefundItems) render KWD/JPY/RUB cleanly", () => {
		const expenseKwd = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} },
				React.createElement(QuickExpenseModal, {
					isOpen: true,
					onClose: noop,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.ok(expenseKwd.includes("KWD"));
		assert.equal(expenseKwd.includes("₽"), false, "KWD QuickExpenseModal must not leak ₽");

		const cashFlowJpy = renderToStaticMarkup(
			React.createElement(CashFlowFormInputs, {
				cashFlowMode: "transfer",
				cashFlowAmount: "",
				setCashFlowAmount: noop,
				cashInDrawerRub: 15000,
				cashFlowBasis: "",
				setCashFlowBasis: noop,
				cashFlowPerson: "",
				setCashFlowPerson: noop,
				cashBoxes: [{ id: "cb1", name: "Main", type: "main", balanceRub: 1500 }],
				fromCashBoxId: "cb1",
				toCashBoxId: "cb1",
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(cashFlowJpy.includes("1,500"));
		assert.equal(cashFlowJpy.includes("₽"), false, "JPY CashFlowFormInputs must not leak ₽");
		assert.equal(cashFlowJpy.includes(".00"), false, "JPY CashFlowFormInputs must stay 0-decimal");

		const refundKwd = renderToStaticMarkup(
			React.createElement(RefundItemsSelectionTable, {
				rawServices: [
					{
						id: "srv-1",
						name: "Crown",
						priceRub: 12.345,
						materialCostRub: 2.345,
						quantity: 1,
						commissionPct: 25,
					},
				],
				selectedItemIds: new Set(["srv-1"]),
				toggleSelectItem: noop,
				doctorCommissionPct: 25,
				doctorName: "Doctor",
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(refundKwd.includes("12.345"));
		assert.ok(refundKwd.includes("2.500"));
		assert.equal(refundKwd.includes("₽"), false, "KWD RefundItemsSelectionTable must not leak ₽");

		const refundRu = renderToStaticMarkup(
			React.createElement(RefundItemsSelectionTable, {
				rawServices: [
					{
						id: "srv-2",
						name: "Пломба",
						priceRub: 1500.5,
						materialCostRub: 500.5,
						quantity: 1,
						commissionPct: 25,
					},
				],
				selectedItemIds: new Set(["srv-2"]),
				toggleSelectItem: noop,
				doctorCommissionPct: 25,
				doctorName: "Врач",
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(refundRu.includes("1\u00a0500,50\u00a0₽"));
		assert.ok(refundRu.includes("250,00\u00a0₽"));
	});

	it("5. Hygiene, Lab, Notifications & FamilyDeposit components respect RUB/KWD/JPY with 0 ₽ leaks on non-RUB", () => {
		const hygieneProto = CLEANING_PROTOCOLS[0];
		assert.ok(hygieneProto);
		const hygieneJpy = renderToStaticMarkup(
			React.createElement(HygieneStudioProtocolSection, {
				selectedProtocol: hygieneProto,
				setSelectedProtocol: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.equal(hygieneJpy.includes("₽"), false, "JPY HygieneStudioProtocolSection must not leak ₽");
		assert.equal(hygieneJpy.includes(".00"), false);

		const labCardKwd = renderToStaticMarkup(
			React.createElement(DentalLabKanbanCard, {
				order: SAMPLE_LAB_ORDER,
				columnId: "sent_to_lab",
				isMenuOpen: false,
				onToggleMenu: noop,
				onCloseMenu: noop,
				onInspectOrder: noop,
				onAdvanceStage: noop,
				onPrintBlank: noop,
				onAttachBitePhoto: noop,
				onTechnicianComment: noop,
				onRepeatFitting: noop,
				onRequestWarrantyRework: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(labCardKwd.includes("1,500.500"));
		assert.ok(labCardKwd.includes("500.250"));
		assert.equal(labCardKwd.includes("₽"), false, "KWD DentalLabKanbanCard must not leak ₽");

		const warrantyJpy = renderToStaticMarkup(
			React.createElement(DentalLabKanbanCard, {
				order: SAMPLE_WARRANTY_ORDER,
				columnId: "in_progress",
				isMenuOpen: false,
				onToggleMenu: noop,
				onCloseMenu: noop,
				onInspectOrder: noop,
				onAdvanceStage: noop,
				onPrintBlank: noop,
				onAttachBitePhoto: noop,
				onTechnicianComment: noop,
				onRepeatFitting: noop,
				onRequestWarrantyRework: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.equal(warrantyJpy.includes("₽"), false, "JPY warranty card must not leak ₽");
		assert.ok(warrantyJpy.includes("0 (Гарантия)") || warrantyJpy.includes("￥0 (Гарантия)"));

		const matrixJpy = renderToStaticMarkup(
			React.createElement(DentalLabPriceMatrixModal, {
				isOpen: true,
				onClose: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.equal(matrixJpy.includes("₽"), false, "JPY DentalLabPriceMatrixModal must not leak ₽");
		assert.equal(matrixJpy.includes(".00"), false);

		const debtKwd = buildAndSortNotifications({
			patients: [{ id: "p-kwd", fullName: "Ali", balanceRub: -12.345, updatedAt: "2026-12-30T10:00:00Z" }],
			readIds: new Set(),
			currencyCode: "KWD",
			locale: "en-KW",
		});
		assert.equal(debtKwd.length, 1);
		assert.ok(debtKwd[0]?.description.includes("12.345"));
		assert.equal(debtKwd[0]?.description.includes("₽"), false, "KWD debt notification must not leak ₽");

		const notifJpy = renderToStaticMarkup(
			React.createElement(PatientNotificationCenter, {
				extraNotifications: [],
				patientReplyAlerts: [],
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.ok(notifJpy.includes('data-testid="patient-notification-center"'));

		const familyKwd = renderToStaticMarkup(
			React.createElement(FamilyDepositPresetTiles, {
				onSelectAmount: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.ok(familyKwd.includes("KWD"));
		assert.equal(familyKwd.includes("₽"), false, "KWD FamilyDepositPresetTiles must not leak ₽");

		const familyRu = renderToStaticMarkup(
			React.createElement(FamilyDepositPresetTiles, {
				onSelectAmount: noop,
				currencyCode: "RUB",
				locale: "ru-RU",
			}),
		);
		assert.ok(familyRu.includes("₽"));
	});

	it("6. Remaining modal/hook exports remain mountable with optional currencyCode/locale", () => {
		assert.equal(typeof useSbpPolling, "function");
		const closedSecondary = renderToStaticMarkup(
			React.createElement(InvoicesSecondaryModals, {
				clinicLegalName: "Clinic",
				currentDoctorName: "Doctor",
				receiptToPrint: null,
				setReceiptToPrint: noop,
				refundInvoice: null,
				setRefundInvoice: noop,
				bankInstallmentInvoice: null,
				setBankInstallmentInvoice: noop,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.equal(closedSecondary, "");

		const closedWallet = renderToStaticMarkup(
			React.createElement(DoctorWalletOverlayModal, {
				isOpen: false,
				onClose: noop,
				currencyCode: "JPY",
				locale: "ja-JP",
			}),
		);
		assert.equal(closedWallet, "");

		const closedDrawer = renderToStaticMarkup(
			React.createElement(LabTrackingDrawer, {
				isOpen: false,
				onClose: noop,
				order: null,
				patientDepositRub: 0,
				stageTotalRub: 0,
				stagePaidRub: 0,
				onStageUpdate: async () => undefined,
				currencyCode: "KWD",
				locale: "en-KW",
			}),
		);
		assert.equal(closedDrawer, "");
	});
});
