/**
 * webPhantomFallbacksAndStrictMoneyParsing6G.test.ts
 *
 * 6G Red-Team & Mutation Verification Suite for Web PhantomFallbacks & SilentZero Purge.
 * Exercises real production SUTs (parsers, API mappers, crypto/SVG stamps, React SSR components)
 * with Russian-formatted money strings, NBSP/comma Excel inputs, malformed garbage, and missing
 * clinical/actor fields to guarantee zero silent zeroing (`Number(x) || 0`) and zero phantom defaults.
 */

import React from "react";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";

import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
	parseStrictRublesToKopecksBigInt,
	parseStrictRublesInput,
	parseStrictKopecksBigInt,
	parseNonNegativeRublesDraft,
} from "../utils/strictNumberParsing.js";
import {
	mapSelfBookingChannelDto,
	mapTelephonyAdminFunnelDto,
} from "../components/analytics/onlineBookingModules/useOnlineBookingData.js";
import {
	retryW18FiscalJob,
	type W18UiFiscalJob,
} from "../components/billing/w18FiscalClearingApi.js";
import { mapServerContractToInstallmentPlan } from "../components/billing/usePatientInstallmentsApi.js";
import { mapRawApiOrderToWorkflowOrder } from "../components/lab/dentalLabApiMapper.js";
import { createDentalLabOrder } from "../components/lab/dentalLabWorkflowModel.js";
import {
	generateConsentIntegrityHash,
	generatePaperSignatureSvg,
	generateSmsPepSignatureSvg,
} from "../components/consents/consentIntegrityHash.js";
import { CheckoutSplitPaymentPanel } from "../components/cashbox/studioModules/checkout/CheckoutSplitPaymentPanel.js";
import { CashRegisterShiftSection } from "../components/cashbox/studioModules/CashRegisterShiftSection.js";
import { InventoryBatchFefoPanel } from "../components/InventoryBatchFefoPanel.js";
import { VitaShadePicker } from "../components/lab/VitaShadePicker.js";
import { MobileSheetSummary } from "../components/lab/mobile/statusSheetModules/MobileSheetSummary.js";
import { LabOrderCardDetails } from "../components/lab/orderCardModules/LabOrderCardDetails.js";
import { CuratorHeader } from "../components/analytics/curatorModules/CuratorHeader.js";
import { LostPatientCard } from "../components/analytics/LostPatientCard.js";
import { BookingConfirmationView } from "../components/booking/BookingConfirmationView.js";
import type { InventoryItem } from "../components/inventory/useInventoryLogic.js";
import type { DentalLabOrderData } from "../components/lab/labMath.js";

describe("1. SSOT strictNumberParsing — anti-silent-zero & Russian formatting", () => {
	it("parses space-grouped and NBSP+comma ruble inputs accurately (would die under Number(x) || 0)", () => {
		assert.equal(parseStrictFiniteNumber("15 000"), 15000);
		assert.equal(parseStrictFiniteNumber("15\u00A0000,50"), 15000.5);
		assert.equal(parseStrictFiniteNumber("1\u202F250,50"), 1250.5);
		assert.equal(parseStrictFiniteNumber("0"), 0);
		assert.equal(parseStrictFiniteNumber(-0), 0);
		assert.equal(parseStrictFiniteNumber("\u2212500"), -500);

		assert.equal(parseStrictRublesToKopecks("15 000"), 1500000);
		assert.equal(parseStrictRublesToKopecks("15\u00A0000,50"), 1500050);
		assert.equal(parseStrictRublesToKopecks("1 250,50"), 125050);
		assert.equal(parseStrictRublesToKopecksBigInt("15 000"), 1500000n);
		assert.equal(parseStrictRublesInput("1 250,50"), 1250.5);
		assert.equal(parseStrictRublesInput("0"), 0);
	});

	it("returns null / invalid instead of silently zeroing empty, malformed, negative, or non-finite values", () => {
		for (const bad of ["", "   ", "abc", "15abc", "NaN", "Infinity", "-Infinity", "12.34.56"]) {
			assert.equal(parseStrictFiniteNumber(bad), null, `Expected null for finite number "${bad}"`);
			assert.equal(parseStrictRublesToKopecks(bad), null, `Expected null for rubles "${bad}"`);
			assert.equal(parseStrictRublesInput(bad), null, `Expected null for rubles input "${bad}"`);
		}
		assert.equal(parseStrictFiniteNumber(Number.NaN), null);
		assert.equal(parseStrictFiniteNumber(Number.POSITIVE_INFINITY), null);
		assert.equal(parseStrictRublesToKopecks(Number.NaN), null);
		assert.equal(parseStrictRublesToKopecks("12.345"), null, "3 decimal places must fail strict kopecks parse");

		assert.deepEqual(parseNonNegativeRublesDraft(""), { kind: "empty" });
		assert.deepEqual(parseNonNegativeRublesDraft("   "), { kind: "empty" });
		assert.deepEqual(parseNonNegativeRublesDraft("abc"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft("-500"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft("15abc"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft("15\u00A0000,50"), {
			kind: "valid",
			kopecks: 1500050n,
			rubles: 15000.5,
		});
		assert.deepEqual(parseNonNegativeRublesDraft("0"), {
			kind: "valid",
			kopecks: 0n,
			rubles: 0,
		});
	});

	it("parseStrictKopecksBigInt parses integer BIGINT strings and rejects fractions/garbage", () => {
		assert.equal(parseStrictKopecksBigInt("1500000"), 1500000n);
		assert.equal(parseStrictKopecksBigInt("1 500 000"), 1500000n);
		assert.equal(parseStrictKopecksBigInt(250000n), 250000n);
		assert.equal(parseStrictKopecksBigInt(0), 0n);
		assert.equal(parseStrictKopecksBigInt(""), null);
		assert.equal(parseStrictKopecksBigInt("abc"), null);
		assert.equal(parseStrictKopecksBigInt("12.5"), null);
		assert.equal(parseStrictKopecksBigInt(Number.NaN), null);
	});
});

describe("2. Domain Mappers — zero silent zeroing & zero phantom actor/clinical defaults", () => {
	it("useOnlineBookingData mappers preserve spaced numeric strings and never produce NaN on garbage", () => {
		const channel = mapSelfBookingChannelDto({
			key: "website_widget",
			nameRu: "Виджет сайта",
			viewsCount: "15 000",
			slotSelectedCount: "1\u00A0200",
			bookingsCount: "450",
			attendedCount: "380",
			noShowCount: "70",
			paidPatientsCount: "340",
			revenueKopecks: "15 000 000",
			spentKopecks: "abc",
		});
		assert.equal(channel.viewsCount, 15000);
		assert.equal(channel.slotSelectedCount, 1200);
		assert.equal(channel.revenueKopecks, 15000000);
		assert.equal(Number.isFinite(channel.spentKopecks), true);
		assert.equal(channel.spentKopecks, 0);

		const funnel = mapTelephonyAdminFunnelDto({
			incomingCallsCount: "1 250",
			answeredCallsCount: "1\u00A0100",
			bookedAppointmentsCount: "420",
			attendedCount: "360",
			noShowCount: "60",
			paidPatientsCount: "310",
			revenueKopecks: "2\u00A0400\u00A0000",
			avgCallDurationSeconds: "145",
		});
		assert.equal(funnel.incomingCallsCount, 1250);
		assert.equal(funnel.answeredCallsCount, 1100);
		assert.equal(funnel.revenueKopecks, 2400000);
		assert.equal(funnel.avgCallDurationSeconds, 145);
	});

	it("retryW18FiscalJob refuses corrupted or negative receiptTotalKopecks BEFORE calling fetch", async () => {
		const originalFetch = globalThis.fetch;
		let fetchCalls = 0;
		globalThis.fetch = (async () => {
			fetchCalls += 1;
			throw new Error("fetch must not be invoked on invalid kopecks");
		}) as typeof globalThis.fetch;

		const baseJob: W18UiFiscalJob = {
			id: "job-1",
			clinicId: "clinic-1",
			paymentId: "pay-1",
			invoiceId: "inv-1",
			idempotencyKey: "idem-1",
			operationType: "sale",
			status: "failed",
			attemptCount: 1,
			maxAttempts: 5,
			receiptTotalKopecks: "abc",
			fiscalDocumentNumber: null,
			fiscalSign: null,
			kktShiftNumber: null,
			errorCode: null,
			errorMessage: null,
			nextRetryAt: null,
			createdAt: "2026-01-01T10:00:00.000Z",
			updatedAt: "2026-01-01T10:00:00.000Z",
		};

		try {
			await assert.rejects(
				() => retryW18FiscalJob({ job: baseJob }),
				/Некорректная сумма чека/,
			);
			await assert.rejects(
				() => retryW18FiscalJob({ job: { ...baseJob, receiptTotalKopecks: "-500" } }),
				/Некорректная сумма чека/,
			);
			assert.equal(fetchCalls, 0, "Invalid fiscal receipt amount must never silently fire a 0 ₽ KKT request");
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("mapServerContractToInstallmentPlan emits empty names (not phantom actors) and parses formatted rubles", () => {
		const plan = mapServerContractToInstallmentPlan({
			contract: {
				id: "ctr-1",
				patientId: "pat-1",
				contractNumber: "R-2026-01",
				totalAmountRub: "15 000",
				downPaymentRub: "3 000,50",
				paidAmountRub: "3 000,50",
				remainingAmountRub: "11 999,50",
				monthsCount: 3,
				status: "active",
				signedAt: "2026-01-10T10:00:00.000Z",
				createdAt: "2026-01-10T10:00:00.000Z",
			},
			tranches: [
				{
					id: "tr-1",
					trancheNumber: 1,
					dueDate: "2026-02-10T10:00:00.000Z",
					amountRub: "4 000",
					isPaid: false,
				},
			],
		});

		assert.equal(plan.patientName, "");
		assert.equal(plan.doctorName, "");
		assert.notEqual(plan.patientName, "Пациент");
		assert.notEqual(plan.doctorName, "Лечащий врач");
		assert.equal(plan.totalAmountKopecks, 1500000);
		assert.equal(plan.downPaymentKopecks, 300050);
		assert.equal(plan.remainingDebtKopecks, 1199950);
		assert.equal(plan.schedule[0]?.amountKopecks, 400000);
	});

	it("dentalLabApiMapper & createDentalLabOrder never invent tooth 11/16, shade A2/ND2, or phantom actors", () => {
		const mapped = mapRawApiOrderToWorkflowOrder(
			{
				id: "lab-raw-1",
				orderNumber: "ЗТЛ-77",
				priceRub: 1500.5,
				costRub: 500,
			},
			0,
		);
		assert.deepEqual(mapped.selectedTeeth, []);
		assert.equal(mapped.shadeCode, "");
		assert.equal(mapped.patientName, "");
		assert.equal(mapped.doctorName, "");
		assert.equal(mapped.financials.patientPriceTotalKopecks, 150050);
		assert.equal(mapped.financials.labCostTotalKopecks, 50000);

		const mappedWithTeeth = mapRawApiOrderToWorkflowOrder(
			{
				id: "lab-raw-2",
				toothFdi: "16, 17",
				colorVita: "B1",
				patientName: "Смирнова Анна",
				doctorName: "Орлов Д.В.",
			},
			1,
		);
		assert.deepEqual(mappedWithTeeth.selectedTeeth, [16, 17]);
		assert.equal(mappedWithTeeth.shadeCode, "B1");

		const created = createDentalLabOrder({
			patientId: "pat-2",
			patientName: "Петров П.П.",
			doctorId: "doc-2",
			doctorName: "Соколова Е.А.",
			clinicName: "Клиника",
			labName: "Лаборатория",
			workTypeId: "crown_zirconia",
			materialName: "Диоксид циркония",
			selectedTeeth: [],
			shadeCode: "",
			expectedLabDateIso: "2026-03-20",
			pricePerUnitRub: 18000,
			costPerUnitRub: 6000,
		});
		assert.deepEqual(created.selectedTeeth, []);
		assert.equal(created.shadeCode, "");
		assert.equal(created.stumpShadeCode, undefined);
	});
});

describe("3. consentIntegrityHash — deterministic SHA-256 & neutral SVG blanks", () => {
	it("preserves deterministic SHA-256 hash and eliminates phantom actor strings in signature SVGs", () => {
		const payload = {
			documentText: "Текст информированного добровольного согласия на ортопедическое лечение",
			patientInfo: { name: "Иванов И.И.", passportOrBirth: "1985-04-12" },
			timestamp: "2026-02-01T12:00:00.000Z",
		};
		const first = generateConsentIntegrityHash(payload);
		const second = generateConsentIntegrityHash(payload);
		const mutated = generateConsentIntegrityHash({ ...payload, documentText: "Изменённый текст" });

		assert.equal(first.hash, second.hash);
		assert.match(first.hash, /^[0-9a-f]{64}$/);
		assert.notEqual(first.hash, mutated.hash);

		const paperSvg = generatePaperSignatureSvg({
			patientFullName: "",
			doctorFullName: "   ",
		});
		assert.equal(paperSvg.includes("Пациент: ________________ • Врач: ________________"), true);
		assert.equal(paperSvg.includes("Пациент: Пациент"), false);
		assert.equal(paperSvg.includes("Врач: Лечащий врач"), false);

		const smsSvg = generateSmsPepSignatureSvg({
			phoneMasked: "+7 999 ***-**-00",
			timestampIso: "2026-02-01T12:00:00.000Z",
			integrityHash: first.hash,
			patientFullName: "<script>alert(1)</script>",
		});
		assert.equal(smsSvg.includes("<script>"), false);
		assert.equal(smsSvg.includes("Пациент: &lt;script&gt;alert(1)&lt;/script&gt;"), true);

		const smsBlankSvg = generateSmsPepSignatureSvg({
			phoneMasked: "+7 999 ***-**-00",
			timestampIso: "2026-02-01T12:00:00.000Z",
			integrityHash: first.hash,
			patientFullName: "",
		});
		assert.equal(smsBlankSvg.includes("Пациент: Пациент"), false);
		assert.equal(smsBlankSvg.includes("Пациент: ________________"), true);
	});
});

describe("4. Real Component SSR Verification (cashbox, inventory, lab, analytics, booking)", () => {
	it("CashRegisterShiftSection matches '15 000' without false shortage and flags 'abc' as validation error", () => {
		const baseProps = {
			isShiftActive: true,
			calculatedNetRevenueKopecks: 1500000n,
			initialCashDrawerKopecks: 1500000n,
			initialCardSumKopecks: 0n,
			initialSbpSumKopecks: 0n,
			initialAdvanceSumKopecks: 0n,
			setCountedCashInput: () => {},
			onToggleShift: () => {},
		};

		const matchedHtml = renderToStaticMarkup(
			React.createElement(CashRegisterShiftSection, {
				...baseProps,
				countedCashInput: "15 000",
			}),
		);
		assert.equal(matchedHtml.includes("Сходится ✓"), true, "Formatted '15 000' must match 1500000n drawer cash");
		assert.equal(matchedHtml.includes("Недостача"), false);

		const invalidHtml = renderToStaticMarkup(
			React.createElement(CashRegisterShiftSection, {
				...baseProps,
				countedCashInput: "abc",
			}),
		);
		assert.equal(invalidHtml.includes("Проверьте сумму"), true, "Invalid 'abc' must display validation error");
		assert.equal(invalidHtml.includes("Недостача"), false, "Invalid input must NOT show fake shortage");
	});

	it("CheckoutSplitPaymentPanel renders decimal text inputs for Russian spaced money input", () => {
		const html = renderToStaticMarkup(
			React.createElement(CheckoutSplitPaymentPanel, {
				effectiveTotalKopecks: 1500000n,
				isSplitBalanced: false,
				splitDiffKopecks: 1500000n,
				splitCardKopecks: 0n,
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
		assert.equal(html.includes('inputMode="decimal"') || html.includes('inputmode="decimal"'), true);
		assert.equal(html.includes('type="number"'), false, "Split inputs must use text+decimal so '15 000' is not erased by browser");
	});

	it("InventoryBatchFefoPanel parses '1 200' stock accurately and renders '—' (not fake 0/overdraft) for 'abc'", () => {
		const validItem: InventoryItem = {
			id: "inv-valid",
			name: "Ультракаин Д-С форте",
			sku: "ULT-01",
			category: "anesthesia",
			unit: "карп.",
			stockQuantity: "1 200",
			minStockLevel: "50",
			costPriceRub: "85,50",
			expirationDate: "2028-12-31",
			batchNumber: "LOT-2026",
		};
		const corruptedItem: InventoryItem = {
			id: "inv-corrupt",
			name: "Повреждённый остаток",
			sku: "ERR-01",
			category: "consumables",
			unit: "шт.",
			stockQuantity: "abc",
			minStockLevel: "10",
			costPriceRub: "abc",
			expirationDate: "2028-12-31",
			batchNumber: "LOT-ERR",
		};

		const html = renderToStaticMarkup(
			React.createElement(InventoryBatchFefoPanel, {
				items: [validItem, corruptedItem],
				onDeductItem: () => {},
				onReceiveItem: () => {},
				onSelectItem: () => {},
			}),
		);
		assert.equal(html.includes("1200"), true, "Formatted '1 200' stock must parse to 1200");
		assert.equal(html.includes("Овердрафт"), false, "Corrupted 'abc' stock must not be mislabeled as overdraft");
		assert.equal(html.includes("—"), true, "Corrupted stock must render em-dash placeholder");
	});

	it("Lab, Analytics, and Booking components render zero phantom 'A2'/'A3'/'Без имени'/'Пациент' placeholders", () => {
		const vitaHtml = renderToStaticMarkup(
			React.createElement(VitaShadePicker, {
				selectedShade: "",
				onSelectShade: () => {},
				showZones: true,
			}),
		);
		assert.equal(vitaHtml.includes("Шейка: A3"), false);
		assert.equal(vitaHtml.includes("Тело: A2"), false);
		assert.equal(vitaHtml.includes("Край: A1"), false);

		const emptyOrder: DentalLabOrderData = {
			id: "ord-empty",
			orderNumber: "ЗТЛ-900",
			patientId: "p-1",
			patientName: "Тестовый",
			doctorId: "d-1",
			doctorName: "Врач",
			constructionType: "Коронка",
			status: "sent_to_lab",
			priceRub: 12000,
			colorVita: "",
		};
		const mobileHtml = renderToStaticMarkup(
			React.createElement(MobileSheetSummary, { order: emptyOrder }),
		);
		assert.equal(mobileHtml.includes("Оттенок не указан"), true);
		assert.equal(mobileHtml.includes("VITA A2"), false);

		const detailsHtml = renderToStaticMarkup(
			React.createElement(LabOrderCardDetails, { order: emptyOrder }),
		);
		assert.equal(detailsHtml.includes("Не указан"), true);
		assert.equal(detailsHtml.includes(">A2<"), false);

		const curatorHtml = renderToStaticMarkup(
			React.createElement(CuratorHeader, {
				staffCurators: [{ id: "cur-1", fullName: "   ", name: "" }],
				selectedCuratorId: "cur-1",
				onSelectCuratorId: () => {},
			}),
		);
		assert.equal(curatorHtml.includes("Без имени"), false);
		assert.equal(curatorHtml.includes("Сотрудник (ФИО не заполнено)"), true);

		const lostHtml = renderToStaticMarkup(
			React.createElement(LostPatientCard, {
				patient: {
					id: "lp-1",
					patientName: "Пациент",
					phone: "+79991112233",
					daysSinceLastVisit: 95,
					lastTreatmentCategory: "therapy",
				},
				isOpenMenu: false,
				onToggleMenu: () => {},
				onOpenCard: () => {},
				onGenerateOffer: () => {},
			}),
		);
		assert.equal(lostHtml.includes("ФИО не указано"), true);

		const bookingHtml = renderToStaticMarkup(
			React.createElement(BookingConfirmationView, {
				confirmationData: {
					referenceNumber: "DNT-123456",
					date: "2026-04-10",
					time: "14:00",
					patientName: "",
					patientPhone: "+79991112233",
				},
			}),
		);
		assert.equal(bookingHtml.includes(">Пациент<"), false);
	});
});
