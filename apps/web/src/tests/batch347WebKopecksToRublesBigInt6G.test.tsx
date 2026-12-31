/**
 * batch347WebKopecksToRublesBigInt6G.test.tsx
 *
 * Honest 6G behavioral SUT test suite for Batch347:
 * Verifies exact BigInt kopecks handling, zero Number(...) precision loss,
 * safe RangeError guards, comma/space/empty cashbox parsing, and no silent "0 ₽"
 * across all 10 patched modules + strictNumberParsing helpers.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ServiceCatalogItem } from "@dental/shared";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import {
	formatKopecksForInput,
	parseNonNegativeRublesDraft,
	parseStrictRublesToKopecksBigInt,
	requireSafeKopecksNumber,
} from "../utils/strictNumberParsing.js";
import { buildPaymentPayload } from "../components/cashbox/studioModules/cashRegisterApi.js";
import { CashRegisterShiftSection } from "../components/cashbox/studioModules/CashRegisterShiftSection.js";
import { CheckoutPaymentMethods } from "../components/cashbox/studioModules/checkout/CheckoutPaymentMethods.js";
import { CheckoutSplitPaymentPanel } from "../components/cashbox/studioModules/checkout/CheckoutSplitPaymentPanel.js";
import {
	ShiftHandoverDiscrepancyTab,
	computeShiftHandoverDelta,
} from "../components/cashbox/studioModules/reconciliation/ShiftHandoverDiscrepancyTab.js";
import { CopilotToolMessage } from "../components/copilot/message/CopilotToolMessage.js";
import { LabOrderDetailsAndEventsPanel } from "../components/lab/trackingDrawerModules/LabOrderDetailsAndEventsPanel.js";
import { EmkServicesSection } from "../components/visit/emk/EmkServicesSection.js";
import { mapMarketingAttributionToLiveSpends } from "../pages/marketingDashboardModules/useMarketingLiveSpends.js";
import { calculateExactCashChangeKopecks } from "../components/cashbox/cashRegisterCatalogData.js";

const UNSAFE_KOPECKS_ODD = 9_007_199_254_740_993n;
const SAFE_MAX_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER);

function makeCatalogItem(overrides: Partial<ServiceCatalogItem> & { priceKopecks?: bigint | number | string | null }): ServiceCatalogItem {
	return {
		id: "svc-caries-live",
		code: "A16.07.002",
		title: "Лечение кариеса (живой прайс)",
		category: "therapy",
		durationMinutes: 45,
		active: true,
		basePriceRub: 0,
		...overrides,
	};
}

describe("Batch347: Exact BigInt kopecks handling across apps/web/src (6G)", () => {
	it("1. formatKopecksForInput & parseStrictRublesToKopecksBigInt preserve full BigInt precision beyond 2^53", () => {
		assert.equal(formatKopecksForInput(0n), "0");
		assert.equal(formatKopecksForInput(150000n), "1500");
		assert.equal(formatKopecksForInput(150050n), "1500.5");
		assert.equal(formatKopecksForInput(150055n), "1500.55");
		assert.equal(formatKopecksForInput(-15099n), "-150.99");
		assert.equal(formatKopecksForInput(UNSAFE_KOPECKS_ODD), "90071992547409.93");

		assert.equal(parseStrictRublesToKopecksBigInt("1500,50"), 150050n);
		assert.equal(parseStrictRublesToKopecksBigInt("1500.50"), 150050n);
		assert.equal(parseStrictRublesToKopecksBigInt("10\u00A0000"), 1000000n);
		assert.equal(parseStrictRublesToKopecksBigInt("90071992547409,93"), UNSAFE_KOPECKS_ODD);
		assert.equal(parseStrictRublesToKopecksBigInt(""), null);
		assert.equal(parseStrictRublesToKopecksBigInt("abc"), null);
		assert.equal(parseStrictRublesToKopecksBigInt("10.123"), null);

		const commaDraft = parseNonNegativeRublesDraft("1500,50");
		assert.equal(commaDraft.kind, "valid");
		if (commaDraft.kind === "valid") {
			assert.equal(commaDraft.kopecks, 150050n);
			assert.equal(commaDraft.rubles, 1500.5);
		}
		assert.deepEqual(parseNonNegativeRublesDraft(""), { kind: "empty" });
		assert.deepEqual(parseNonNegativeRublesDraft("-10"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft("90071992547409,93"), { kind: "invalid" });

		assert.equal(requireSafeKopecksNumber(SAFE_MAX_KOPECKS, "ok"), Number.MAX_SAFE_INTEGER);
		assert.throws(() => requireSafeKopecksNumber(UNSAFE_KOPECKS_ODD, "odd"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(-UNSAFE_KOPECKS_ODD, "negOdd"), RangeError);
		assert.throws(() => requireSafeKopecksNumber(12.5, "float"), RangeError);
	});

	it("2. CheckoutSplitPaymentPanel renders exact split input values with kopecks and huge BigInt safely", () => {
		const html = renderToStaticMarkup(
			React.createElement(CheckoutSplitPaymentPanel, {
				effectiveTotalKopecks: 1000000n,
				isSplitBalanced: true,
				splitDiffKopecks: 0n,
				splitCardKopecks: 333334n,
				setSplitCardKopecks: () => {},
				splitCashKopecks: 333333n,
				setSplitCashKopecks: () => {},
				splitSbpKopecks: 150050n,
				setSplitSbpKopecks: () => {},
				splitDepositKopecks: 100000n,
				setSplitDepositKopecks: () => {},
				splitCertificateKopecks: 50000n,
				setSplitCertificateKopecks: () => {},
				splitBonusKopecks: 33283n,
				setSplitBonusKopecks: () => {},
				splitCashReceivedKopecks: 400000n,
				setSplitCashReceivedKopecks: () => {},
				splitCashChange: calculateExactCashChangeKopecks(400000n, 333333n),
				handleBalanceSplit: () => {},
			}),
		);
		assert.ok(html.includes('value="3333.34"'), "Card split keeps exact .34 kopecks");
		assert.ok(html.includes('value="3333.33"'), "Cash split keeps exact .33 kopecks");
		assert.ok(html.includes('value="1500.5"'), "SBP split formats .50 cleanly");
		assert.ok(html.includes('value="1000"'), "Deposit split formats whole rubles");
		assert.ok(html.includes('value="500"'), "Certificate split formats whole rubles");
		assert.ok(html.includes('value="332.83"'), "Bonus split keeps exact .83 kopecks");
		assert.ok(html.includes('value="4000"'), "Cash received formats exact whole rubles");

		const unsafeHtml = renderToStaticMarkup(
			React.createElement(CheckoutSplitPaymentPanel, {
				effectiveTotalKopecks: UNSAFE_KOPECKS_ODD,
				isSplitBalanced: true,
				splitDiffKopecks: 0n,
				splitCardKopecks: UNSAFE_KOPECKS_ODD,
				setSplitCardKopecks: () => {},
				splitCashKopecks: 0n,
				setSplitCashKopecks: () => {},
				splitSbpKopecks: 0n,
				setSplitSbpKopecks: () => {},
				splitDepositKopecks: 0n,
				setSplitDepositKopecks: () => {},
				splitCashReceivedKopecks: 0n,
				setSplitCashReceivedKopecks: () => {},
				splitCashChange: null,
				handleBalanceSplit: () => {},
			}),
		);
		assert.ok(unsafeHtml.includes('value="90071992547409.93"'), "Split input keeps odd kopecks above 2^53");
	});

	it("3. CheckoutPaymentMethods renders cash input cleanly and fails closed on unsafe BigInt for SBP", () => {
		const cashHtml = renderToStaticMarkup(
			React.createElement(CheckoutPaymentMethods, {
				method: "cash",
				setMethod: () => {},
				isWarranty: false,
				setIsWarranty: () => {},
				discountPercent: 0,
				setDiscountPercent: () => {},
				baseDueKopecks: 150050n,
				effectiveTotalKopecks: 150050n,
				cashReceivedKopecks: 150050n,
				setCashReceivedKopecks: () => {},
				changeResult: calculateExactCashChangeKopecks(150050n, 150050n),
				setSplitCardKopecks: () => {},
				setSplitCashKopecks: () => {},
				setSplitSbpKopecks: () => {},
				setSplitDepositKopecks: () => {},
				installmentMonths: 6,
				setInstallmentMonths: () => {},
				onExecutePayment: () => {},
			}),
		);
		assert.ok(cashHtml.includes('value="1500.5"'), "Cash received displays exact decimal rubles");

		assert.throws(
			() =>
				renderToStaticMarkup(
					React.createElement(CheckoutPaymentMethods, {
						method: "sbp",
						setMethod: () => {},
						isWarranty: false,
						setIsWarranty: () => {},
						discountPercent: 0,
						setDiscountPercent: () => {},
						baseDueKopecks: UNSAFE_KOPECKS_ODD,
						effectiveTotalKopecks: UNSAFE_KOPECKS_ODD,
						cashReceivedKopecks: 0n,
						setCashReceivedKopecks: () => {},
						changeResult: calculateExactCashChangeKopecks(0n, 0n),
						setSplitCardKopecks: () => {},
						setSplitCashKopecks: () => {},
						setSplitSbpKopecks: () => {},
						setSplitDepositKopecks: () => {},
						installmentMonths: 6,
						setInstallmentMonths: () => {},
						onExecutePayment: () => {},
					}),
				),
			RangeError,
		);
	});

	it("4. buildPaymentPayload converts split + DMS amounts exactly and throws RangeError above MAX_SAFE_INTEGER", () => {
		const payload = buildPaymentPayload({
			patientId: "pat-1",
			visitId: "vis-1",
			invoiceId: "inv-1",
			isRetailSale: false,
			isWarrantyCaseFinal: false,
			effectiveTotalKopecks: 1000050n,
			method: "split",
			cashierFullName: "Иванова А.И.",
			payerType: "physical_person",
			buyerInn: "",
			printFormat: "tape_80mm",
			clientMutationId: "mut-347",
			splitCashKopecks: 200025n,
			splitCardKopecks: 300025n,
			splitSbpKopecks: 100000n,
			splitDepositKopecks: 150000n,
			splitBonusKopecks: 50000n,
			splitCertKopecks: 100000n,
			certificateNumber: "7701-0000-0000-0001",
			dmsKopecks: 100000n,
			dmsLetterId: "dms-1",
		});
		assert.equal(payload.amountKopecks, 1000050);
		assert.equal(payload.amountRub, 10000.5);
		assert.equal(payload.dmsAmountKopecks, 100000);
		assert.equal(payload.dmsAmountRub, 1000);
		assert.equal(payload.electronicAmountKopecks, 400025);

		assert.throws(
			() =>
				buildPaymentPayload({
					isRetailSale: true,
					isWarrantyCaseFinal: false,
					effectiveTotalKopecks: UNSAFE_KOPECKS_ODD,
					method: "card",
					cashierFullName: "",
					payerType: "physical_person",
					buyerInn: "",
					printFormat: "tape_80mm",
					clientMutationId: "mut-unsafe",
					splitCashKopecks: 0n,
					splitCardKopecks: 0n,
					splitSbpKopecks: 0n,
					splitDepositKopecks: 0n,
					splitBonusKopecks: 0n,
					splitCertKopecks: 0n,
					certificateNumber: "",
				}),
			RangeError,
		);
	});

	it("5. CashRegisterShiftSection distinguishes empty (uncounted), exact 0 diff, shortage, and surplus", () => {
		const renderShift = (countedCashInput: string) =>
			renderToStaticMarkup(
				React.createElement(CashRegisterShiftSection, {
					isShiftActive: true,
					isSubmitting: false,
					calculatedNetRevenueKopecks: 150050n,
					initialCashDrawerKopecks: 150050n,
					initialCardSumKopecks: 0n,
					initialSbpSumKopecks: 0n,
					initialAdvanceSumKopecks: 0n,
					countedCashInput,
					setCountedCashInput: () => {},
					onToggleShift: () => {},
				}),
			).replace(/\u00A0/g, " ");

		const emptyHtml = renderShift("");
		assert.ok(emptyHtml.includes("Ещё не пересчитано"), "Empty counted input must not pretend to be a shortage");
		assert.equal(emptyHtml.includes("Расхождение:"), false);
		assert.equal(emptyHtml.includes("Сходится"), false);

		const emptyZeroDrawerHtml = renderToStaticMarkup(
			React.createElement(CashRegisterShiftSection, {
				isShiftActive: true,
				isSubmitting: false,
				calculatedNetRevenueKopecks: 0n,
				initialCashDrawerKopecks: 0n,
				initialCardSumKopecks: 0n,
				initialSbpSumKopecks: 0n,
				initialAdvanceSumKopecks: 0n,
				countedCashInput: "",
				setCountedCashInput: () => {},
				onToggleShift: () => {},
			}),
		).replace(/\u00A0/g, " ");
		assert.ok(emptyZeroDrawerHtml.includes("Ещё не пересчитано"), "Empty counted input on 0 drawer must still stay uncounted");
		assert.equal(emptyZeroDrawerHtml.includes("Сходится"), false, "Empty counted input on 0 drawer must not pretend exact match");

		const exactHtml = renderShift("1500,50");
		assert.ok(exactHtml.includes("Сходится"), "Exact comma input matches expected drawer balance");

		const shortageHtml = renderShift("1400,50");
		assert.ok(shortageHtml.includes("Расхождение: -100,00 ₽"), "Shortage shows exact negative diff");

		const surplusHtml = renderShift("1600,50");
		assert.ok(surplusHtml.includes("Расхождение: +100,00 ₽"), "Surplus shows exact positive diff");
	});

	it("6. ShiftHandoverDiscrepancyTab initializes expected input without precision loss and classifies all 4 delta states", () => {
		const html = renderToStaticMarkup(
			React.createElement(ShiftHandoverDiscrepancyTab, {
				shiftId: "shift-347",
				expectedCashKopecks: UNSAFE_KOPECKS_ODD,
			}),
		);
		assert.ok(html.includes('value="90071992547409.93"'), "Expected cash input preserves odd kopecks");
		assert.ok(html.includes("Ещё не пересчитано"), "Initial empty counted state renders neutral uncounted badge");

		assert.deepEqual(computeShiftHandoverDelta("", "1500,50", 150050n), { kind: "uncounted" });
		assert.deepEqual(computeShiftHandoverDelta("abc", "1500,50", 150050n), { kind: "invalid" });
		assert.deepEqual(computeShiftHandoverDelta("1500,50", "1500.50", 150050n), {
			kind: "exact",
			deltaKopecks: 0n,
		});
		assert.deepEqual(computeShiftHandoverDelta("1400,50", "1500,50", 150050n), {
			kind: "shortage",
			deltaKopecks: -10000n,
		});
		assert.deepEqual(computeShiftHandoverDelta("1600,50", "1500,50", 150050n), {
			kind: "surplus",
			deltaKopecks: 10000n,
		});
		assert.deepEqual(computeShiftHandoverDelta("10 000", "", 1000000n), {
			kind: "exact",
			deltaKopecks: 0n,
		});
	});

	it("7. CopilotToolMessage formats BigInt kopecks directly and omits silent '0 ₽' for null/undefined/invalid/zero", () => {
		const renderTool = (args: Record<string, unknown>) =>
			renderToStaticMarkup(
				React.createElement(CopilotToolMessage, {
					message: {
						kind: "tool",
						callId: "call-347",
						name: "createInvoiceDraftTool",
						status: "done",
						args,
					},
				}),
			).replace(/\u00A0/g, " ");

		assert.ok(renderTool({ amountKopecks: 650050n }).includes("(6 500,50 ₽)"));
		assert.ok(renderTool({ amountKopecks: UNSAFE_KOPECKS_ODD }).includes("(90 071 992 547 409,93 ₽)"));
		assert.equal(renderTool({ amountKopecks: null }).includes("0 ₽"), false);
		assert.equal(renderTool({ amountKopecks: 0 }).includes("0 ₽"), false);
		assert.equal(renderTool({ amountKopecks: "bad" }).includes("0 ₽"), false);
		assert.equal(renderTool({ amount_rub: "bad" }).includes("0 ₽"), false);
	});

	it("8. EmkServicesSection resolves bigint priceKopecks safely and rejects unsafe bigint", () => {
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{
					value: {
						dashboard: {
							serviceCatalog: [makeCatalogItem({ priceKopecks: 455050n })],
						},
					} as never,
				},
				React.createElement(EmkServicesSection, {
					visitNoteForm: { treatmentPlan: "" },
					isDemoMode: false,
				}),
			),
		).replace(/\u00A0/g, " ");
		assert.ok(html.includes("4 550,5 ₽") || html.includes("4 550,50 ₽"), `Expected live bigint price in chip: ${html}`);

		assert.throws(
			() =>
				renderToStaticMarkup(
					React.createElement(
						AppLogicProvider,
						{
							value: {
								dashboard: {
									serviceCatalog: [makeCatalogItem({ priceKopecks: UNSAFE_KOPECKS_ODD })],
								},
							} as never,
						},
						React.createElement(EmkServicesSection, {
							visitNoteForm: { treatmentPlan: "" },
							isDemoMode: false,
						}),
					),
				),
			RangeError,
		);
	});

	it("9. mapMarketingAttributionToLiveSpends rounds half-up with pure BigInt arithmetic and rejects invalid/unsafe values", () => {
		const spends = mapMarketingAttributionToLiveSpends({
			selfBookingChannels: [
				{ key: "yandex_direct", spentKopecks: "150049" },
				{ key: "gis_2", spentKopecks: "150050" },
				{ key: "prodoctorov", spentKopecks: "-150050" },
				{ key: "sberhealth", spentKopecks: null },
				{ key: "yandex_maps", spentKopecks: String(UNSAFE_KOPECKS_ODD) },
			],
			telephonyAdminFunnel: { spentKopecks: "300050" },
		});
		assert.equal(spends.yandex_direct, 1500);
		assert.equal(spends.gis_2, 1501);
		assert.equal(spends.gis2, 1501);
		assert.equal(spends.prodoctorov, -1501);
		assert.equal(spends.other, 3001);
		assert.equal("sberhealth" in spends, false);
		assert.equal("yandex_maps" in spends, false);
	});

	it("10. LabOrderDetailsAndEventsPanel renders mounted drawer cleanly without crashing on empty/non-UUID order", () => {
		const html = renderToStaticMarkup(
			React.createElement(LabOrderDetailsAndEventsPanel, {
				order: {
					id: "draft-lab-347",
					orderNumber: "ЗТЛ-347",
					patientId: "pat-347",
					patientName: "Тестовый пациент",
					doctorName: "Врач-ортопед",
					toothFdi: "16",
					constructionType: "Коронка",
					colorVita: "A2",
					status: "in_progress",
					priceRub: 18500,
				},
			}),
		);
		assert.ok(html.includes('data-testid="lab-order-details-and-events-panel"'));
		assert.ok(html.includes("Единицы конструкции"));
	});
});
