import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	safeDivide,
	safePercentWidth,
	escapeCsvField,
	formatCsvRow,
	buildRfc4180Csv,
	generateManagerReportsCsv,
} from "../components/analytics/analyticsCsvUtils.js";
import { generateDoctorPayrollCsv } from "../components/payroll/exports/payrollCsvExporter.js";
import { exportFunnelReportCsv } from "../components/leads/leadsFunnelExport.js";
import { exportDoseJournalToCsv } from "../components/radiology/doseSheet/radiationDoseCsvExport.js";
import { exportLoyaltyLedgerToCsv } from "../components/loyalty/loyaltyCatalogData.js";
import { exportWaybillToCsv } from "../components/inventory/acceptanceWaybills/acceptanceWaybillCsvExport.js";

describe("reportsCsvExport — RFC 4180 CSV Engine & Safe Division (Mandates 8d, 8e, 8n)", () => {
	it("safeDivide guarantees 0 occurrences of division by zero", () => {
		// Valid cases
		assert.strictEqual(safeDivide(100, 20), 5);
		assert.strictEqual(safeDivide(0, 100), 0);
		assert.strictEqual(safeDivide(7, 2), 3.5);

		// Division by zero
		assert.strictEqual(safeDivide(100, 0), null);
		assert.strictEqual(safeDivide(0, 0), null);
		assert.strictEqual(safeDivide(100, 0, 0), 0);

		// Null and undefined
		assert.strictEqual(safeDivide(null, 10), null);
		assert.strictEqual(safeDivide(10, null), null);
		assert.strictEqual(safeDivide(undefined, undefined), null);

		// Non-finite
		assert.strictEqual(safeDivide(NaN, 10), null);
		assert.strictEqual(safeDivide(10, Infinity), null);
		assert.strictEqual(safeDivide(Infinity, 10), null);
	});

	it("safePercentWidth produces valid integer percentages bounded by min/max", () => {
		assert.strictEqual(safePercentWidth(50, 100), 50);
		assert.strictEqual(safePercentWidth(1, 1000), 2); // clamped to minPercent 2
		assert.strictEqual(safePercentWidth(200, 100), 100); // clamped to maxPercent 100

		// Zero total or value
		assert.strictEqual(safePercentWidth(0, 100), 2);
		assert.strictEqual(safePercentWidth(100, 0), 2);
		assert.strictEqual(safePercentWidth(null, 100), 2);
		assert.strictEqual(safePercentWidth(100, undefined), 2);
	});

	it("escapeCsvField follows RFC 4180 escaping rules", () => {
		assert.strictEqual(escapeCsvField("простой текст"), "простой текст");
		assert.strictEqual(escapeCsvField(123), "123");
		assert.strictEqual(escapeCsvField(null), "");
		assert.strictEqual(escapeCsvField(undefined), "");

		// Field with quotes
		assert.strictEqual(escapeCsvField('ООО "Клиника"'), '"ООО ""Клиника"""');

		// Field with commas and semicolons
		assert.strictEqual(escapeCsvField("Иванов, Иван"), '"Иванов, Иван"');
		assert.strictEqual(escapeCsvField("Терапия; Хирургия"), '"Терапия; Хирургия"');

		// Field with CRLF
		assert.strictEqual(escapeCsvField("Строка 1\nСтрока 2"), '"Строка 1\nСтрока 2"');
	});

	it("buildRfc4180Csv prepends UTF-8 BOM and separates rows with CRLF", () => {
		const rows = [
			["ID", "Название", "Цена"],
			[1, 'Коронка "Цирконий"', 15000],
			[2, "Удаление зуба", 2500],
		];
		const csv = buildRfc4180Csv(rows, ";");

		// Starts with UTF-8 BOM \uFEFF
		assert.ok(csv.startsWith("\uFEFF"), "Starts with UTF-8 BOM for Windows Excel");

		// Uses CRLF \r\n
		assert.ok(csv.includes("\r\n"), "Uses RFC 4180 CRLF line terminators");
		assert.ok(!csv.includes("\r\r"), "No duplicate CR");

		// Contains escaped quote
		assert.ok(csv.includes('""Цирконий""'), "Properly doubles internal quotes");
	});

	it("generateManagerReportsCsv generates full multi-section report without throwing on empty data", () => {
		const emptyCsv = generateManagerReportsCsv({
			period: { from: "2026-07-01", to: "2026-07-31" },
			summary: null,
			services: null,
			receivables: null,
			scheduleLoad: null,
		});

		assert.ok(emptyCsv.startsWith("\uFEFF"), "Has BOM");
		assert.ok(emptyCsv.includes("Отчёт руководителя клиники"), "Header is present");
		assert.ok(emptyCsv.includes("2026-07-01 — 2026-07-31"), "Period is present");
	});

	it("generateManagerReportsCsv includes revenue, doctors, services, and receivables", () => {
		const csv = generateManagerReportsCsv({
			period: { from: "2026-07-01", to: "2026-07-31" },
			summary: {
				period: { from: "2026-07-01", to: "2026-07-31" },
				revenue: {
					granularity: "day",
					points: [
						{
							bucket: "2026-07-01",
							revenueRub: 50000,
							paymentCount: 5,
							payingPatients: 4,
						},
					],
					totalRub: 50000,
					isEmpty: false,
				},
				doctors: {
					rows: [
						{
							doctorUserId: "doc-1",
							doctorName: "Д-р Смирнов А.В.",
							revenueRub: 50000,
							appointmentsTotal: 5,
							appointmentsCompleted: 4,
							appointmentsCancelled: 1,
							appointmentsNoShow: 0,
							completionRate: 0.8,
							noShowRate: 0,
							averageTicketRub: 12500,
							marginRub: null,
						},
					],
					unattributedRevenueRub: 0,
					attributionNote: "",
					isEmpty: false,
				},
				chairs: {
					rows: [],
					basis: { workingDays: 20, minutesPerDay: 480, totalMinutesPerChair: 9600, note: "" },
					isEmpty: true,
				},
				appointments: {
					byStatus: { completed: 4, cancelled: 1 },
					total: 5,
					arrivalRate: 0.8,
					completionRate: 0.8,
					cancellationRate: 0.2,
					noShowRate: 0,
					lostAppointments: 1,
					isEmpty: false,
				},
				reminderEffect: {
					reminded: { appointments: 5, completed: 4, cancelled: 1, noShow: 0, lost: 1, lostRate: 0.2 },
					notReminded: { appointments: 0, completed: 0, cancelled: 0, noShow: 0, lost: 0, lostRate: null },
					lostRateDifference: null,
					caveat: "",
					smallestGroupSize: 0,
					enoughData: false,
					isEmpty: true,
				},
				patientFlow: {
					points: [],
					newTotal: 2,
					returningTotal: 2,
				},
				receivables: {
					totalDebtRub: 15000,
					byBucket: { current: 15000 },
					debtors: 1,
					totalPrepaidRub: 5000,
					prepayments: [
						{ patientId: "pat-2", patientName: "Петров П.П.", prepaidRub: 5000 },
					],
				},
				isEmpty: false,
			},
			services: {
				rows: [
					{
						title: "Профессиональная гигиена",
						quantity: 3,
						plannedRub: 15000,
						averagePriceRub: 5000,
						discountRub: 0,
					},
				],
				plannedTotalRub: 15000,
				discountTotalRub: 0,
				note: "",
				isEmpty: false,
			},
			receivables: {
				rows: [
					{
						patientId: "pat-1",
						patientName: "Сидоров С.С.",
						debtRub: 15000,
						oldestChargeAt: "2026-07-15",
						bucket: "до 30 дней",
					},
				],
				totalDebtRub: 15000,
				byBucket: { current: 15000 },
				prepayments: [
					{ patientId: "pat-2", patientName: "Петров П.П.", prepaidRub: 5000 },
				],
				totalPrepaidRub: 5000,
				note: "",
				isEmpty: false,
			},
			scheduleLoad: {
				cells: [],
				busiestWeekday: null,
				busiestHour: null,
				isEmpty: true,
			},
		});

		assert.ok(csv.includes("Д-р Смирнов А.В."), "Contains doctor name");
		assert.ok(csv.includes("Профессиональная гигиена"), "Contains service title");
		assert.ok(csv.includes("Сидоров С."), "Contains masked debtor name");
		assert.ok(csv.includes("Петров П."), "Contains masked prepaying patient name");
		assert.ok(csv.includes("50000"), "Contains revenue amount");
	});

	it("DF-BUG-01: neutralizes formula injection (=, +, @, \\t, \\r, -cmd) across exporters while preserving negative numbers", () => {
		// Direct escapeCsvField checks with leading whitespace and decimal comma/dot
		assert.strictEqual(escapeCsvField("=CMD('calc')"), "'=CMD('calc')");
		assert.strictEqual(escapeCsvField(" =HYPERLINK(\"http://x\")"), "\"' =HYPERLINK(\"\"http://x\"\")\"");
		assert.strictEqual(escapeCsvField(" +1+1"), "' +1+1");
		assert.strictEqual(escapeCsvField("@SUM(A1)"), "'@SUM(A1)");
		assert.strictEqual(escapeCsvField("\t=1"), "'\t=1");
		assert.strictEqual(escapeCsvField("-bad"), "'-bad");
		assert.strictEqual(escapeCsvField(-1200.5), "-1200.5");
		assert.strictEqual(escapeCsvField("-1200.50"), "-1200.50");
		assert.strictEqual(escapeCsvField("-1200,50"), '"-1200,50"');

		// Payroll exporter
		const payrollCsv = generateDoctorPayrollCsv([
			{
				doctorId: "d1",
				doctorName: "=CMD('calc')",
				specialtyTitleRu: "@Evil",
				periodLabelRu: "Декабрь 2026",
				totalGrossRevenueKop: 150000,
				totalLabDeductionsKop: 0,
				totalMaterialDeductionsKop: 0,
				netCommissionBaseKop: 150000,
				baseCommissionPercent: 30,
				earnedBaseCommissionKop: 45000,
				kpiBonusPercent: 0,
				kpiBonusEarnedKop: 0,
				totalAccruedKop: 45000,
				ndfl13TaxKop: 5850,
				ndflTaxKop: 5850,
				netPayoutToDoctorKop: -120050,
				totalRefundClawbackKop: 0,
				breakdownByDepartment: [],
			},
		]);
		assert.ok(payrollCsv.startsWith("\uFEFF"));
		assert.ok(payrollCsv.includes("'=CMD('calc')"));
		assert.ok(payrollCsv.includes("'@Evil"));
		assert.ok(payrollCsv.includes("-1200.50"));

		// Funnel exporter
		const funnelCsv = exportFunnelReportCsv({
			period: "=1+1",
			filteredLeadsCount: 1,
			summary: {
				totalLeads: 1,
				bookedLeads: 1,
				bookingRatePercent: 100,
				showUpLeads: 1,
				showUpRatePercent: 100,
				agreedPlanLeads: 1,
				planAcceptanceRatePercent: 100,
				paidLeads: 1,
				overallConversionPercent: 100,
				totalMarketingSpendRub: 1000,
				totalRevenueRub: 5000,
				netMarketingProfitRub: 4000,
				avgBillRub: 5000,
				cplRub: 1000,
				cpsRub: 1000,
				cacRub: 1000,
				romiPercent: 300,
				ltvEstimatedRub: 10000,
				ltvToCacRatio: 10,
			},
			stages: [
				{
					stageKey: "lead",
					label: "+SUM(A1)",
					count: 1,
					conversionFromFirstPercent: 100,
					conversionFromPrevPercent: 100,
					dropCount: 0,
					dropRatePercent: 0,
				},
			],
			channels: [
				{
					channelKey: "web",
					channelLabel: "@IMPORTXML",
					spendRub: 1000,
					leadsCount: 1,
					bookedCount: 1,
					showUpCount: 1,
					paidCount: 1,
					conversionRatePercent: 100,
					revenueRub: 5000,
					avgBillRub: 5000,
					cplRub: 1000,
					cacRub: 1000,
					romiPercent: 300,
					efficiencyRating: "Высокая",
					recommendation: "-cmd",
				},
			],
		});
		assert.ok(funnelCsv.startsWith("\uFEFF"));
		assert.ok(funnelCsv.includes("'=1+1"));
		assert.ok(funnelCsv.includes("'+SUM(A1)"));
		assert.ok(funnelCsv.includes("'@IMPORTXML"));
		assert.ok(funnelCsv.includes("'-cmd"));

		// Radiology dose exporter
		const doseCsv = exportDoseJournalToCsv([
			{
				studyDate: "2026-12-10",
				modalityLabel: "=CMD()",
				anatomicalArea: "Челюсть",
				doctorName: "+Doctor",
				effectiveDoseMicrosv: 42,
			},
		]);
		assert.ok(doseCsv.startsWith("\uFEFF"));
		assert.ok(doseCsv.includes("'=CMD()"));
		assert.ok(doseCsv.includes("'+Doctor"));

		// Loyalty ledger exporter
		const loyaltyCsv = exportLoyaltyLedgerToCsv([
			{
				id: "l1",
				timestampIso: "2026-12-10T10:00:00Z",
				patientId: "p1",
				patientName: " =HYPERLINK()",
				operationType: "accrual",
				operationTypeRu: "Начисление",
				invoiceAmountKop: 100000,
				pointsDeltaRub: -500,
				balanceAfterRub: 1200,
				noteRu: "@note",
			},
		]);
		assert.ok(loyaltyCsv.startsWith("\uFEFF"));
		assert.ok(loyaltyCsv.includes("' =HYPERLINK()"));
		assert.ok(loyaltyCsv.includes("'@note"));
		assert.ok(loyaltyCsv.includes("-500"));

		// Acceptance waybill exporter
		const waybillCsv = exportWaybillToCsv({
			id: "wb-1",
			waybillNumber: "123",
			waybillDate: "2026-12-10",
			supplierName: "Поставщик",
			supplierInn: "7700000000",
			receiverName: "Склад",
			receiverPosition: "Завсклад",
			postedAt: "2026-12-10T10:00:00Z",
			totalSubtotalKopecks: 10000,
			totalVatKopecks: 0,
			totalAmountKopecks: 10000,
			items: [
				{
					id: "i1",
					name: "=1+1",
					category: "Материалы",
					unit: "шт",
					batchNumber: "-badBatch",
					expirationDate: "2028-01-01",
					quantity: 2,
					unitPriceKopecks: 5000,
					lineSubtotalKopecks: 10000,
					vatRate: 0,
					vatKopecks: 0,
					lineTotalKopecks: 10000,
					fefoStatus: "ok",
					daysUntilExpiration: 400,
				},
			],
		});
		assert.ok(waybillCsv.startsWith("\uFEFF"));
		assert.ok(waybillCsv.includes("'=1+1"));
		assert.ok(waybillCsv.includes("'-badBatch"));
	});
});
