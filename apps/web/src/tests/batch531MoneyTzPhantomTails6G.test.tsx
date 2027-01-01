import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { toExactKopecks } from "@dental/shared";
import { MissingPriceInlineEditor } from "../components/treatment-plans/MissingPriceInlineEditor";
import { TreatmentPlanContractSignatures } from "../components/treatment-plans/TreatmentPlanContractSignatures";
import { calculateActFinancials } from "../components/treatment-plans/completedActPrint/actFinancialCalculations";
import {
	buildTreatmentRoadmapLayout,
	buildTreatmentRoadmapPrintSvgHtml,
} from "../components/treatment-plans/treatmentRoadmapLayout";
import { ScheduleGridFooter } from "../components/schedule/grid/ScheduleGridFooter";
import { AppointmentCardContainer } from "../components/schedule/appointmentCardModules/AppointmentCardContainer";
import { DmsRegistryExportTab } from "../components/insurance/studio/DmsRegistryExportTab";
import { ReceiptPrintItems } from "../components/finance/receiptPrintModules/ReceiptPrintItems";
import { ReceiptPrintPayments } from "../components/finance/receiptPrintModules/ReceiptPrintPayments";
import type { FiscalReceipt54FzResult } from "../components/finance/fiscalReceiptEngine";
import { PayrollSummaryTable } from "../components/payroll/PayrollSummaryTable";
import {
	calculateDoctorPayrollSummary,
	type PayrollDoctorProfile,
	type PayrollServiceOrder,
} from "../components/payroll/payrollCatalogData";
import { calculateItemPriceDiff } from "../components/catalog/mappingDiff/panes/usePriceDiffPanesState";
import { PriceDiffComparisonRow } from "../components/catalog/mappingDiff/panes/PriceDiffComparisonRow";
import { submitWaitlistRequest } from "../components/booking/engine/bookingSubmissionEngine";
import type { TreatmentPlanTier, CompletedWorksActAndWriteOffData } from "../components/treatment-plans/types";
import type { IngestedMappingItem } from "../components/catalog/mappingDiff/types";
import { baseAppointment, createCardProps, mockDashboard } from "../components/schedule/__tests__/appointmentCardTestFixtures";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { createI18nStore } from "../i18n/i18nStore";

const NOOP = () => {};

function normSpaces(str: string): string {
	return str.replace(/[\u00a0\u202f]/g, " ");
}

const SAMPLE_TIER: TreatmentPlanTier = {
	id: "optimum",
	title: "Оптимум",
	subtitle: "Сбалансированный",
	badge: "",
	totalRub: 15000,
	totalKopecks: toExactKopecks(1_500_000),
	durationWeeks: 2,
	durationVisits: 2,
	warrantyYears: 2,
	materialsHeadline: "Композит",
	benefits: [],
	isRecommended: true,
};

function makeReceiptForB531(): FiscalReceipt54FzResult {
	return {
		receiptNumber: "B531-1",
		receiptDateIso: "2027-01-01T10:00:00.000Z",
		receiptDateRu: "01.01.2027",
		fnSerial: "7284440500998877",
		fiscalDocumentNumber: "10",
		fiscalSign: "123456",
		shiftNumber: 1,
		cashierFullName: "Кассир",
		clinicLegalName: "Test Clinic",
		clinicInn: "7700000000",
		clinicAddress: "Street 1",
		taxationSystem: "usn_income",
		taxationSystemName: "УСН",
		customerContact: "",
		patientName: "Patient B531",
		patientId: "pat-531",
		items: [
			{
				id: "it-med",
				name: "Консультация",
				quantity: 1,
				unitPriceKopecks: toExactKopecks(10_000),
				discountKopecks: toExactKopecks(0),
				amountKopecks: toExactKopecks(10_000),
				vatRate: "vat_none",
				taxRateKopecks: toExactKopecks(0),
				paymentSubject: "service",
				taxDeductionCategory: "1",
				isRetail: false,
			},
			{
				id: "it-ret",
				name: "Ирригатор",
				quantity: 2,
				unitPriceKopecks: toExactKopecks(12_345),
				discountKopecks: toExactKopecks(1_000),
				amountKopecks: toExactKopecks(23_690),
				vatRate: "vat_22",
				taxRateKopecks: toExactKopecks(4_272),
				paymentSubject: "commodity",
				taxDeductionCategory: "1",
				isRetail: true,
			},
		],
		payments: {
			cashRub: 10,
			cashKopecks: toExactKopecks(10_000),
			receivedCashRub: 15,
			receivedCashKopecks: toExactKopecks(15_000),
			changeRub: 5,
			changeKopecks: toExactKopecks(5_000),
			isCashShortage: false,
			cashShortageRub: 0,
			cardRub: 23.69,
			cardKopecks: toExactKopecks(23_690),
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
			totalRub: 33.69,
			totalKopecks: toExactKopecks(33_690),
			allocatedKopecks: toExactKopecks(33_690),
			remainingKopecks: toExactKopecks(0),
			isFullyAllocated: true,
			isOverallocated: false,
		},
		totalRub: 33.69,
		totalKopecks: toExactKopecks(33_690),
		grossRub: 34.69,
		grossKopecks: toExactKopecks(34_690),
		taxRateKopecks: toExactKopecks(4_272),
		vat22Kopecks: toExactKopecks(4_272),
		vatByRateKopecks: { vat_22: toExactKopecks(4_272) },
		medicalTotalKopecks: toExactKopecks(10_000),
		retailTotalKopecks: toExactKopecks(23_690),
		hasMixedItems: true,
		taxDeductionCategory: "1",
		ofdUrl: "",
		operationType: "income",
		operationTypeName: "Приход",
	};
}

describe("Batch531 — Money / TZ / Phantom Tails 6G Suite", () => {
	it("1. MissingPriceInlineEditor respects KWD (3 decimals), JPY/UZS (0 display), and RUB with neutral aria-label", () => {
		const ref: React.RefObject<HTMLInputElement | null> = { current: null };
		const kwdHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(MissingPriceInlineEditor, {
					itemId: "i1",
					inputRef: ref,
					inputPrice: "",
					setInputPrice: NOOP,
					error: null,
					setError: NOOP,
					handleKeyDown: NOOP,
					handleSavePrice: NOOP,
					setIsEditing: NOOP,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(kwdHtml.includes("₽"), false);
		assert.equal(kwdHtml.includes("в рублях"), false);
		assert.ok(kwdHtml.includes('aria-label="Цена услуги (KWD)"'));
		assert.ok(kwdHtml.includes('placeholder="0.000"'));
		assert.ok(kwdHtml.includes('inputMode="decimal"'));

		const jpyHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(MissingPriceInlineEditor, {
					itemId: "i2",
					inputRef: ref,
					inputPrice: "",
					setInputPrice: NOOP,
					error: null,
					setError: NOOP,
					handleKeyDown: NOOP,
					handleSavePrice: NOOP,
					setIsEditing: NOOP,
					currencyCode: "JPY",
					locale: "ja-JP",
				}),
			),
		);
		assert.equal(jpyHtml.includes("₽"), false);
		assert.ok(jpyHtml.includes('placeholder="0"'));
		assert.ok(jpyHtml.includes('inputMode="numeric"'));

		const rubHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(MissingPriceInlineEditor, {
					itemId: "i3",
					inputRef: ref,
					inputPrice: "",
					setInputPrice: NOOP,
					error: null,
					setError: NOOP,
					handleKeyDown: NOOP,
					handleSavePrice: NOOP,
					setIsEditing: NOOP,
					currencyCode: "RUB",
					locale: "ru-RU",
				}),
			),
		);
		assert.ok(rubHtml.includes("0 ₽"));
		assert.equal(rubHtml.includes("в рублях"), false);
		assert.ok(rubHtml.includes('aria-label="Цена услуги (₽)"'));
	});

	it("2. TreatmentPlanContractSignatures formats agreedAtIso in clinicTimezone and effectiveLocale (midnight boundary)", () => {
		const iso = "2026-12-31T20:30:00.000Z";
		const mskHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanContractSignatures, {
				tier: SAMPLE_TIER,
				doctorFullName: "Д-р Тестов",
				qrPayload: "https://example.test/p",
				patientName: "Пациент",
				clinicTimezone: "Europe/Moscow",
				locale: "ru-RU",
				signedAgreement: {
					patientId: "p1",
					patientName: "Пациент",
					planTierId: "optimum",
					planTitle: "Оптимум",
					totalAmountRub: 15000,
					signatureBase64: "data:image/png;base64,AAA",
					agreedAtIso: iso,
					doctorFullName: "Д-р Тестов",
					clinicName: "Клиника",
					termsAccepted: true,
				},
			}),
		);
		assert.ok(mskHtml.includes("31.12.2026 23:30"), `Expected MSK 31.12.2026 23:30 in: ${mskHtml}`);

		const vvoHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanContractSignatures, {
				tier: SAMPLE_TIER,
				doctorFullName: "Д-р Тестов",
				qrPayload: "https://example.test/p",
				patientName: "Пациент",
				clinicTimezone: "Asia/Vladivostok",
				locale: "ru-RU",
				signedAgreement: {
					patientId: "p1",
					patientName: "Пациент",
					planTierId: "optimum",
					planTitle: "Оптимум",
					totalAmountRub: 15000,
					signatureBase64: "data:image/png;base64,AAA",
					agreedAtIso: iso,
					doctorFullName: "Д-р Тестов",
					clinicName: "Клиника",
					termsAccepted: true,
				},
			}),
		);
		assert.ok(vvoHtml.includes("01.01.2027 06:30"), `Expected Vladivostok 01.01.2027 06:30 in: ${vvoHtml}`);

		const invalidHtml = renderToStaticMarkup(
			React.createElement(TreatmentPlanContractSignatures, {
				tier: SAMPLE_TIER,
				doctorFullName: "Д-р Тестов",
				qrPayload: "https://example.test/p",
				patientName: "Пациент",
				clinicTimezone: "Europe/Moscow",
				locale: "en-US",
				signedAgreement: {
					patientId: "p1",
					patientName: "Пациент",
					planTierId: "optimum",
					planTitle: "Оптимум",
					totalAmountRub: 15000,
					signatureBase64: "data:image/png;base64,AAA",
					agreedAtIso: "not-a-date",
					doctorFullName: "Д-р Тестов",
					clinicName: "Клиника",
					termsAccepted: true,
				},
			}),
		);
		assert.equal(invalidHtml.includes("Invalid Date"), false);
		assert.ok(invalidHtml.includes(">—</span>"));
	});

	it("3. actFinancialCalculations uses exact BigInt kopecks without IEEE-754 float drift", () => {
		const actData: CompletedWorksActAndWriteOffData = {
			actNumber: "ACT-531",
			actDate: "2027-01-01",
			contractNumber: "CNT-531",
			patientId: "pat-1",
			patientName: "Пациент",
			doctorFullName: "Д-р Тестов",
			clinicName: "Клиника",
			stageNumber: 1,
			stageTitle: "Терапия",
			completedProcedures: [
				{
					id: "p1",
					name: "Пломба",
					priceRub: 0.1,
					unitPriceRub: 0.1,
					discountRub: 0.1,
					quantity: 3,
					stageKind: "stage_1_therapy",
				},
				{
					id: "p2",
					name: "Полировка",
					priceRub: 0.2,
					unitPriceRub: 0.2,
					discountRub: 0.2,
					quantity: 1,
					stageKind: "stage_1_therapy",
				},
				{
					id: "p3",
					name: "Позиция 19.99 x 3",
					priceRub: 19.99,
					unitPriceRub: 19.99,
					discountRub: 0,
					quantity: 3,
					stageKind: "stage_1_therapy",
				},
				{
					id: "p4",
					name: "Гель 0.5 x 10.01",
					priceRub: 10.01,
					unitPriceRub: 10.01,
					discountRub: 0,
					quantity: 1.5,
					stageKind: "stage_1_therapy",
				},
			],
			writtenOffMaterials: [],
			totalServiceRub: 75.2,
			totalServiceKopecks: toExactKopecks(7549),
			totalMaterialCostRub: 10,
			totalMaterialCostKopecks: toExactKopecks(1005),
			marginRub: 65.44,
			marginPercent: 86.7,
			status: "signed",
			createdAtIso: "2027-01-01T10:00:00.000Z",
		};
		const fin = calculateActFinancials(actData);
		// 30 + 20 + 5997 + round(1001 * 1.5 = 1501.5 -> 1502) = 7549 kop exactly
		assert.equal(fin.grossServicesKopecks, 7549);
		assert.equal(fin.grossServicesRub, 75.49);
		// 10 + 20 = 30 kop exactly (no 0.30000000000000004!)
		assert.equal(fin.discountTotalKopecks, 30);
		assert.equal(fin.discountTotalRub, 0.3);
		assert.equal(fin.netServicesKopecks, 7549);
		assert.ok(fin.servicesInWords.includes("49 копеек"));
		assert.ok(fin.materialsInWords.includes("05 копеек"));
	});

	it("4. treatmentRoadmapLayout delegates default formatting to active currency/locale via formatMinorDisplayMoney", () => {
		const stages = [
			{
				stageNumber: 1,
				title: "Consultation",
				totalKopecks: 12_345n,
				status: "next" as const,
			},
		];
		const kwdLayout = buildTreatmentRoadmapLayout(stages, {
			currencyCode: "KWD",
			locale: "en-KW",
		});
		assert.ok(kwdLayout);
		assert.equal(kwdLayout.totalFormatted.includes("₽"), false);
		assert.ok(kwdLayout.totalFormatted.includes("12.345"));
		assert.ok(kwdLayout.totalFormatted.includes("KWD"));

		const kwdHtml = buildTreatmentRoadmapPrintSvgHtml(stages, {
			currencyCode: "KWD",
			locale: "en-KW",
		});
		assert.equal(kwdHtml.includes("₽"), false);
		assert.ok(kwdHtml.includes("12.345"));

		const uzsLayout = buildTreatmentRoadmapLayout(stages, {
			currencyCode: "UZS",
			locale: "uz-Latn-UZ",
		});
		assert.ok(uzsLayout);
		assert.equal(uzsLayout.totalFormatted.includes("₽"), false);
		assert.ok(uzsLayout.totalFormatted.includes("123"));
	});

	it("5. ScheduleGridFooter formats non-RUB revenue and masked placeholder without hardcoded ₽", () => {
		const kwdFooter = normSpaces(
			renderToStaticMarkup(
				React.createElement(ScheduleGridFooter, {
					dailyTally: {
						totalAppointmentsCount: 2,
						clinicOccupancyPercent: 50,
						totalDurationMinutes: 60,
						totalRevenueRub: 12.345,
					},
					effectiveChairs: [{ id: "c1", name: "Room 1" }],
					handleCopyWeekShiftsToNextWeek: NOOP,
					showRevenue: true,
					handleToggleShowRevenue: NOOP,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(kwdFooter.includes("₽"), false);
		assert.ok(kwdFooter.includes("12.345"));
		assert.ok(kwdFooter.includes("KWD"));

		const kwdMasked = normSpaces(
			renderToStaticMarkup(
				React.createElement(ScheduleGridFooter, {
					dailyTally: {
						totalAppointmentsCount: 2,
						clinicOccupancyPercent: 50,
						totalDurationMinutes: 60,
						totalRevenueRub: 12.345,
					},
					effectiveChairs: [{ id: "c1", name: "Room 1" }],
					handleCopyWeekShiftsToNextWeek: NOOP,
					showRevenue: false,
					handleToggleShowRevenue: NOOP,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(kwdMasked.includes("₽"), false);
		assert.ok(kwdMasked.includes("•••••• KWD"));

		const rubExact = normSpaces(
			renderToStaticMarkup(
				React.createElement(ScheduleGridFooter, {
					dailyTally: {
						totalAppointmentsCount: 1,
						clinicOccupancyPercent: 25,
						totalDurationMinutes: 30,
						totalRevenueRub: 45000,
						totalRevenueKopecks: 4_500_050n,
					},
					effectiveChairs: [{ id: "c1", name: "Кабинет 1" }],
					handleCopyWeekShiftsToNextWeek: NOOP,
					showRevenue: true,
					handleToggleShowRevenue: NOOP,
					currencyCode: "RUB",
					locale: "ru-RU",
				}),
			),
		);
		assert.ok(rubExact.includes("45 000,50 ₽"));
	});

	it("6. AppointmentCardContainer never fabricates phantom 'Кабинет 1' when chair is absent", () => {
		const dashNoChairs = {
			...mockDashboard,
			clinicSettings: {
				...mockDashboard.clinicSettings,
				chairs: [],
			},
		};
		const apptNoChair = { ...baseAppointment, chairId: null };
		const html = renderToStaticMarkup(
			React.createElement(AppointmentCardContainer, createCardProps(apptNoChair, dashNoChairs)),
		);
		assert.equal(html.includes("Кабинет 1"), false, "Must NOT invent phantom 'Кабинет 1' when chair is missing");
		assert.ok(html.includes(">—</span>"), "Must render neutral '—' when chair is missing");
	});

	it("7. DmsRegistryExportTab preserves null money as '—' (never '0 ₽') and supports non-RUB currencies", () => {
		const html = normSpaces(
			renderToStaticMarkup(
				React.createElement(DmsRegistryExportTab, {
					registryRecords: [
						{
							id: "dms-null-row",
							visitDate: "2027-01-01",
							patientFullName: "Пациент Без Сумм",
							policyNumber: "POL-1",
							serviceName: "Консультация",
						},
						{
							id: "dms-kwd-row",
							visitDate: "2027-01-01",
							patientFullName: "Пациент KWD",
							policyNumber: "POL-2",
							serviceName: "Осмотр",
							totalPriceKopecks: 12_345,
							dmsCoveredKopecks: 0,
							patientPaidKopecks: -12_345,
						},
					],
					onExportCsv: NOOP,
					onPrintAct: NOOP,
					formatDisplayRub: (r) => `${r} ₽`,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(html.includes("₽"), false);
		assert.ok(html.includes("12.345"));
		assert.ok(/[-−](?:KWD\s+)?12\.345/.test(html), `Expected negative correction sign preserved in: ${html}`);
		assert.ok(html.includes("KWD 0") || html.includes("0 KWD"), `Explicit 0 must stay formatted as 0 KWD in: ${html}`);
		assert.ok((html.match(/>—</g) ?? []).length >= 3, "Missing total/dms/patientPaid must render '—', not 0");
	});

	it("8. ReceiptPrintItems & ReceiptPrintPayments format KWD 3 minor digits while preserving B509 vat_22 labels", () => {
		const receipt = makeReceiptForB531();
		const itemsHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(ReceiptPrintItems, {
					items: receipt.items,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(itemsHtml.includes("₽"), false);
		assert.ok(itemsHtml.includes("12.345"));
		assert.ok(itemsHtml.includes("23.690"));
		assert.ok(itemsHtml.includes("4.272"));
		assert.ok(itemsHtml.includes("НДС 22%"));

		const paymentsHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(ReceiptPrintPayments, {
					receipt,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(paymentsHtml.includes("₽"), false);
		assert.ok(paymentsHtml.includes("33.690"));
		assert.ok(paymentsHtml.includes("4.272"));
		assert.ok(paymentsHtml.includes("НДС 22%"));
		assert.ok(paymentsHtml.includes("Товары розницы (НДС 22%)"));

		// Verify negative refund/correction sign is preserved without dropping minus
		const returnReceipt: FiscalReceipt54FzResult = {
			...receipt,
			operationType: "income_return",
			operationTypeName: "Возврат прихода",
			totalKopecks: toExactKopecks(-12_345),
			vatByRateKopecks: { vat_22: toExactKopecks(2_226) },
			hasMixedItems: false,
		};
		const returnHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(ReceiptPrintPayments, {
					receipt: returnReceipt,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(returnHtml.includes("₽"), false);
		assert.ok(returnHtml.includes("Итого к возврату"));
		assert.ok(/[-−](?:KWD\s+)?12\.345/.test(returnHtml), `Expected negative sign preserved in: ${returnHtml}`);
		assert.ok(returnHtml.includes("2.226"));
		assert.ok(returnHtml.includes("НДС 22%"));
	});

	it("9. PayrollSummaryTable passes currencyCode/locale & calculateDoctorPayrollSummary reports honest negativeCarryOverKopecks", () => {
		const doc: PayrollDoctorProfile = {
			id: "doc-carry",
			name: "Д-р Долгов",
			initials: "ДД",
			specialtyId: "therapy",
			specialtyTitleRu: "Терапевт",
			commissionPercent: 30,
			commissionRateConfigured: true,
			payoutModel: "percentage",
			defaultShiftRateKop: 0,
			minGuaranteeMonthlyKop: 0,
			taxRegime: "employee",
		};
		const ord: PayrollServiceOrder = {
			id: "ord-c1",
			orderNumber: "ORD-1",
			dateIso: "2027-01-01",
			patientName: "P1",
			medicalCardNumber: "1",
			serviceNameRu: "Услуга",
			category: "therapy",
			categoryLabelRu: "Терапия",
			grossKopecks: 100_000,
			labCostKopecks: 0,
			materialCostKopecks: 0,
			isPaid54Fz: true,
			paidKopecks: 100_000,
			doctorId: "doc-carry",
		};
		// accrued 30_000, ndfl 3_900, advance 50_000 -> raw = -23_900 -> payout 0, carryOver 23_900
		const summary = calculateDoctorPayrollSummary({
			orders: [ord],
			doctor: doc,
			advanceKop: 50_000,
		});
		assert.equal(summary.doctorAccruedKopecks, 30_000);
		assert.equal(summary.ndfl13TaxKopecks, 3_900);
		assert.equal(summary.payoutKopecks, 0);
		assert.equal(summary.negativeCarryOverKopecks, 23_900);

		const exactZero = calculateDoctorPayrollSummary({
			orders: [ord],
			doctor: doc,
			advanceKop: 26_100,
		});
		assert.equal(exactZero.payoutKopecks, 0);
		assert.equal(exactZero.negativeCarryOverKopecks, 0);

		const tableKwd = normSpaces(
			renderToStaticMarkup(
				React.createElement(PayrollSummaryTable, {
					rows: [{ doctor: doc, summary }],
					hasOrders: true,
					onSelectDoctorDetails: NOOP,
					currencyCode: "KWD",
					locale: "en-KW",
				}),
			),
		);
		assert.equal(tableKwd.includes("₽"), false);
		assert.ok(tableKwd.includes("KWD"));
		assert.ok(tableKwd.includes("100"));
	});

	it("10. usePriceDiffPanesState preserves missing prices as null/'—' instead of 0 and bookingSubmissionEngine omits phantom 'Координатор клиники'", async () => {
		const missingPriceItem: IngestedMappingItem = {
			id: "md-null",
			sourceLineNumber: 1,
			rawLine: "Консультация —",
			cleanedTitle: "Консультация",
			code804n: "B01.065.001",
			statutoryTitle804n: "Приём врача",
			category: "therapy",
			specialty: "therapist",
			priceRub: Number.NaN,
			priceKopecks: Number.NaN,
			confidence: 0.9,
			confidenceKind: "exact_code",
			suggestedAction: "update_existing",
			matchedExistingPriceRub: 1500,
			isApproved: true,
		};

		const diff = calculateItemPriceDiff(missingPriceItem);
		assert.equal(diff.trend, "unknown");
		assert.equal(diff.newPriceRub, null);
		assert.equal(diff.newPriceKopecks, null);
		assert.equal(diff.deltaKopecks, null);

		const kwdStore = createI18nStore({ staffUiLocale: "en-US", currencyCode: "KWD" });
		const rowHtml = normSpaces(
			renderToStaticMarkup(
				React.createElement(
					ClinicLocaleProvider,
					{ store: kwdStore, syncDocumentDir: false },
					React.createElement(PriceDiffComparisonRow, {
						item: missingPriceItem,
						diffResult: diff,
						formatPrice: (r) => `${r} ₽`,
						currencyCode: "KWD",
						locale: "en-KW",
					}),
				),
			),
		);
		assert.equal(rowHtml.includes("Гарантия"), false);
		assert.equal(rowHtml.includes("₽"), false);
		assert.ok((rowHtml.match(/>—</g) ?? []).length >= 2);

		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ data: { waitlistId: "WL-B531" } }), {
				status: 201,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;
		try {
			const res = await submitWaitlistRequest({
				organizationId: "11111111-1111-4111-8111-111111111111",
				apiBaseUrl: "http://127.0.0.1:4000/api/public/booking",
				patientName: "Тест",
				patientPhone: "+79990001122",
				selectedDate: "2027-01-02",
				selectedDoctor: null,
				selectedBranch: { id: "b1", name: "Branch", address: "Addr", phone: "+79990001122" },
				referenceNumber: "LOCAL",
				hasAgreedToPrivacy: true,
			});
			assert.equal(res.referenceNumber, "WL-B531");
			assert.equal(res.doctor.fullName, "");
			assert.equal(res.doctor.fullName.includes("Координатор"), false);
			assert.equal(res.doctor.rating, 0);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
