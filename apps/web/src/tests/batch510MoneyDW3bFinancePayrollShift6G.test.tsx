import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RU_MONEY_MINUS, toExactKopecks, type WorldCurrencyCode } from "@dental/shared";
import { onClinicEvent } from "../lib/clinicEventBus";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { createI18nStore } from "../i18n/i18nStore";
import { generateCompletedActAndWarrantyHtml } from "../components/finance/invoiceEngineModules/invoiceHtmlTemplates";
import { CashReceiptPrintModal } from "../components/finance/CashReceiptPrintModal";
import { ServiceReceiptPrintDocument } from "../components/finance/ServiceReceiptPrintDocument";
import { CashReceiptModalHeader } from "../components/finance/cashReceiptPrintModules/CashReceiptModalHeader";
import { ReceiptPrintFiscalFooter } from "../components/finance/receiptPrintModules/ReceiptPrintFiscalFooter";
import {
	useCashFlowLogic,
	validateAndFormatCashFlowAmount,
} from "../components/finance/cashFlowModalModules/useCashFlowLogic";
import {
	PnlActionFooter,
	formatReconciliationDiscrepancyMessage,
} from "../components/finance/pnl/dashboardModules/PnlActionFooter";
import type { FiscalReceipt54FzResult } from "../components/finance/fiscalReceiptEngine";
import { DoctorPayrollStudioModal } from "../components/payroll/DoctorPayrollStudioModal";
import { DoctorPayrollTabPanel } from "../components/payroll/DoctorPayrollTabPanel";
import { localDayKey } from "../components/finance/cashDaySummary";
import {
	CANONICAL_DEMO_ORDERS,
	CANONICAL_PAYROLL_DOCTORS,
	getQuickPeriodDates,
} from "../components/payroll/payrollCatalogData";
import {
	exportAcquiringReconciliationToCsv,
	generateAcquiringReconciliationPrintHtml,
	reconcileAcquiringWithKkt,
} from "../components/shift/acquiringReconciliation";
import { CashShiftRevenueAndCashPanel } from "../components/shift/cashShiftClosing/CashShiftRevenueAndCashPanel";
import { PaymentSagaAndMarkingPanel } from "../components/shift/cashShiftClosing/PaymentSagaAndMarkingPanel";
import { DoctorShiftCloseReconciliationCard } from "../components/shift/doctorShiftClose/DoctorShiftCloseReconciliationCard";
import { DoctorShiftCompensationInputs } from "../components/shift/doctorShiftClose/DoctorShiftCompensationInputs";
import { ShiftDrawerActions } from "../components/shift/studio/ShiftDrawerActions";

const CURRENCIES: readonly {
	readonly code: WorldCurrencyCode;
	readonly locale: string;
	readonly symbol: string;
	readonly step: string;
	readonly placeholder: string;
	readonly inputMode: string;
}[] = [
	{ code: "RUB", locale: "ru-RU", symbol: "₽", step: "0.01", placeholder: "0.00", inputMode: "decimal" },
	{ code: "KZT", locale: "kk-KZ", symbol: "₸", step: "0.01", placeholder: "0.00", inputMode: "decimal" },
	{ code: "AED", locale: "en-AE", symbol: "AED", step: "0.01", placeholder: "0.00", inputMode: "decimal" },
	{ code: "USD", locale: "en-US", symbol: "$", step: "0.01", placeholder: "0.00", inputMode: "decimal" },
	{ code: "EUR", locale: "de-DE", symbol: "€", step: "0.01", placeholder: "0.00", inputMode: "decimal" },
	{ code: "KWD", locale: "en-KW", symbol: "KWD", step: "0.001", placeholder: "0.000", inputMode: "decimal" },
	{ code: "JPY", locale: "ja-JP", symbol: "¥", step: "1", placeholder: "0", inputMode: "numeric" },
	{ code: "UZS", locale: "uz-Latn-UZ", symbol: "сўм", step: "0.01", placeholder: "0", inputMode: "decimal" },
];

const ZERO_RECEIPT: FiscalReceipt54FzResult = {
	receiptNumber: "АКТ-ГАР-510",
	receiptDateIso: "2027-01-01T10:00:00.000Z",
	receiptDateRu: "01.01.2027",
	fnSerial: "",
	fiscalDocumentNumber: "",
	fiscalSign: "",
	shiftNumber: 1,
	cashierFullName: "",
	clinicLegalName: "Клиника Тест",
	clinicInn: "7701234567",
	clinicAddress: "ул. Примерная, 1",
	taxationSystem: "usn_income",
	taxationSystemName: "УСН",
	customerContact: "",
	patientName: "Тестов А.",
	patientId: "pat-510",
	items: [],
	payments: {
		cashRub: 0,
		cashKopecks: toExactKopecks(0),
		receivedCashRub: 0,
		receivedCashKopecks: toExactKopecks(0),
		changeRub: 0,
		changeKopecks: toExactKopecks(0),
		isCashShortage: false,
		cashShortageRub: 0,
		cardRub: 0,
		cardKopecks: toExactKopecks(0),
		sbpRub: 0,
		sbpKopecks: toExactKopecks(0),
		depositRub: 0,
		depositKopecks: toExactKopecks(0),
		advanceOffsetRub: 0,
		advanceOffsetKopecks: toExactKopecks(0),
		familyWalletRub: 0,
		familyWalletKopecks: toExactKopecks(0),
		certificateRub: 0,
		certificateKopecks: toExactKopecks(0),
		insuranceRub: 0,
		insuranceKopecks: toExactKopecks(0),
		patientCoPayRub: 0,
		patientCoPayKopecks: toExactKopecks(0),
		totalRub: 0,
		totalKopecks: toExactKopecks(0),
		allocatedKopecks: toExactKopecks(0),
		remainingKopecks: toExactKopecks(0),
		isFullyAllocated: true,
		isOverallocated: false,
	},
	totalRub: 0,
	totalKopecks: toExactKopecks(0),
	grossRub: 0,
	grossKopecks: toExactKopecks(0),
	taxRateKopecks: toExactKopecks(0),
	taxDeductionCategory: "1",
	ofdUrl: "",
	operationType: "income",
	operationTypeName: "Приход",
	isWarrantyZeroAct: true,
};

function normSpaces(str: string): string {
	return str.replace(/[\u00a0\u202f]/g, " ");
}

function captureHook<T>(hookFn: () => T): T {
	let captured: T | undefined;
	const Harness: React.FC = () => {
		captured = hookFn();
		return null;
	};
	renderToStaticMarkup(React.createElement(Harness));
	if (captured === undefined) {
		throw new Error("Hook did not execute");
	}
	return captured;
}

describe("Batch510 — D-W3b Multi-currency Finance / Payroll / Shift 6G Suite", () => {
	it("1. invoiceHtmlTemplates formats exact minor units without float toFixed(2) and leaks zero ₽ on non-RUB", () => {
		const baseParams = {
			actNumber: "АКТ-510",
			contractNumber: "ДОГ-510",
			clinic: {
				name: "Clinic Test",
				legalName: "Clinic Test LLC",
				inn: "7701234567",
				address: "Address 1",
			},
			patient: { fullName: "Patient A" },
			doctor: { fullName: "Doctor B" },
		};

		const rubHtml = normSpaces(
			generateCompletedActAndWarrantyHtml({
				...baseParams,
				items: [{ id: "1", name: "Услуга", quantity: 1, priceRub: 70000 }],
			}),
		);
		assert.ok(rubHtml.includes("Цена, ₽"));
		assert.ok(rubHtml.includes("Сумма, ₽"));
		assert.ok(rubHtml.includes("70 000,00 ₽"));

		const eurHtml = normSpaces(
			generateCompletedActAndWarrantyHtml(
				{
					...baseParams,
					items: [{ id: "1", name: "Filling", quantity: 1.5, priceRub: 12.5 }],
				},
				{ currencyCode: "EUR", locale: "de-DE" },
			),
		);
		assert.equal(eurHtml.includes("₽"), false);
		assert.ok(eurHtml.includes("Цена, €"));
		assert.ok(eurHtml.includes("12,50 €"));
		assert.ok(eurHtml.includes("18,75 €"));

		const kwdHtml = normSpaces(
			generateCompletedActAndWarrantyHtml(
				{
					...baseParams,
					items: [
						{ id: "1", name: "Crown", quantity: 2, priceRub: 12.345, discountRub: -5 },
						{ id: "2", name: "Warranty", quantity: 1, priceRub: 10, isWarranty: true },
					],
				},
				{ currencyCode: "KWD", locale: "en-KW" },
			),
		);
		assert.equal(kwdHtml.includes("₽"), false);
		assert.ok(kwdHtml.includes("Цена, KWD"));
		assert.ok(kwdHtml.includes("12.345"));
		assert.ok(kwdHtml.includes("24.690"), `KWD must preserve 3 minor digits total, got: ${kwdHtml}`);
		assert.ok(kwdHtml.includes("0.000"));

		const jpyHtml = normSpaces(
			generateCompletedActAndWarrantyHtml(
				{
					...baseParams,
					items: [{ id: "1", name: "Cleaning", quantity: 3, priceRub: 1500 }],
				},
				{ currencyCode: "JPY", locale: "ja-JP" },
			),
		);
		assert.equal(jpyHtml.includes("₽"), false);
		assert.ok(jpyHtml.includes("Цена, ¥"));
		assert.ok(jpyHtml.includes("4,500") || jpyHtml.includes("4 500"));
		assert.equal(jpyHtml.includes(".00"), false);

		const uzsHtml = normSpaces(
			generateCompletedActAndWarrantyHtml(
				{
					...baseParams,
					items: [{ id: "1", name: "Ko'rik", quantity: 2, priceRub: 15000 }],
				},
				{ currencyCode: "UZS", locale: "uz-Latn-UZ" },
			),
		);
		assert.equal(uzsHtml.includes("₽"), false);
		assert.ok(uzsHtml.includes("soʻm") || uzsHtml.includes("сўм") || uzsHtml.includes("UZS"));
		assert.ok(uzsHtml.includes("30 000"));
	});

	it("2. acquiringReconciliation CSV replaces (руб) with ISO codes, preserves minor digits and strips ₽ on non-RUB", () => {
		const mismatchKwd = reconcileAcquiringWithKkt(
			[
				{
					id: "t-1",
					rrn: "RRN-1",
					authCode: "A1",
					panMasked: "4276****1111",
					paymentType: "card_chip",
					amountRub: 12.345,
					amountKopecks: 12345,
					timestamp: "2027-01-01T10:00:00Z",
					terminalId: "T1",
					status: "approved",
				},
			],
			[
				{
					id: "k-1",
					fiscalDocNumber: "10",
					fiscalSign: "99",
					patientName: "P1",
					electronicAmountRub: 24.69,
					electronicAmountKopecks: 24690,
					operationType: "income",
					timestamp: "2027-01-01T10:00:00Z",
					terminalRrn: "RRN-1",
				},
			],
			{ currencyCode: "KWD", locale: "en-KW" },
		);

		assert.equal(mismatchKwd.summaryTitleRu.includes("₽"), false);
		assert.ok(mismatchKwd.summaryTitleRu.includes("12.345"));
		assert.ok(mismatchKwd.summaryTitleRu.includes("24.690"));
		assert.equal(mismatchKwd.reconciledItems[0]?.explanationRu.includes("₽"), false);

		const kwdCsv = exportAcquiringReconciliationToCsv(mismatchKwd, { currencyCode: "KWD", locale: "en-KW" });
		assert.equal(kwdCsv.startsWith("\uFEFF"), true, "CSV export must start with UTF-8 BOM");
		assert.equal(kwdCsv.includes("(руб)"), false);
		assert.ok(kwdCsv.includes("Сумма терминала (KWD)"));
		assert.ok(kwdCsv.includes("Сумма ККТ (KWD)"));
		assert.ok(kwdCsv.includes("Разница (KWD)"));
		assert.ok(kwdCsv.includes("12,345"));
		assert.ok(kwdCsv.includes("24,690"));
		assert.ok(kwdCsv.includes("-12,345"));

		const kwdHtml = generateAcquiringReconciliationPrintHtml(mismatchKwd, {
			currencyCode: "KWD",
			locale: "en-KW",
			clinicName: "Kuwait Dental",
		});
		assert.equal(kwdHtml.includes("₽"), false);
		assert.ok(kwdHtml.includes("12.345"));
		assert.ok(kwdHtml.includes("24.690"));

		const jpyMatched = reconcileAcquiringWithKkt(
			[
				{
					id: "tj",
					rrn: "RJ1",
					authCode: "AJ1",
					panMasked: "4276****2222",
					paymentType: "card_chip",
					amountRub: 1500,
					amountKopecks: 1500,
					timestamp: "2027-01-01T10:00:00Z",
					terminalId: "T2",
					status: "approved",
				},
			],
			[
				{
					id: "kj",
					fiscalDocNumber: "11",
					fiscalSign: "88",
					patientName: "P2",
					electronicAmountRub: 1500,
					electronicAmountKopecks: 1500,
					operationType: "income",
					timestamp: "2027-01-01T10:00:00Z",
					terminalRrn: "RJ1",
				},
			],
			{ currencyCode: "JPY", locale: "ja-JP" },
		);
		assert.equal(jpyMatched.summaryTitleRu.includes("₽"), false);
		assert.equal(jpyMatched.summaryTitleRu.includes("копейку"), false);
		const jpyCsv = exportAcquiringReconciliationToCsv(jpyMatched, { currencyCode: "JPY", locale: "ja-JP" });
		assert.equal(jpyCsv.startsWith("\uFEFF"), true, "JPY CSV export must start with UTF-8 BOM");
		assert.ok(jpyCsv.includes("Сумма терминала (JPY)"));
		assert.ok(jpyCsv.includes(";1500;"), `Expected ;1500; in JPY CSV, got: ${jpyCsv}`);

		const uzsCsv = exportAcquiringReconciliationToCsv(
			reconcileAcquiringWithKkt(
				[
					{
						id: "tu",
						rrn: "RU1",
						authCode: "AU1",
						panMasked: "8600****1111",
						paymentType: "card_chip",
						amountRub: 15000,
						amountKopecks: 1500000,
						timestamp: "2027-01-01T10:00:00Z",
						terminalId: "T3",
						status: "approved",
					},
				],
				[],
				{ currencyCode: "UZS", locale: "uz-Latn-UZ" },
			),
			{ currencyCode: "UZS", locale: "uz-Latn-UZ" },
		);
		assert.ok(uzsCsv.includes("Сумма терминала (UZS)"));
		assert.ok(uzsCsv.includes("15000,00"));

		const rubCsv = exportAcquiringReconciliationToCsv(
			reconcileAcquiringWithKkt([], [], { currencyCode: "RUB", locale: "ru-RU" }),
			{ currencyCode: "RUB", locale: "ru-RU" },
		);
		assert.ok(rubCsv.includes("Сумма терминала (RUB)"));
	});

	it("3. Receipt warranty modals/headers/footers and PnlActionFooter render currency-aware zero/discrepancy labels", () => {
		for (const cur of CURRENCIES) {
			const modalHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(CashReceiptPrintModal, {
						isOpen: true,
						onClose: () => {},
						receipt: ZERO_RECEIPT,
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			const docHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(ServiceReceiptPrintDocument, {
						receipt: ZERO_RECEIPT,
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			const hdrHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(CashReceiptModalHeader, {
						effectiveReceipt: ZERO_RECEIPT,
						format: "80mm",
						onSetFormat: () => {},
						onClose: () => {},
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			const footerHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(ReceiptPrintFiscalFooter, {
						receipt: ZERO_RECEIPT,
						fnsQrSvg: null,
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			assert.ok(footerHtml.includes("13%"), "Russian statutory tax deduction label must stay intact");
			if (cur.code !== "RUB") {
				assert.equal(modalHtml.includes("Гарантийный акт (0 ₽)"), false);
				// Note: ReceiptPrintPayments / ReceiptPrintItems are outside Batch510 scope (D-W3b Part 2);
				// check ServiceReceiptPrintDocument's own title header here without asserting child sub-components.
				const docTitleMatch = /АКТ ГАРАНТИЙНОГО ОБСЛУЖИВАНИЯ \([^)]+\)/.exec(docHtml);
				assert.ok(docTitleMatch, `${cur.code}: warranty title missing`);
				assert.equal(docTitleMatch[0].includes("₽"), false, `${cur.code}: unexpected ₽ in warranty title`);
				assert.equal(hdrHtml.includes("₽"), false);
				assert.equal(footerHtml.includes("₽"), false);
				const hasCurMarker = (s: string) =>
					s.includes(cur.symbol) ||
					s.includes(cur.code) ||
					(cur.code === "JPY" && s.includes("￥")) ||
					(cur.code === "AED" && s.includes("د.إ")) ||
					(cur.code === "UZS" && s.includes("soʻm"));
				assert.ok(hasCurMarker(docTitleMatch[0]), `${cur.code}: missing marker in ${docTitleMatch[0]}`);
				assert.ok(hasCurMarker(hdrHtml), `${cur.code}: missing marker in CashReceiptModalHeader`);
				assert.ok(hasCurMarker(footerHtml), `${cur.code}: missing marker in ReceiptPrintFiscalFooter`);
			} else {
				assert.ok(modalHtml.includes("Гарантийный акт (0 ₽)"));
				assert.ok(docHtml.includes("АКТ ГАРАНТИЙНОГО ОБСЛУЖИВАНИЯ (0 ₽)"));
			}
		}

		const kwdMsg = normSpaces(
			formatReconciliationDiscrepancyMessage(
				{
					code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE",
					entityId: "sh-1",
					message: "mismatch",
					expectedKopecks: 12345,
					actualKopecks: 10000,
					deltaKopecks: 2345,
					details: { shiftNumber: 7 },
				},
				"Europe/Moscow",
				{ currencyCode: "KWD", locale: "en-KW" },
			),
		);
		assert.equal(kwdMsg.includes("₽"), false);
		assert.ok(kwdMsg.includes("12.345"));
		assert.ok(kwdMsg.includes("KWD 10") || kwdMsg.includes("10.000"), `Expected KWD 10 in: ${kwdMsg}`);

		const eurFooterHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(PnlActionFooter, {
					report: null,
					onOpenQuickExpense: () => {},
					currencyCode: "EUR",
					locale: "de-DE",
					initialIntegrityReport: {
						checkedAt: "2027-01-01T10:00:00Z",
						isConsistent: false,
						discrepancies: [
							{
								code: "SHIFT_BALANCE_DRIFT",
								entityId: "sh-2",
								message: "Расхождение смены",
								expectedKopecks: 50000,
								actualKopecks: 45050,
								deltaKopecks: 4950,
							},
						],
					},
				}),
			),
		);
		assert.equal(eurFooterHtml.includes("₽"), false);
		assert.ok(eurFooterHtml.includes("€"));
	});

	it("4. DoctorPayrollStudioModal & DoctorPayrollTabPanel honor currency step/inputMode/placeholder and zero ₽ leak", () => {
		const doctor = CANONICAL_PAYROLL_DOCTORS[0];
		assert.ok(doctor, "CANONICAL_PAYROLL_DOCTORS[0] must exist");
		for (const cur of CURRENCIES) {
			const panelHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(DoctorPayrollTabPanel, {
						doctor,
						doctors: [doctor],
						onSelectDoctor: () => {},
						effectiveOrders: CANONICAL_DEMO_ORDERS,
						periodDates: { startIso: "2027-01-01", endIso: "2027-01-31", labelRu: "Январь 2027" },
						clinicName: "Test Clinic",
						isRkoPaid: false,
						isDemo: true,
						rub: (kop) => `${kop} ${cur.symbol}`,
						allDoctorsSummaries: [],
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			assert.ok(panelHtml.includes(`step="${cur.step}"`), `${cur.code}: expected step=${cur.step}`);
			assert.ok(panelHtml.includes(`inputMode="${cur.inputMode}"`), `${cur.code}: expected inputMode=${cur.inputMode}`);
			assert.ok(panelHtml.includes(`placeholder="${cur.placeholder}"`), `${cur.code}: expected placeholder=${cur.placeholder}`);
			if (cur.code !== "RUB") {
				assert.equal(panelHtml.includes("₽"), false, `${cur.code}: unexpected ₽ in DoctorPayrollTabPanel`);
				assert.ok(
					panelHtml.includes(cur.symbol) ||
						panelHtml.includes(cur.code) ||
						(cur.code === "AED" && panelHtml.includes("د.إ")),
				);
			}
		}

		setRuntimeDemoMode(true);
		try {
			const kwdStore = createI18nStore({
				staffUiLocale: "en-US",
				currencyCode: "KWD",
			});
			const modalKwd = normSpaces(
				renderToStaticMarkup(
					React.createElement(
						ClinicLocaleProvider,
						{ store: kwdStore, syncDocumentDir: false },
						React.createElement(DoctorPayrollStudioModal, {
							isOpen: true,
							onClose: () => {},
							currencyCode: "KWD",
							locale: "en-KW",
						}),
					),
				),
			);
			assert.equal(modalKwd.includes("₽"), false, "DoctorPayrollStudioModal under KWD ClinicLocaleProvider must leak 0 ₽");
			assert.ok(modalKwd.includes("KWD"));
			assert.ok(modalKwd.includes("НДФЛ (13%)"), "Statutory label preserved");
		} finally {
			setRuntimeDemoMode(false);
		}
	});

	it("5. Shift panels enforce KWD 0.005 discrepancy precision, RU_MONEY_MINUS, step/inputMode/placeholder and zero ₽ leak", () => {
		// KWD 0.005 difference MUST NOT be swallowed as balanced by old < 0.01 check
		const kwdMismatchCard = normSpaces(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCloseReconciliationCard, {
					cashRub: 10,
					countedCashRub: 10.005,
					onSetCountedCashRub: () => {},
					cashboxName: "Main KWD",
					printZReport: true,
					onSetPrintZReport: () => {},
					printShiftSummary: true,
					onSetPrintShiftSummary: () => {},
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(kwdMismatchCard.includes("Касса сходится"), false, "KWD 0.005 diff must be flagged as mismatch");
		assert.ok(kwdMismatchCard.includes("0.005"));
		assert.ok(kwdMismatchCard.includes("излишек"));
		assert.equal(kwdMismatchCard.includes("₽"), false);

		for (const cur of CURRENCIES) {
			const revPanel = normSpaces(
				renderToStaticMarkup(
					React.createElement(CashShiftRevenueAndCashPanel, {
						hasOpenShift: true,
						netRevenueRub: 1200,
						initialChangeFundRub: 100,
						totalReturnRub: 50,
						totalInsuranceRub: 20,
						totalCashRevenue: 500,
						totalCardRevenue: 400,
						totalSbpRevenue: 300,
						totalAdvanceOffset: 0,
						expectedCashInDrawer: 550,
						countedCashRub: 540,
						onCountedCashChange: () => {},
						isCashMatched: false,
						discrepancyRub: -10,
						isTerminalReconciled: true,
						onToggleTerminalReconciled: () => {},
						hasRealAcquiringData: true,
						acquiringReport: reconcileAcquiringWithKkt([], [], {
							currencyCode: cur.code,
							locale: cur.locale,
						}),
						encashmentOption: "retain_change",
						onEncashmentOptionChange: () => {},
						changeFundRetainRub: 100,
						onChangeFundRetainChange: () => {},
						printZReport: true,
						onPrintZReportChange: () => {},
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			assert.ok(revPanel.includes(`(${cur.symbol})`), `${cur.code}: CashShiftRevenueAndCashPanel label symbol missing`);
			assert.ok(revPanel.includes(`placeholder="${cur.placeholder}"`));
			assert.ok(revPanel.includes(`inputMode="${cur.inputMode}"`));
			assert.ok(revPanel.includes(`Возвраты: ${RU_MONEY_MINUS}`), `${cur.code}: expected RU_MONEY_MINUS on returns`);

			const sagaHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(PaymentSagaAndMarkingPanel, {
						isOpen: true,
						defaultExpanded: true,
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			assert.ok(sagaHtml.includes(`Сумма (${cur.symbol})`));
			assert.ok(sagaHtml.includes(`placeholder="${cur.placeholder}"`));
			assert.ok(sagaHtml.includes(`inputMode="${cur.inputMode}"`));

			const drawerHtml = normSpaces(
				renderToStaticMarkup(
					React.createElement(ShiftDrawerActions, {
						expectedCashInDrawerKop: 50000,
						countedCashRub: 490,
						setCountedCashRub: () => {},
						cashDiscrepancyKop: -1000,
						isCashMatched: false,
						cardRevenueKop: 20000,
						isTerminalReconciled: false,
						setIsTerminalReconciled: () => {},
						encashmentOption: "retain_change",
						setEncashmentOption: () => {},
						retainedChangeRub: 100,
						setRetainedChangeRub: () => {},
						printZReport: true,
						setPrintZReport: () => {},
						currencyCode: cur.code,
						locale: cur.locale,
					}),
				),
			);
			assert.ok(drawerHtml.includes(`(${cur.symbol})`));
			assert.ok(drawerHtml.includes(`placeholder="${cur.placeholder}"`));
			assert.ok(drawerHtml.includes(`inputMode="${cur.inputMode}"`));
			assert.ok(drawerHtml.includes(RU_MONEY_MINUS), `${cur.code}: ShiftDrawerActions must preserve RU_MONEY_MINUS`);

			for (const model of ["piece_rate", "chair_rental", "salary_plus_bonus"] as const) {
				const compHtml = normSpaces(
					renderToStaticMarkup(
						React.createElement(DoctorShiftCompensationInputs, {
							compensationModel: model,
							commissionPct: 25,
							onSetCommissionPct: () => {},
							labDeductionsRub: 100,
							onSetLabDeductionsRub: () => {},
							fixedRentRub: 200,
							onSetFixedRentRub: () => {},
							baseSalaryRub: 300,
							onSetBaseSalaryRub: () => {},
							currencyCode: cur.code,
							locale: cur.locale,
						}),
					),
				);
				assert.ok(compHtml.includes(`placeholder="${cur.placeholder}"`));
				assert.ok(compHtml.includes(`inputMode="${cur.inputMode}"`));
				if (cur.code !== "RUB") {
					assert.equal(compHtml.includes("₽"), false);
				}
			}

			if (cur.code !== "RUB") {
				assert.equal(revPanel.includes("₽"), false, `${cur.code}: unexpected ₽ in CashShiftRevenueAndCashPanel`);
				assert.equal(sagaHtml.includes("₽"), false, `${cur.code}: unexpected ₽ in PaymentSagaAndMarkingPanel`);
				assert.equal(drawerHtml.includes("₽"), false, `${cur.code}: unexpected ₽ in ShiftDrawerActions`);
			}
		}
	});

	it("6. useCashFlowLogic & validateAndFormatCashFlowAmount enforce KWD 3 decimals, reject JPY fraction and emit zero ₽ on non-RUB", async () => {
		const kwdOk = validateAndFormatCashFlowAmount("12.345", { currencyCode: "KWD", locale: "en-KW" });
		assert.equal(kwdOk.ok, true);
		if (kwdOk.ok) {
			assert.equal(kwdOk.minorUnits, 12345n);
			assert.equal(kwdOk.amount, 12.345);
			assert.ok(kwdOk.formatted.includes("12.345"));
			assert.equal(kwdOk.formatted.includes("₽"), false);
		}

		const jpyFrac = validateAndFormatCashFlowAmount("1500.5", { currencyCode: "JPY", locale: "ja-JP" });
		assert.equal(jpyFrac.ok, false);
		if (!jpyFrac.ok) {
			assert.ok(jpyFrac.message.includes("¥"));
			assert.equal(jpyFrac.message.includes("₽"), false);
		}

		const uzsFrac = validateAndFormatCashFlowAmount("1500.50", { currencyCode: "UZS", locale: "uz-Latn-UZ" });
		assert.equal(uzsFrac.ok, true);
		if (uzsFrac.ok) {
			assert.equal(uzsFrac.minorUnits, 150050n);
			assert.ok(uzsFrac.formatted.includes("soʻm") || uzsFrac.formatted.includes("сўм") || uzsFrac.formatted.includes("UZS"));
			assert.equal(uzsFrac.formatted.includes("₽"), false);
		}

		const zeroRejected = validateAndFormatCashFlowAmount("0", { currencyCode: "EUR", locale: "de-DE" });
		assert.equal(zeroRejected.ok, false);
		if (!zeroRejected.ok) {
			assert.ok(zeroRejected.message.includes("€"));
			assert.equal(zeroRejected.message.includes("₽"), false);
		}

		const toasts: Array<{ text: string; type: string }> = [];
		const unsub = onClinicEvent("toast:show", (detail) => {
			toasts.push({ text: detail.text, type: detail.type });
		});
		try {
			const kwdHook = captureHook(() =>
				useCashFlowLogic(
					{ isOpen: false, onClose: () => {}, initialMode: "cash_in" },
					{ currencyCode: "KWD", locale: "en-KW" },
				),
			);
			await kwdHook.handleSubmit();
			assert.ok(toasts.at(-1)?.text.includes("12.345 KWD"), `Expected KWD example in toast, got: ${toasts.at(-1)?.text}`);
			assert.equal(toasts.at(-1)?.text.includes("₽"), false);
		} finally {
			unsub();
		}
	});

	it("7. clinicTimezone midnight boundary (Europe/Samara, Asia/Vladivostok) and priorDebt/negativeCarryOver payroll states", () => {
		// 2026-12-31 19:30 UTC -> Samara (+4) = 23:30 2026-12-31; Vladivostok (+10) = 05:30 2027-01-01
		const samaraLate = new Date("2026-12-31T19:30:00.000Z");
		assert.equal(localDayKey(samaraLate, "Europe/Samara"), "2026-12-31");
		assert.equal(localDayKey(samaraLate, "Asia/Vladivostok"), "2027-01-01");
		assert.equal(getQuickPeriodDates("shift", "Europe/Samara", samaraLate).startIso, "2026-12-31");
		assert.equal(getQuickPeriodDates("shift", "Asia/Vladivostok", samaraLate).startIso, "2027-01-01");

		// 2026-12-31 20:05 UTC -> Samara (+4) = 00:05 2027-01-01
		const samaraAfterMidnight = new Date("2026-12-31T20:05:00.000Z");
		assert.equal(localDayKey(samaraAfterMidnight, "Europe/Samara"), "2027-01-01");
		const samaraPrintHtml = generateAcquiringReconciliationPrintHtml(
			reconcileAcquiringWithKkt([], [], { currencyCode: "KZT", locale: "kk-KZ" }),
			{
				clinicTimezone: "Europe/Samara",
				referenceDate: samaraAfterMidnight,
				currencyCode: "KZT",
				locale: "kk-KZ",
			},
		);
		assert.ok(samaraPrintHtml.includes("Дата: 2027-01-01"));
		assert.equal(samaraPrintHtml.includes("₽"), false);

		// Invalid date stays null (never silently fabricated as today)
		assert.equal(localDayKey("not-a-date", "Europe/Samara"), null);

		// priorDebtDeductedKopecks & negativeCarryOverKopecks: zero/negative hide line; positive renders currency-aware text
		const doctor = CANONICAL_PAYROLL_DOCTORS[0];
		assert.ok(doctor, "CANONICAL_PAYROLL_DOCTORS[0] must exist");
		const zeroDebtHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(DoctorPayrollTabPanel, {
					doctor,
					doctors: [doctor],
					onSelectDoctor: () => {},
					effectiveOrders: [],
					periodDates: { startIso: "2027-01-01", endIso: "2027-01-31", labelRu: "Январь 2027" },
					clinicName: "Test Clinic",
					isRkoPaid: false,
					isDemo: false,
					apiSummary: {
						doctorId: doctor.id,
						doctorName: doctor.name,
						schemeType: "net_percentage",
						totalGrossKopecks: 0,
						totalLabCostKopecks: 0,
						totalMaterialCostKopecks: 0,
						totalNetBaseKopecks: 0,
						doctorAccruedKopecks: 0,
						chairRentalKopecks: 0,
						advanceKopecks: 0,
						ndfl13TaxKopecks: 0,
						payoutKopecks: 0,
						priorDebtDeductedKopecks: 0,
						negativeCarryOverKopecks: 0,
						payoutStatus: "accrued",
						servicesCount: 0,
						minimumGuaranteeApplied: false,
					},
					rub: (kop) => `${kop} KWD`,
					allDoctorsSummaries: [],
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(zeroDebtHtml.includes("Удержан долг прошлых периодов"), false);
		assert.equal(zeroDebtHtml.includes("Перенос долга на следующий период"), false);

		const negativeDebtHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(DoctorPayrollTabPanel, {
					doctor,
					doctors: [doctor],
					onSelectDoctor: () => {},
					effectiveOrders: [],
					periodDates: { startIso: "2027-01-01", endIso: "2027-01-31", labelRu: "Январь 2027" },
					clinicName: "Test Clinic",
					isRkoPaid: false,
					isDemo: false,
					apiSummary: {
						doctorId: doctor.id,
						doctorName: doctor.name,
						schemeType: "net_percentage",
						totalGrossKopecks: 0,
						totalLabCostKopecks: 0,
						totalMaterialCostKopecks: 0,
						totalNetBaseKopecks: 0,
						doctorAccruedKopecks: 0,
						chairRentalKopecks: 0,
						advanceKopecks: 0,
						ndfl13TaxKopecks: 0,
						payoutKopecks: 0,
						priorDebtDeductedKopecks: -500,
						negativeCarryOverKopecks: -100,
						payoutStatus: "accrued",
						servicesCount: 0,
						minimumGuaranteeApplied: false,
					},
					rub: (kop) => `${kop} KWD`,
					allDoctorsSummaries: [],
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(negativeDebtHtml.includes("Удержан долг прошлых периодов"), false);
		assert.equal(negativeDebtHtml.includes("Перенос долга на следующий период"), false);

		const carryOverHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(DoctorPayrollTabPanel, {
					doctor,
					doctors: [doctor],
					onSelectDoctor: () => {},
					effectiveOrders: [],
					periodDates: { startIso: "2027-01-01", endIso: "2027-01-31", labelRu: "Январь 2027" },
					clinicName: "Test Clinic",
					isRkoPaid: false,
					isDemo: false,
					apiSummary: {
						doctorId: doctor.id,
						doctorName: doctor.name,
						schemeType: "net_percentage",
						totalGrossKopecks: 0,
						totalLabCostKopecks: 0,
						totalMaterialCostKopecks: 0,
						totalNetBaseKopecks: 0,
						doctorAccruedKopecks: 0,
						chairRentalKopecks: 0,
						advanceKopecks: 0,
						ndfl13TaxKopecks: 0,
						payoutKopecks: 0,
						priorDebtDeductedKopecks: 12345,
						negativeCarryOverKopecks: 67890,
						payoutStatus: "accrued",
						servicesCount: 0,
						minimumGuaranteeApplied: false,
					},
					rub: (kop) => `${(kop / 1000).toFixed(3)} KWD`,
					allDoctorsSummaries: [],
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.ok(carryOverHtml.includes("Удержан долг прошлых периодов: −12.345 KWD"));
		assert.ok(carryOverHtml.includes("Перенос долга на следующий период: 67.890 KWD"));
		assert.equal(carryOverHtml.includes("₽"), false);
	});
});
