import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { getCurrencyInputMeta, parseNonNegativeMajorDraft } from "../i18n/formatDisplayMoney.js";
import { AcquiringGatewayControlPanel } from "../components/billing/AcquiringGatewayControlPanel.js";
import { W18FiscalArmorWorkspace } from "../components/billing/W18FiscalArmorWorkspace.js";
import { fetchSbpDynamicQr } from "../components/billing/sbpQrEngine.js";
import { InvoiceCardContextMenu } from "../components/billing/invoices/InvoiceCardContextMenu.js";
import { InvoiceCardIdentity } from "../components/billing/invoices/InvoiceCardIdentity.js";
import { QuickCreateFormFields } from "../components/billing/invoices/QuickCreateFormFields.js";
import { generateMonospacedTapeText } from "../components/billing/shiftPrintModules/monospacedFiscalTapeTemplate.js";
import type { CashShiftReconciliationResult } from "../components/billing/shiftPrintModules/types.js";
import type { BillingInvoice } from "../components/billing/invoiceTypes.js";
import {
	calculateExactCashChangeKopecks,
	formatMinorUnitsForInput,
	generateFiscalTapeText,
} from "../components/cashbox/cashRegisterCatalogData.js";
import {
	calculateCombinedFamilyCashCardSplit,
	getFastCombinedTenderPresets,
	validateCheckoutSplit,
} from "../components/cashbox/fastCheckoutPresetEngine.js";
import { CashRegisterCheckoutSection } from "../components/cashbox/studioModules/CashRegisterCheckoutSection.js";
import { CashRegisterManualCorrectionPanel } from "../components/cashbox/studioModules/CashRegisterManualCorrectionPanel.js";
import { CashRegisterStudioFooter } from "../components/cashbox/studioModules/CashRegisterStudioFooter.js";
import {
	buildSbpRefundRequestPayload,
	CashRegisterTapeSection,
} from "../components/cashbox/studioModules/CashRegisterTapeSection.js";
import { CashRegisterPatientAdvancePanel } from "../components/cashbox/studioModules/checkout/CashRegisterPatientAdvancePanel.js";
import {
	CheckoutPaymentMethods,
	computeQuickBillCashTransition,
} from "../components/cashbox/studioModules/checkout/CheckoutPaymentMethods.js";
import { CheckoutSplitPaymentPanel } from "../components/cashbox/studioModules/checkout/CheckoutSplitPaymentPanel.js";
import { ShiftAccountingAdjustmentsTab } from "../components/cashbox/studioModules/reconciliation/ShiftAccountingAdjustmentsTab.js";
import { ShiftAcquiringReconciliationTab } from "../components/cashbox/studioModules/reconciliation/ShiftAcquiringReconciliationTab.js";
import {
	computeShiftHandoverDelta,
	ShiftHandoverDiscrepancyTab,
} from "../components/cashbox/studioModules/reconciliation/ShiftHandoverDiscrepancyTab.js";
import { ShiftSberbankGatewayTab } from "../components/cashbox/studioModules/reconciliation/ShiftSberbankGatewayTab.js";
import { ShiftSberPosSection } from "../components/cashbox/studioModules/reconciliation/ShiftSberPosSection.js";

const noop = () => {};
const NON_RUB: readonly { readonly code: WorldCurrencyCode; readonly locale: string }[] = [
	{ code: "EUR", locale: "de-DE" },
	{ code: "KWD", locale: "en-KW" },
	{ code: "JPY", locale: "ja-JP" },
	{ code: "UZS", locale: "uz-Latn-UZ" },
];

const SAMPLE_INVOICE: BillingInvoice = {
	id: "inv-502",
	number: "СЧ-502",
	patientId: "0194f000-0000-7000-8000-000000000502",
	patientName: "Тестов Пациент",
	doctorName: "Врач Тест",
	date: "01.01.2027",
	totalAmountRub: 0,
	paidAmountRub: 0,
	status: "warranty_100",
	items: [],
	createdAt: "2027-01-01T10:00:00.000Z",
};

const SAMPLE_REC: CashShiftReconciliationResult = {
	shiftNumber: 12,
	cashierFullName: "Кассир Тест",
	openedAtIso: "2026-12-31T08:00:00.000Z",
	closedAtIso: "2026-12-31T18:00:00.000Z",
	receiptsCount: 2,
	returnsCount: 0,
	initialChangeFundRub: 100,
	calculatedCashInDrawerRub: 12100,
	countedCashInDrawerRub: 12100,
	differenceRub: 0,
	status: "balanced",
	encashmentAmountRub: 12000,
	retainedNextShiftChangeFundRub: 100,
	tenders: {
		cashIncomeRub: 12000,
		cardIncomeRub: 0,
		sbpIncomeRub: 0,
		advanceOffsetIncomeRub: 0,
		totalGrossIncomeRub: 12000,
		cashReturnRub: 0,
		cardReturnRub: 0,
		sbpReturnRub: 0,
		totalReturnsRub: 0,
		netRevenueRub: 12000,
	},
};

function renderCheckoutSection(
	currencyCode: WorldCurrencyCode,
	locale: string,
	options?: { readonly isFree?: boolean; readonly isWarranty?: boolean },
): string {
	const isWarranty = options?.isWarranty ?? false;
	const due = isWarranty ? 0n : currencyCode === "KWD" ? 12345n : currencyCode === "JPY" ? 1500n : 150050n;
	return renderToStaticMarkup(
		React.createElement(CashRegisterCheckoutSection, {
			patientId: "0194f000-0000-7000-8000-000000000502",
			patientName: "Тестов Пациент",
			doctorFullName: "Врач Тест",
			effectiveTotalKopecks: due,
			baseDueKopecks: due,
			isFreeCheckoutAmountEditable: options?.isFree ?? false,
			onChangeBaseDueKopecks: noop,
			isWarranty,
			setIsWarranty: noop,
			discountPercent: isWarranty ? 100 : 0,
			setDiscountPercent: noop,
			payerType: "physical_person",
			setPayerType: noop,
			buyerInn: "",
			setBuyerInn: noop,
			method: "cash",
			setMethod: noop,
			cashReceivedKopecks: due,
			setCashReceivedKopecks: noop,
			changeResult: calculateExactCashChangeKopecks(due, due, { currencyCode, locale }),
			isSplitBalanced: true,
			splitDiffKopecks: 0n,
			splitCardKopecks: due,
			setSplitCardKopecks: noop,
			splitCashKopecks: 0n,
			setSplitCashKopecks: noop,
			splitSbpKopecks: 0n,
			setSplitSbpKopecks: noop,
			splitDepositKopecks: 0n,
			setSplitDepositKopecks: noop,
			splitCashReceivedKopecks: 0n,
			setSplitCashReceivedKopecks: noop,
			splitCashChange: null,
			handleBalanceSplit: noop,
			installmentMonths: 6,
			setInstallmentMonths: noop,
			fiscalize: true,
			setFiscalize: noop,
			printFormat: "tape_80mm",
			setPrintFormat: noop,
			onExecutePayment: noop,
			patientDepositKopecks: due,
			pastDebtKopecks: due,
			appliedDmsSplit: {
				totalDueKopecks: due,
				dmsKopecks: 500n,
				patientKopecks: due > 500n ? due - 500n : 0n,
			},
			currencyCode,
			locale,
		}),
	);
}

describe("Batch502 — D-W3a Cashbox / Billing / Invoices Multi-Currency Sweep (6G)", () => {
	it("1. formatMinorUnitsForInput preserves exact precision for 0/2/3 minorUnitDigits and BigInt > 2^53", () => {
		assert.equal(formatMinorUnitsForInput(9007199254740993n, "RUB"), "90071992547409.93");
		assert.equal(formatMinorUnitsForInput(150050n, "EUR"), "1500.5");
		assert.equal(formatMinorUnitsForInput(12345n, "KWD"), "12.345");
		assert.equal(formatMinorUnitsForInput(12300n, "KWD"), "12.3");
		assert.equal(formatMinorUnitsForInput(1500n, "JPY"), "1500");
		assert.equal(formatMinorUnitsForInput(1500050n, "UZS"), "15000.5");
		assert.equal(formatMinorUnitsForInput(-15099n, "RUB"), "-150.99");
		assert.equal(formatMinorUnitsForInput(Number.NaN, "RUB"), "");
	});

	it("2. monospacedFiscalTapeTemplate & generateFiscalTapeText are CP866-safe (ASCII space) and leak zero ₽ on non-RUB", () => {
		const rubTape = generateMonospacedTapeText({
			reportType: "z_report",
			reconciliation: SAMPLE_REC,
			tapeWidth: "58mm",
			currencyCode: "RUB",
			locale: "ru-RU",
		});
		assert.ok(rubTape.includes("12 000,00 ₽"), rubTape);
		assert.ok(rubTape.includes("СВЕРЕНО (0,00 ₽)"), rubTape);
		assert.equal(rubTape.includes("\u00a0"), false);
		assert.equal(rubTape.includes("\u202f"), false);

		for (const cur of NON_RUB) {
			const rec: CashShiftReconciliationResult = {
				...SAMPLE_REC,
				tenders: {
					...SAMPLE_REC.tenders,
					cashIncomeRub: cur.code === "KWD" ? 12.345 : 1500,
					totalGrossIncomeRub: cur.code === "KWD" ? 12.345 : 1500,
					netRevenueRub: cur.code === "KWD" ? 12.345 : 1500,
				},
			};
			const tape = generateMonospacedTapeText({
				reportType: "x_report",
				reconciliation: rec,
				tapeWidth: "80mm",
				currencyCode: cur.code,
				locale: cur.locale,
			});
			assert.equal(tape.includes("₽"), false, `${cur.code} mono tape leaked ₽: ${tape}`);
			assert.equal(tape.includes("\u00a0"), false, `${cur.code} mono tape leaked NBSP`);
			assert.equal(tape.includes("\u202f"), false, `${cur.code} mono tape leaked NNBSP`);
			assert.equal(tape.includes("undefined"), false, `${cur.code} mono tape leaked undefined`);
			assert.equal(tape.includes("NaN"), false, `${cur.code} mono tape leaked NaN`);
			for (const line of tape.split("\n")) {
				assert.ok(line.length <= 44, `${cur.code} 80mm line overflow (${line.length}>44): "${line}"`);
			}
			if (cur.code === "KWD") assert.ok(tape.includes("12.345"), tape);
			if (cur.code === "JPY") assert.equal(tape.includes("1,500.00"), false, tape);
			if (cur.code === "UZS") assert.equal(tape.includes(".00"), false, tape);

			const cashTape = generateFiscalTapeText({
				shiftNumber: 7,
				cashierFullName: "Cashier",
				netRevenueKopecks: cur.code === "KWD" ? 12345n : 1500n,
				cashInDrawerKopecks: cur.code === "KWD" ? 12345n : 1500n,
				cardSumKopecks: 0n,
				sbpSumKopecks: 0n,
				advanceOffsetKopecks: 0n,
				currencyCode: cur.code,
				locale: cur.locale,
			});
			assert.equal(cashTape.includes("₽"), false, `${cur.code} fiscal tape leaked ₽`);
			assert.equal(cashTape.includes("\u00a0"), false);
			assert.equal(cashTape.includes("\u202f"), false);
			assert.equal(cashTape.includes("undefined"), false);
			assert.equal(cashTape.includes("NaN"), false);
			for (const line of cashTape.split("\n")) {
				assert.ok(line.length <= 42, `${cur.code} fiscal 80mm line overflow (${line.length}>42): "${line}"`);
			}
		}
	});

	it("3. fastCheckoutPresetEngine eliminates double '₽ ₽' bug on RUB and formats all non-RUB currencies cleanly", () => {
		const rubUnder = validateCheckoutSplit({
			orderId: "ord-1",
			totalBillKop: 500000,
			payments: [{ method: "bank_card", amountKop: 400000 }],
			clientType: "physical_person",
			currencyCode: "RUB",
			locale: "ru-RU",
		});
		assert.equal(rubUnder.isValid, false);
		assert.equal(rubUnder.errorMessageRu?.includes("₽ ₽"), false, `Double ₽ bug: ${rubUnder.errorMessageRu}`);
		assert.match(rubUnder.errorMessageRu ?? "", /1[\s\u00a0]000,00[\s\u00a0]₽/);

		const rubOver = validateCheckoutSplit({
			orderId: "ord-2",
			totalBillKop: 400000,
			payments: [{ method: "bank_card", amountKop: 500000 }],
			clientType: "physical_person",
			currencyCode: "RUB",
			locale: "ru-RU",
		});
		assert.equal(rubOver.errorMessageRu?.includes("₽ ₽"), false);

		for (const cur of NON_RUB) {
			const under = validateCheckoutSplit({
				orderId: "ord-fx",
				totalBillKop: 12345,
				payments: [{ method: "bank_card", amountKop: 10000 }],
				clientType: "physical_person",
				currencyCode: cur.code,
				locale: cur.locale,
			});
			assert.equal(under.errorMessageRu?.includes("₽"), false, `${cur.code} leaked ₽: ${under.errorMessageRu}`);

			const combo = calculateCombinedFamilyCashCardSplit({
				totalDueRub: 1000,
				patientDepositRub: 200,
				currencyCode: cur.code,
				locale: cur.locale,
			});
			assert.equal(combo.descriptionRu.includes("₽"), false, `${cur.code} combo leaked ₽: ${combo.descriptionRu}`);

			const presets = getFastCombinedTenderPresets({
				totalDueRub: 1000,
				patientDepositRub: 200,
				patientFamilyBalanceRub: 100,
				currencyCode: cur.code,
				locale: cur.locale,
			});
			for (const p of presets) {
				assert.equal(p.title.includes("₽"), false, `${cur.code} preset title leaked ₽: ${p.title}`);
				assert.equal(p.description.includes("₽"), false, `${cur.code} preset desc leaked ₽: ${p.description}`);
			}
		}
	});

	it("4. Billing components (Acquiring, W18, Invoices, QuickCreate, sbpQrEngine) leak zero ₽ on non-RUB and keep UZS step=0.01 vs display=0", async () => {
		const uzsMeta = getCurrencyInputMeta("UZS");
		assert.equal(uzsMeta.step, "0.01");
		assert.equal(uzsMeta.displayFractionDigits, 0);
		assert.equal(uzsMeta.placeholder, "0");
		assert.equal(uzsMeta.inputMode, "decimal");

		for (const cur of NON_RUB) {
			const acqHtml = renderToStaticMarkup(
				React.createElement(AcquiringGatewayControlPanel, {
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(acqHtml.includes("₽"), false, `${cur.code} AcquiringGatewayControlPanel leaked ₽`);

			const w18Html = renderToStaticMarkup(
				React.createElement(W18FiscalArmorWorkspace, {
					onBackToInvoices: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(w18Html.includes("₽"), false, `${cur.code} W18FiscalArmorWorkspace leaked ₽`);

			const menuHtml = renderToStaticMarkup(
				React.createElement(InvoiceCardContextMenu, {
					invoice: SAMPLE_INVOICE,
					isPending: true,
					isPaid: false,
					onPrintAct: noop,
					onApplyWarranty: noop,
					onPrepareFnsTaxDeduction: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(menuHtml.includes("₽"), false, `${cur.code} InvoiceCardContextMenu leaked ₽`);

			const identityHtml = renderToStaticMarkup(
				React.createElement(InvoiceCardIdentity, {
					invoice: SAMPLE_INVOICE,
					isPaid: false,
					isWarranty: true,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(identityHtml.includes("₽"), false, `${cur.code} InvoiceCardIdentity leaked ₽`);

			const formHtml = renderToStaticMarkup(
				React.createElement(QuickCreateFormFields, {
					newPatientName: "",
					setNewPatientName: noop,
					newServiceName: "",
					setNewServiceName: noop,
					newServicePriceRub: 0,
					setNewServicePriceRub: noop,
					newIsWarranty100: false,
					currentDoctorName: "Doctor",
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(formHtml.includes("₽"), false, `${cur.code} QuickCreateFormFields leaked ₽`);
			const expectedMode = cur.code === "JPY" ? 'inputMode="numeric"' : 'inputMode="decimal"';
			assert.ok(formHtml.includes(expectedMode), `${cur.code} expected ${expectedMode}`);

			const sbpErr = await fetchSbpDynamicQr({
				sumRub: 0,
				operationId: "0194f000-0000-7000-8000-000000000503",
				patientId: "0194f000-0000-7000-8000-000000000502",
				currencyCode: cur.code,
				locale: cur.locale,
			});
			assert.equal(sbpErr.qr, null);
			assert.equal(sbpErr.errorRu?.includes("₽"), false, `${cur.code} sbpQrEngine leaked ₽: ${sbpErr.errorRu}`);
		}
	});

	it("5. Cashbox checkout, footer, tape, advance, payment methods & split panel leak zero ₽ on non-RUB and format KWD/JPY/UZS", () => {
		for (const cur of NON_RUB) {
			const checkoutFree = renderCheckoutSection(cur.code, cur.locale, { isFree: true });
			assert.equal(checkoutFree.includes("₽"), false, `${cur.code} checkout free leaked ₽`);
			if (cur.code === "JPY") assert.ok(checkoutFree.includes('inputMode="numeric"'));
			if (cur.code === "KWD") assert.ok(checkoutFree.includes('placeholder="0.000"'));
			if (cur.code === "UZS") assert.ok(checkoutFree.includes('placeholder="0"'));

			const checkoutWarranty = renderCheckoutSection(cur.code, cur.locale, { isWarranty: true });
			assert.equal(checkoutWarranty.includes("₽"), false, `${cur.code} checkout warranty leaked ₽`);

			const footerHtml = renderToStaticMarkup(
				React.createElement(CashRegisterStudioFooter, {
					activeTab: "checkout",
					isShiftActive: true,
					isSubmitting: false,
					effectiveTotalKopecks: 12345n,
					calculatedNetRevenueKopecks: 12345n,
					shiftNumber: 1,
					isWarranty: true,
					onClose: noop,
					onExecutePayment: noop,
					onToggleShift: noop,
					onPrintXReport: noop,
					onCopyTape: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(footerHtml.includes("₽"), false, `${cur.code} footer leaked ₽`);

			const tapeHtml = renderToStaticMarkup(
				React.createElement(CashRegisterTapeSection, {
					tapeText: "Shift 1",
					isCopied: false,
					onCopyTape: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(tapeHtml.includes("₽"), false, `${cur.code} tape leaked ₽`);

			const correctionHtml = renderToStaticMarkup(
				React.createElement(CashRegisterManualCorrectionPanel, {
					correctionBasis: "self_detected",
					onCorrectionBasisChange: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(correctionHtml.includes("₽"), false, `${cur.code} correction panel leaked ₽`);

			const advanceHtml = renderToStaticMarkup(
				React.createElement(CashRegisterPatientAdvancePanel, {
					patientId: "0194f000-0000-7000-8000-000000000502",
					effectiveTotalKopecks: 12345n,
					patientDepositKopecks: 12345n,
					patientFamilyBalanceKopecks: 5000n,
					pastDebtKopecks: 1000n,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(advanceHtml.includes("₽"), false, `${cur.code} advance panel leaked ₽`);

			const splitHtml = renderToStaticMarkup(
				React.createElement(CheckoutSplitPaymentPanel, {
					effectiveTotalKopecks: cur.code === "KWD" ? 12345n : 1500n,
					isSplitBalanced: true,
					splitDiffKopecks: 0n,
					splitCardKopecks: cur.code === "KWD" ? 12345n : 1500n,
					setSplitCardKopecks: noop,
					splitCashKopecks: 0n,
					setSplitCashKopecks: noop,
					splitSbpKopecks: 0n,
					setSplitSbpKopecks: noop,
					splitDepositKopecks: 0n,
					setSplitDepositKopecks: noop,
					splitCashReceivedKopecks: 0n,
					setSplitCashReceivedKopecks: noop,
					splitCashChange: null,
					handleBalanceSplit: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(splitHtml.includes("₽"), false, `${cur.code} split panel leaked ₽`);
			if (cur.code === "KWD") assert.ok(splitHtml.includes('value="12.345"'), splitHtml);
			if (cur.code === "JPY") assert.ok(splitHtml.includes('value="1500"'), splitHtml);

			const installmentHtml = renderToStaticMarkup(
				React.createElement(CheckoutPaymentMethods, {
					method: "installment",
					setMethod: noop,
					isWarranty: false,
					setIsWarranty: noop,
					discountPercent: 0,
					setDiscountPercent: noop,
					baseDueKopecks: 12000n,
					effectiveTotalKopecks: 12000n,
					cashReceivedKopecks: 0n,
					setCashReceivedKopecks: noop,
					changeResult: calculateExactCashChangeKopecks(0n, 12000n, { currencyCode: cur.code, locale: cur.locale }),
					setSplitCardKopecks: noop,
					setSplitCashKopecks: noop,
					setSplitSbpKopecks: noop,
					setSplitDepositKopecks: noop,
					installmentMonths: 6,
					setInstallmentMonths: noop,
					onExecutePayment: noop,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(installmentHtml.includes("₽"), false, `${cur.code} installment panel leaked ₽`);
		}

		// Quick bill transition honors currency minorUnitDigits
		assert.equal(
			computeQuickBillCashTransition({ cashReceivedKopecks: 0n, hasManualCashEntry: false }, 500, "JPY").cashReceivedKopecks,
			500n,
		);
		assert.equal(
			computeQuickBillCashTransition({ cashReceivedKopecks: 0n, hasManualCashEntry: false }, 500, "KWD").cashReceivedKopecks,
			500000n,
		);
		assert.equal(
			computeQuickBillCashTransition({ cashReceivedKopecks: 0n, hasManualCashEntry: false }, 500, "RUB").cashReceivedKopecks,
			50000n,
		);
	});

	it("6. Reconciliation tabs, buildSbpRefundRequestPayload & computeShiftHandoverDelta validate minor digits and use RU_MONEY_MINUS", () => {
		assert.deepEqual(
			buildSbpRefundRequestPayload({
				amountRub: "12.345",
				reason: "Test",
				manualConfirmation: false,
				manualBankDocumentNumber: "",
				currencyCode: "KWD",
				locale: "en-KW",
			}),
			{
				ok: true,
				refundAmountKopecks: 12345,
				payload: { refundAmountKopecks: 12345, reason: "Test" },
			},
		);
		const jpyFrac = buildSbpRefundRequestPayload({
			amountRub: "100.5",
			reason: "Test",
			manualConfirmation: false,
			manualBankDocumentNumber: "",
			currencyCode: "JPY",
			locale: "ja-JP",
		});
		assert.equal(jpyFrac.ok, false);
		if (!jpyFrac.ok) {
			assert.equal(jpyFrac.message.includes("₽"), false);
		}
		assert.equal(parseNonNegativeMajorDraft("15000.25", "UZS").kind, "valid");

		assert.deepEqual(computeShiftHandoverDelta("12.345", "12.000", 12000n, "KWD"), {
			kind: "surplus",
			deltaKopecks: 345n,
		});
		assert.deepEqual(computeShiftHandoverDelta("1000", "1500", 1500n, "JPY"), {
			kind: "shortage",
			deltaKopecks: -500n,
		});
		assert.equal(RU_MONEY_MINUS, "−");

		for (const cur of NON_RUB) {
			const adjHtml = renderToStaticMarkup(
				React.createElement(ShiftAccountingAdjustmentsTab, {
					shiftId: "shift-502",
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(adjHtml.includes("₽"), false, `${cur.code} adjustments leaked ₽`);

			const acqRecHtml = renderToStaticMarkup(
				React.createElement(ShiftAcquiringReconciliationTab, {
					shiftId: "shift-502",
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(acqRecHtml.includes("₽"), false, `${cur.code} acquiring recon leaked ₽`);

			const handoverHtml = renderToStaticMarkup(
				React.createElement(ShiftHandoverDiscrepancyTab, {
					shiftId: "shift-502",
					expectedCashKopecks: cur.code === "KWD" ? 12345n : 1500n,
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(handoverHtml.includes("₽"), false, `${cur.code} handover leaked ₽`);
			if (cur.code === "KWD") assert.ok(handoverHtml.includes('value="12.345"'), handoverHtml);
			if (cur.code === "JPY") assert.ok(handoverHtml.includes('value="1500"'), handoverHtml);

			const sberHtml = renderToStaticMarkup(
				React.createElement(ShiftSberbankGatewayTab, {
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(sberHtml.includes("₽"), false, `${cur.code} sber gateway leaked ₽`);

			const posHtml = renderToStaticMarkup(
				React.createElement(ShiftSberPosSection, {
					currencyCode: cur.code,
					locale: cur.locale,
				}),
			);
			assert.equal(posHtml.includes("₽"), false, `${cur.code} sber pos leaked ₽`);
		}
	});
});
