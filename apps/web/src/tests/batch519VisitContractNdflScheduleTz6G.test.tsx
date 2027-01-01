/**
 * batch519VisitContractNdflScheduleTz6G.test.tsx
 *
 * 6G behavioral, boundary, BigInt, multi-currency (RUB/KWD/KZT/UZS/JPY), and 3-TZ verification for Batch519:
 * 1. VisitServiceBillingWidget.buildVisitItemsFromBundle uses exact splitKopecks (1000/3 -> 334+333+333, 100/3, count=1, count=0, explicit items).
 * 2. TreatmentPlanContractInstallmentsAndTax enforces 150 000 RUB cap on Code 01 (max 19 500 RUB),
 *    uncapped Code 02 for expensive care, exact splitKopecks installment fallback, and hides RF NDFL for non-RUB clinics.
 * 3. planInsuranceCoverage.basisPointsFromPercent delegates to @dental/shared and rejects invalid/3-decimal inputs.
 * 4. TreatmentPlanContractPrint removes "+7" placeholder, formats non-RUB currencies cleanly without "₽",
 *    and TreatmentPlanContractServicesTable / ActPrintServicesTable / ActPrintServiceRow / MissingPriceAlertHub /
 *    VisitBillingSummarySection / AppointmentCardChips / visitBillingPrint render RUB/KWD/KZT/UZS/JPY without "₽" or "ru-RU".
 * 5. calculateDailyChairDoctorTally evaluates day boundaries in Europe/Samara (2026-12-31T20:30:00Z -> 2027-01-01)
 *    and Asia/Vladivostok (2026-12-31T14:30:00Z -> 2027-01-01) and sums invoice revenue via exact BigInt kopecks.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	kopecksToRubles,
	rublesToKopecks,
	type Appointment,
	type Kopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { buildVisitItemsFromBundle } from "../components/visit/VisitServiceBillingWidget.js";
import { printVisitBillingEstimate } from "../components/visit/visitBillingPrint.js";
import { VisitBillingSummarySection } from "../components/visit/summaryModal/VisitBillingSummarySection.js";
import { TreatmentPlanContractInstallmentsAndTax } from "../components/treatment-plans/TreatmentPlanContractInstallmentsAndTax.js";
import { TreatmentPlanContractFinancialSummary } from "../components/treatment-plans/TreatmentPlanContractFinancialSummary.js";
import { TreatmentPlanContractServicesTable } from "../components/treatment-plans/TreatmentPlanContractServicesTable.js";
import { TreatmentPlanContractPrint } from "../components/treatment-plans/TreatmentPlanContractPrint.js";
import { ActPrintServicesTable } from "../components/treatment-plans/completedActPrint/ActPrintServicesTable.js";
import { MissingPriceAlert } from "../components/treatment-plans/MissingPriceAlertHub.js";
import { basisPointsFromPercent } from "../components/treatment-plans/planInsuranceCoverage.js";
import { calculateDailyChairDoctorTally } from "../components/schedule/freeSlotsModules/chairDoctorOccupancyTally.js";
import {
	AppointmentAdvanceChip,
	AppointmentDebtChip,
} from "../components/schedule/appointmentCardModules/AppointmentCardChips.js";
import { AppointmentCardContainer } from "../components/schedule/appointmentCardModules/AppointmentCardContainer.js";
import {
	baseAppointment,
	createCardProps,
	mockDashboard,
} from "../components/schedule/__tests__/appointmentCardTestFixtures.js";
import { hardwarePrinter } from "../services/hardware/HardwarePrinter.js";
import { defaultClinicI18nStore } from "../i18n/i18nStore.js";
import type { TreatmentPlanItem, TreatmentPlanStage, TreatmentPlanTier } from "../components/treatment-plans/types.js";
import type { DocumentBrandColorPalette } from "../store/documentBrandingStore.js";

const NOOP = () => undefined;

const TEST_PALETTE: DocumentBrandColorPalette = {
	id: "deep_teal",
	name: "Глубокий бирюзовый",
	description: "Тестовая палитра",
	primary: "#0d9488",
	primaryDark: "#0f766e",
	softBg: "#f0fdfa",
	accentBorder: "#99f6e4",
};

const SAMPLE_ITEMS: readonly TreatmentPlanItem[] = [
	{
		id: "it-1",
		name: "Лечение кариеса",
		category: "therapy",
		serviceCode: "A16.07.002",
		code804n: "A16.07.002",
		toothNumber: 16,
		quantity: 1,
		unitPriceRub: 12000,
		discountRub: 500,
		priceRub: 11500,
		phase: 1,
		stageKind: "stage_1_therapy",
	},
];

const SAMPLE_STAGE: TreatmentPlanStage = {
	stageNumber: 1,
	stageKind: "stage_1_therapy",
	title: "Этап 1: Терапия",
	subtitle: "Санация",
	clinicalGoal: "Устранение кариеса",
	items: SAMPLE_ITEMS,
	totalRub: 11500,
	totalKopecks: 1_150_000 as Kopecks,
	estimatedVisits: 1,
	estimatedWeeks: 1,
	order804nCodes: ["A16.07.002"],
};

function makeTier(overrides: Partial<TreatmentPlanTier> = {}): TreatmentPlanTier {
	return {
		tierId: "optimum",
		title: "Оптимум",
		totalRub: 450_000,
		totalKopecks: 45_000_000 as Kopecks,
		durationWeeks: 2,
		durationVisits: 2,
		warrantyYears: 2,
		stages: [SAMPLE_STAGE],
		itemsCount: 1,
		...overrides,
	};
}

function normalizeText(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
}

function sumBundleRubToKopecks(items: readonly { unitPriceRub: number }[]): number {
	return items.reduce((acc, it) => acc + rublesToKopecks(it.unitPriceRub), 0);
}

describe("Batch519 — Visit Package Split, NDFL 150k Cap, Plan Insurance, Schedule TZ & Multi-Currency Print (6G)", () => {
	it("1. buildVisitItemsFromBundle allocates exact kopecks via splitKopecks without losing or adding pennies", () => {
		const split1000 = buildVisitItemsFromBundle(
			{ id: "b1", title: "Пакет 3", priceKopecks: 1000, items: ["Услуга 1", "Услуга 2", "Услуга 3"] },
			100,
		);
		assert.deepEqual(
			split1000.map((it) => rublesToKopecks(it.unitPriceRub)),
			[334, 333, 333],
		);
		assert.equal(sumBundleRubToKopecks(split1000), 1000);

		const split100 = buildVisitItemsFromBundle(
			{ id: "b2", title: "Пакет 100", priceKopecks: 100, items: ["A", "B", "C"] },
			200,
		);
		assert.deepEqual(
			split100.map((it) => rublesToKopecks(it.unitPriceRub)),
			[34, 33, 33],
		);
		assert.equal(sumBundleRubToKopecks(split100), 100);

		const single = buildVisitItemsFromBundle(
			{ id: "b3", title: "Один", priceKopecks: 777, items: [{ title: "Осмотр", code: "A01" }] },
			300,
		);
		assert.equal(single.length, 1);
		assert.equal(sumBundleRubToKopecks(single), 777);
		assert.equal(kopecksToRubles(777), single[0]?.unitPriceRub);

		const empty = buildVisitItemsFromBundle(
			{ id: "b4", title: "Пустой", priceKopecks: 5000, items: [] },
			400,
		);
		assert.deepEqual(empty, []);

		const mixedExplicit = buildVisitItemsFromBundle(
			{
				id: "b5",
				title: "Смешанный",
				priceKopecks: 1000,
				items: [{ title: "Фикс", priceKopecks: 500 }, "Остаток 1", "Остаток 2", "Остаток 3"],
			},
			500,
		);
		assert.deepEqual(
			mixedExplicit.map((it) => rublesToKopecks(it.unitPriceRub)),
			[500, 167, 167, 166],
		);
		assert.equal(sumBundleRubToKopecks(mixedExplicit), 1000);
	});

	it("2. TreatmentPlanContractInstallmentsAndTax enforces 150 000 RUB cap on Code 01, uncapped Code 02, exact installments, and hides NDFL for non-RUB", () => {
		const code01OverCap = normalizeText(
			renderToStaticMarkup(
				<TreatmentPlanContractInstallmentsAndTax
					tier={makeTier({
						ndflDetails: {
							code: "01",
							codeDescription: "Код 01",
							isHighCostCode02: false,
							baseKopecks: 15_000_000 as Kopecks,
							refundKopecks: 1_950_000 as Kopecks,
							refundRub: 19_500,
							finalPriceWithRefundRub: 430_500,
							annualLimitRub: 150_000,
						},
					})}
					finalTotalKopecks={45_000_000 as Kopecks}
					finalTotalRub={450_000}
					installmentMonths={12}
					currencyCode="RUB"
					locale="ru-RU"
				/>,
			),
		);
		assert.ok(code01OverCap.includes("19 500 ₽"), `Expected capped 19 500 ₽, got: ${code01OverCap}`);
		assert.ok(code01OverCap.includes("430 500 ₽"), `Expected net 430 500 ₽, got: ${code01OverCap}`);
		assert.equal(code01OverCap.includes("58 500"), false, "Code 01 must NOT refund 13% of 450 000 ₽");

		// Even when caller omits tier.ndflRefundRub or passes an inflated Code 01 refund, cap at 19 500 ₽.
		const code01Fallback = normalizeText(
			renderToStaticMarkup(
				<TreatmentPlanContractInstallmentsAndTax
					tier={makeTier({ ndflRefundRub: 58_500 })}
					finalTotalKopecks={45_000_000 as Kopecks}
					finalTotalRub={450_000}
					installmentMonths={3}
					currencyCode="RUB"
					locale="ru-RU"
				/>,
			),
		);
		assert.ok(code01Fallback.includes("19 500 ₽"), `Expected inflated Code 01 clamped to 19 500 ₽, got: ${code01Fallback}`);
		assert.equal(code01Fallback.includes("58 500"), false);

		// Code 02 expensive treatment has NO 150 000 ₽ cap: 450 000 * 13% = 58 500 ₽.
		const code02Uncapped = normalizeText(
			renderToStaticMarkup(
				<TreatmentPlanContractInstallmentsAndTax
					tier={makeTier({
						ndflDetails: {
							code: "02",
							codeDescription: "Код 02",
							isHighCostCode02: true,
							baseKopecks: 45_000_000 as Kopecks,
							refundKopecks: 5_850_000 as Kopecks,
							refundRub: 58_500,
							finalPriceWithRefundRub: 391_500,
						},
					})}
					finalTotalKopecks={45_000_000 as Kopecks}
					finalTotalRub={450_000}
					installmentMonths={6}
					currencyCode="RUB"
					locale="ru-RU"
				/>,
			),
		);
		assert.ok(code02Uncapped.includes("58 500 ₽"), `Expected uncapped Code 02 58 500 ₽, got: ${code02Uncapped}`);
		assert.ok(code02Uncapped.includes("391 500 ₽"));

		// Exact splitKopecks installment fallback for 100.00 RUB over 3 months -> 33,34 ₽.
		const oddInstallment = normalizeText(
			renderToStaticMarkup(
				<TreatmentPlanContractInstallmentsAndTax
					tier={makeTier({ totalRub: 100, totalKopecks: 10_000 as Kopecks })}
					finalTotalKopecks={10_000 as Kopecks}
					finalTotalRub={100}
					installmentMonths={3}
					currencyCode="RUB"
					locale="ru-RU"
				/>,
			),
		);
		assert.ok(oddInstallment.includes("33,34 ₽"), `Expected exact 33,34 ₽ installment, got: ${oddInstallment}`);

		// Non-RUB clinic hides Russian NDFL 13% deduction completely and emits zero "₽".
		for (const [currency, locale] of [
			["KWD", "en-US"],
			["KZT", "kk-KZ"],
			["UZS", "uz-Latn-UZ"],
			["JPY", "ja-JP"],
		] as const satisfies readonly (readonly [WorldCurrencyCode, string])[]) {
			const nonRubHtml = renderToStaticMarkup(
				<TreatmentPlanContractInstallmentsAndTax
					tier={makeTier({ totalRub: 12000, totalKopecks: 1_200_000 as Kopecks })}
					finalTotalKopecks={1_200_000 as Kopecks}
					finalTotalRub={12000}
					installmentMonths={12}
					currencyCode={currency}
					locale={locale}
				/>,
			);
			assert.equal(nonRubHtml.includes("contract-ndfl-card"), false, `${currency} must hide RF NDFL card`);
			assert.equal(nonRubHtml.includes("Налоговый вычет"), false, `${currency} must hide RF NDFL text`);
			assert.equal(nonRubHtml.includes("₽"), false, `${currency} must never emit ₽`);
		}
	});

	it("3. planInsuranceCoverage.basisPointsFromPercent delegates to @dental/shared and rejects invalid precision", () => {
		assert.equal(basisPointsFromPercent(0), 0);
		assert.equal(basisPointsFromPercent(12.5), 1250);
		assert.equal(basisPointsFromPercent(100), 10_000);
		assert.equal(basisPointsFromPercent(12.345), null);
		assert.equal(basisPointsFromPercent(-1), null);
		assert.equal(basisPointsFromPercent(100.01), null);
		assert.equal(basisPointsFromPercent(Number.NaN), null);
		assert.equal(basisPointsFromPercent(Number.POSITIVE_INFINITY), null);
	});

	it("4. Print blanks, MissingPriceAlertHub, VisitBillingSummarySection & AppointmentCardChips render RUB/KWD/KZT/UZS/JPY cleanly with zero hardcoded ₽ or +7", async () => {
		const contractKwd = renderToStaticMarkup(
			<TreatmentPlanContractPrint
				isOpen
				tier={makeTier({ totalRub: 11.5, totalKopecks: 11_500 as Kopecks })}
				stages={[SAMPLE_STAGE]}
				patientName="Тестов А.Б."
				patientId="pat-kwd-1"
				doctorFullName="Врач Тест"
				clinicName="Clinic"
				currencyCode="KWD"
				locale="en-US"
				onClose={NOOP}
			/>,
		);
		assert.equal(contractKwd.includes("+7"), false, "Must not render +7 placeholder phone");
		assert.equal(contractKwd.includes("₽"), false, "KWD contract print must not emit ₽");
		assert.equal(contractKwd.includes("Сумма сметы прописью"), false, "KWD contract print must omit RF ruble words");
		assert.ok(contractKwd.includes("KWD") || contractKwd.includes("KD"), `Expected KWD symbol/code in contract print`);
		assert.ok(contractKwd.includes("Цена,"), "Dynamic table header must exist");

		const finKzt = renderToStaticMarkup(
			<TreatmentPlanContractFinancialSummary
				tier={makeTier({ totalRub: 11500, totalKopecks: 1_150_000 as Kopecks })}
				activeStages={[SAMPLE_STAGE]}
				grossTotalRub={12000}
				discountPercent={0}
				discountTotalRub={500}
				bonusPointsDeductedRub={100}
				finalTotalKopecks={1_140_000 as Kopecks}
				finalTotalRub={11400}
				installmentMonths={6}
				currencyCode="KZT"
				locale="kk-KZ"
			/>,
		);
		assert.equal(finKzt.includes("₽"), false, "KZT financial summary must not emit ₽");
		assert.ok(finKzt.includes("₸"), "Expected ₸ in KZT financial summary");

		const tblUzs = renderToStaticMarkup(
			<TreatmentPlanContractServicesTable
				activeStages={[SAMPLE_STAGE]}
				allItemsCount={1}
				viewMode="patient_friendly"
				showMicroConsumables={false}
				setShowMicroConsumables={NOOP}
				currencyCode="UZS"
				locale="uz-Latn-UZ"
			/>,
		);
		assert.equal(tblUzs.includes("₽"), false, "UZS services table must not emit ₽");
		assert.ok(tblUzs.includes("dente-money"), "Services table must keep .dente-money");

		const actJpy = renderToStaticMarkup(
			<ActPrintServicesTable
				visibleProcedures={SAMPLE_ITEMS}
				microConsumables={[SAMPLE_ITEMS[0]!]}
				showMicroConsumables={false}
				palette={TEST_PALETTE}
				grossServicesRub={12000}
				discountTotalRub={500}
				netServicesRub={11500}
				netServicesKopecks={11500 as Kopecks}
				servicesInWords=""
				currencyCode="JPY"
				locale="ja-JP"
			/>,
		);
		assert.equal(actJpy.includes("₽"), false, "JPY act table must not emit ₽");
		assert.equal(actJpy.includes("0,00"), false, "JPY act table must respect 0 minor digits");
		assert.ok(actJpy.includes("¥") || actJpy.includes("￥"), "Expected JPY symbol in ActPrintServicesTable");

		const missingKwd = renderToStaticMarkup(
			<MissingPriceAlert
				item={{ ...SAMPLE_ITEMS[0]!, priceRub: 0, requiresManualPricing: true }}
				variant="full"
				currencyCode="KWD"
				locale="en-US"
			/>,
		);
		assert.equal(missingKwd.includes("₽"), false, "KWD MissingPriceAlert must not emit ₽");
		assert.ok(missingKwd.includes("KWD") || missingKwd.includes("KD"));

		const summaryKzt = renderToStaticMarkup(
			<VisitBillingSummarySection
				isVisitPaid={false}
				paidTenderMethod="card_terminal"
				paidAmountRub={0}
				effectiveTotalDueRub={4500}
				effectiveDepositRub={1200}
				onOpenPaymentModal={NOOP}
				currencyCode="KZT"
				locale="kk-KZ"
			/>,
		);
		assert.equal(summaryKzt.includes("₽"), false, "KZT VisitBillingSummarySection must not emit ₽");
		assert.ok(summaryKzt.includes("₸"));

		const debtKwd = renderToStaticMarkup(
			<AppointmentDebtChip balanceRub={-12.345} appointmentId="a1" currencyCode="KWD" locale="en-US" />,
		);
		const advKzt = renderToStaticMarkup(
			<AppointmentAdvanceChip balanceRub={5000} appointmentId="a2" currencyCode="KZT" locale="kk-KZ" />,
		);
		assert.equal(debtKwd.includes("₽"), false);
		assert.ok(debtKwd.includes("12.345"), `Expected 3 minor digits for KWD, got: ${debtKwd}`);
		assert.equal(advKzt.includes("₽"), false);
		assert.ok(advKzt.includes("₸"));

		const prevCurrency = defaultClinicI18nStore.getSnapshot().currencyCode;
		const prevLocale = defaultClinicI18nStore.getSnapshot().staffUiLocale;
		try {
			defaultClinicI18nStore.setCurrencyCode("KZT");
			await defaultClinicI18nStore.setStaffUiLocale("kk-KZ");
			const cardHtml = renderToStaticMarkup(
				<AppointmentCardContainer {...createCardProps(baseAppointment, mockDashboard)} />,
			);
			assert.equal(cardHtml.includes("₽"), false, "AppointmentCardContainer must follow clinic currency");
			assert.ok(cardHtml.includes("₸"), `Expected ₸ in AppointmentCardContainer, got: ${cardHtml}`);
		} finally {
			defaultClinicI18nStore.setCurrencyCode(prevCurrency);
			await defaultClinicI18nStore.setStaffUiLocale(prevLocale);
		}

		// Verify visitBillingPrint computes line totals via BigInt minor units and respects currency/locale.
		let printedKwd = "";
		const spy = mock.method(hardwarePrinter, "printHtmlWithPopupFallback", (html: string) => {
			printedKwd = html;
			return Promise.resolve({ printed: true });
		});
		try {
			printVisitBillingEstimate({
				services: [{ id: "s1", code804n: "A16", title: "Услуга", quantity: 3, unitPriceRub: 0.1 }],
				totals: {
					rawTotalRub: 0.3,
					discountRub: 0,
					totalDueRub: 0.3,
					effectiveDiscountPercent: 0,
					isWarranty100: false,
					itemsCount: 1,
				},
				clinicLegalName: "Clinic",
				patientName: "Patient",
				doctorName: "Doctor",
				currencyCode: "KWD",
				locale: "en-US",
				referenceDate: "2026-12-31T20:30:00Z",
			});
		} finally {
			spy.mock.restore();
		}
		assert.equal(printedKwd.includes("₽"), false, "KWD print estimate must not emit ₽");
		const tbodyMatch = /<tbody>([\s\S]*?)<\/tbody>/.exec(printedKwd);
		assert.ok(tbodyMatch && tbodyMatch[1], "Expected <tbody> in printed estimate HTML");
		assert.ok(
			tbodyMatch[1].includes("0.300"),
			`Expected exact KWD 0.300 inside <tbody> line-item row, got: ${tbodyMatch[1]}`,
		);
		assert.ok(printedKwd.includes("dente-money"));
	});

	it("5. calculateDailyChairDoctorTally evaluates midnight boundaries in Europe/Samara and Asia/Vladivostok and sums BigInt kopecks exactly", () => {
		const appointments: Appointment[] = [
			{
				id: "appt-samara",
				organizationId: "org-1",
				patientId: "pat-1",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				// 2026-12-31T20:30:00Z == 2027-01-01T00:30:00+04:00 (Samara), 2026-12-31T23:30:00+03:00 (Moscow)
				startsAt: "2026-12-31T20:30:00Z",
				endsAt: "2026-12-31T21:30:00Z",
				status: "completed",
				reason: null,
				comment: null,
			},
			{
				id: "appt-vvo",
				organizationId: "org-1",
				patientId: "pat-2",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				// 2026-12-31T14:30:00Z == 2027-01-01T00:30:00+10:00 (Vladivostok), 2026-12-31T18:30:00+04:00 (Samara)
				startsAt: "2026-12-31T14:30:00Z",
				endsAt: "2026-12-31T15:30:00Z",
				status: "confirmed",
				reason: null,
				comment: null,
			},
		];
		const chairs = [{ id: "chair-1", name: "Кабинет 1", active: true }];
		const invoices = [
			{ appointmentId: "appt-samara", totalKopecks: 10n, status: "paid" },
			{ appointmentId: "appt-samara", totalRub: 0.2, status: "paid" },
			{ appointmentId: "appt-vvo", totalRub: 100.1, status: "issued" },
			{ appointmentId: "appt-vvo", amountRub: 0.2, status: "issued" },
			{ appointmentId: "appt-samara", totalKopecks: 999_999n, status: "voided" },
		];

		// Europe/Samara: 2026-12-31 contains appt-vvo only; 2027-01-01 contains appt-samara only.
		const samaraOldYear = calculateDailyChairDoctorTally({
			dateKey: "2026-12-31",
			appointments,
			chairs,
			invoices,
			clinicTimezone: "Europe/Samara",
		});
		const samaraNewYear = calculateDailyChairDoctorTally({
			dateKey: "2027-01-01",
			appointments,
			chairs,
			invoices,
			clinicTimezone: "Europe/Samara",
		});
		assert.equal(samaraOldYear.totalAppointmentsCount, 1);
		assert.equal(samaraOldYear.totalRevenueRub, 100.3);
		assert.equal(samaraNewYear.totalAppointmentsCount, 1);
		assert.equal(samaraNewYear.totalRevenueRub, 0.3);

		// Asia/Vladivostok: BOTH instants are on 2027-01-01!
		const vvoOldYear = calculateDailyChairDoctorTally({
			dateKey: "2026-12-31",
			appointments,
			chairs,
			invoices,
			clinicTimezone: "Asia/Vladivostok",
		});
		const vvoNewYear = calculateDailyChairDoctorTally({
			dateKey: "2027-01-01",
			appointments,
			chairs,
			invoices,
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(vvoOldYear.totalAppointmentsCount, 0);
		assert.equal(vvoOldYear.totalRevenueRub, 0);
		assert.equal(vvoNewYear.totalAppointmentsCount, 2);
		assert.equal(vvoNewYear.totalRevenueRub, 100.6);
		assert.equal(vvoNewYear.chairs[0]?.totalRevenueRub, 100.6);
		assert.equal(vvoNewYear.doctors[0]?.totalRevenueRub, 100.6);
	});
});
