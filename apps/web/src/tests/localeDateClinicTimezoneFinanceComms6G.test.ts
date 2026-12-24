import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatInstallmentDateInClinicTz } from "../components/billing/installments/InstallmentsScheduleTable.js";
import { generateMonospacedTapeText } from "../components/billing/shiftPrintModules/monospacedFiscalTapeTemplate.js";
import type { CashShiftReconciliationResult } from "../components/billing/shiftPrintModules/types.js";
import { formatInvoiceDateInClinicTz } from "../components/billing/useInvoicesData.js";
import { formatSlotDateRu } from "../components/chat/operatorDesk/QuickClinicalInsertBar.js";
import { generateFiscalTapeText } from "../components/cashbox/cashRegisterCatalogData.js";
import {
	buildManagerReportsRows,
	generateManagerReportsCsv,
	type ManagerReportsDataBundle,
} from "../components/analytics/analyticsCsvUtils.js";
import { defaultFormatDateTime } from "../components/communications/communicationsViewModules/communicationsUtils.js";
import { formatMoment } from "../components/communications/deliveryReportTypes.js";
import { formatLastMessageTime } from "../components/communications/mobileMessenger/utils.js";

const DEC_24_LATE_UTC = "2026-12-24T22:30:00Z";
const DEC_31_LATE_UTC = "2026-12-31T21:30:00Z";
const DEC_31_MID_UTC = "2026-12-31T15:30:00Z";

function makeReconciliation(openedAtIso: string, closedAtIso: string): CashShiftReconciliationResult {
	return {
		shiftNumber: 7,
		cashierFullName: "Смирнова О.А.",
		openedAtIso,
		closedAtIso,
		receiptsCount: 3,
		returnsCount: 0,
		initialChangeFundRub: 1000,
		calculatedCashInDrawerRub: 5000,
		countedCashInDrawerRub: 5000,
		differenceRub: 0,
		status: "balanced",
		encashmentAmountRub: 2000,
		retainedNextShiftChangeFundRub: 3000,
		tenders: {
			cashIncomeRub: 4000,
			cardIncomeRub: 6000,
			sbpIncomeRub: 2000,
			advanceOffsetIncomeRub: 0,
			totalGrossIncomeRub: 12000,
			cashReturnRub: 0,
			cardReturnRub: 0,
			sbpReturnRub: 0,
			totalReturnsRub: 0,
			netRevenueRub: 12000,
		},
	};
}

function makeEmptyReportBundle(): ManagerReportsDataBundle {
	return {
		period: { from: "2026-12-01", to: "2026-12-31" },
		summary: null,
		services: null,
		receivables: null,
		scheduleLoad: null,
	};
}

describe("6G Clinic Timezone Formatting — Billing, Cashbox, Analytics & Communications", () => {
	it("generateMonospacedTapeText formats shift open/close timestamps in 3 IANA timezones (no local TZ drift)", () => {
		const rec = makeReconciliation(DEC_24_LATE_UTC, DEC_31_LATE_UTC);

		const msk = generateMonospacedTapeText({
			reportType: "z_report",
			reconciliation: rec,
			tapeWidth: "80mm",
			clinicTimezone: "Europe/Moscow",
		});
		assert.ok(msk.includes("25.12.2026 01:30"), `Moscow open expected 25.12.2026 01:30, got:\n${msk}`);
		assert.ok(msk.includes("01.01.2027 00:30"), `Moscow close expected 01.01.2027 00:30, got:\n${msk}`);

		const vvo = generateMonospacedTapeText({
			reportType: "z_report",
			reconciliation: rec,
			tapeWidth: "80mm",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(vvo.includes("25.12.2026 08:30"), `Vladivostok open expected 25.12.2026 08:30, got:\n${vvo}`);
		assert.ok(vvo.includes("01.01.2027 07:30"), `Vladivostok close expected 01.01.2027 07:30, got:\n${vvo}`);

		const hnl = generateMonospacedTapeText({
			reportType: "z_report",
			reconciliation: rec,
			tapeWidth: "80mm",
			clinicTimezone: "Pacific/Honolulu",
		});
		assert.ok(hnl.includes("24.12.2026 12:30"), `Honolulu open expected 24.12.2026 12:30, got:\n${hnl}`);
		assert.ok(hnl.includes("31.12.2026 11:30"), `Honolulu close expected 31.12.2026 11:30, got:\n${hnl}`);

		const kgd = generateMonospacedTapeText({
			reportType: "z_report",
			reconciliation: rec,
			tapeWidth: "80mm",
			clinicTimezone: "Europe/Kaliningrad",
		});
		assert.ok(kgd.includes("25.12.2026 00:30"), `Kaliningrad open expected 25.12.2026 00:30, got:\n${kgd}`);
		assert.ok(kgd.includes("31.12.2026 23:30"), `Kaliningrad close expected 31.12.2026 23:30, got:\n${kgd}`);
	});

	it("generateMonospacedTapeText handles Invalid Date without RangeError or 'Invalid Date' leak", () => {
		const rec = makeReconciliation("not-a-valid-date", "");
		const tape = generateMonospacedTapeText({
			reportType: "x_report",
			reconciliation: rec,
			tapeWidth: "80mm",
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(!tape.includes("Invalid Date"), "Must never leak Invalid Date to thermal receipt");
		assert.ok(tape.includes("Открыта:") && tape.includes("—"), "Invalid open timestamp renders em-dash");
	});

	it("generateFiscalTapeText formats cashbox operation times in clinicTimezone and guards Invalid Date", () => {
		const ops = [
			{ id: "op-1", operationType: "income", amountKopecks: 500000n, createdAt: DEC_24_LATE_UTC },
			{ id: "op-2", operationType: "expense", amountKopecks: 150000n, createdAt: DEC_31_LATE_UTC },
			{ id: "op-3", operationType: "income", amountKopecks: 100000n, createdAt: "broken-timestamp" },
		];

		const msk = generateFiscalTapeText({
			shiftNumber: 4,
			cashierFullName: "Петрова А.И.",
			operations: ops,
			clinicTimezone: "Europe/Moscow",
		});
		assert.ok(msk.includes("01:30 ПРИХОД:"), `Moscow op1 expected 01:30, got:\n${msk}`);
		assert.ok(msk.includes("00:30 РАСХОД:"), `Moscow op2 expected 00:30, got:\n${msk}`);
		assert.ok(!msk.includes("Invalid Date"), "Must not leak Invalid Date");

		const vvo = generateFiscalTapeText({
			shiftNumber: 4,
			cashierFullName: "Петрова А.И.",
			operations: ops,
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.ok(vvo.includes("08:30 ПРИХОД:"), `Vladivostok op1 expected 08:30, got:\n${vvo}`);
		assert.ok(vvo.includes("07:30 РАСХОД:"), `Vladivostok op2 expected 07:30, got:\n${vvo}`);

		const hnl = generateFiscalTapeText({
			shiftNumber: 4,
			cashierFullName: "Петрова А.И.",
			operations: ops,
			clinicTimezone: "Pacific/Honolulu",
		});
		assert.ok(hnl.includes("12:30 ПРИХОД:"), `Honolulu op1 expected 12:30, got:\n${hnl}`);
		assert.ok(hnl.includes("11:30 РАСХОД:"), `Honolulu op2 expected 11:30, got:\n${hnl}`);
	});

	it("formatInvoiceDateInClinicTz resolves midnight/year-end dates per timezone and never substitutes phantom today on Invalid Date", () => {
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_24_LATE_UTC, "Europe/Moscow"), "25.12.2026");
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_24_LATE_UTC, "Asia/Vladivostok"), "25.12.2026");
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_24_LATE_UTC, "Pacific/Honolulu"), "24.12.2026");

		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_31_LATE_UTC, "Europe/Kaliningrad"), "31.12.2026");
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_31_LATE_UTC, "Europe/Moscow"), "01.01.2027");
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_31_LATE_UTC, "Asia/Vladivostok"), "01.01.2027");
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_31_LATE_UTC, "Pacific/Honolulu"), "31.12.2026");

		// Moscow vs Vladivostok New Year boundary divergence
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_31_MID_UTC, "Europe/Moscow"), "31.12.2026");
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, DEC_31_MID_UTC, "Asia/Vladivostok"), "01.01.2027");

		// Invalid createdAt must NOT silently substitute current date
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, "invalid-iso", "Europe/Moscow", DEC_24_LATE_UTC), "—");
		// Missing createdAt uses provided `now` in clinicTimezone
		assert.strictEqual(formatInvoiceDateInClinicTz(undefined, undefined, "Pacific/Honolulu", DEC_31_LATE_UTC), "31.12.2026");
		// Explicit preformatted date passes through untouched
		assert.strictEqual(formatInvoiceDateInClinicTz("15.08.2026", DEC_31_LATE_UTC, "Asia/Vladivostok"), "15.08.2026");
	});

	it("buildManagerReportsRows & generateManagerReportsCsv stamp export date in clinicTimezone across 3 zones + guard Invalid Date", () => {
		const bundle = makeEmptyReportBundle();

		const kgdRows = buildManagerReportsRows(bundle, {
			clinicTimezone: "Europe/Kaliningrad",
			exportedAt: DEC_31_LATE_UTC,
		});
		assert.deepStrictEqual(kgdRows[2], ["Дата выгрузки", "31.12.2026 23:30"]);

		const mskRows = buildManagerReportsRows(bundle, {
			clinicTimezone: "Europe/Moscow",
			exportedAt: DEC_31_LATE_UTC,
		});
		assert.deepStrictEqual(mskRows[2], ["Дата выгрузки", "01.01.2027 00:30"]);

		const vvoCsv = generateManagerReportsCsv(bundle, {
			clinicTimezone: "Asia/Vladivostok",
			exportedAt: DEC_24_LATE_UTC,
		});
		assert.ok(vvoCsv.includes("Дата выгрузки;25.12.2026 08:30"), `Vladivostok CSV header mismatch:\n${vvoCsv}`);

		const hnlCsv = generateManagerReportsCsv(bundle, {
			clinicTimezone: "Pacific/Honolulu",
			exportedAt: DEC_31_LATE_UTC,
		});
		assert.ok(hnlCsv.includes("Дата выгрузки;31.12.2026 11:30"), `Honolulu CSV header mismatch:\n${hnlCsv}`);

		const invalidRows = buildManagerReportsRows(bundle, {
			clinicTimezone: "Europe/Moscow",
			exportedAt: "not-a-date",
		});
		assert.deepStrictEqual(invalidRows[2], ["Дата выгрузки", "—"]);
	});

	it("communications defaultFormatDateTime & formatMoment respect clinicTimezone and guard Invalid Date", () => {
		assert.strictEqual(defaultFormatDateTime(DEC_24_LATE_UTC, "Europe/Moscow"), "25.12, 01:30");
		assert.strictEqual(defaultFormatDateTime(DEC_24_LATE_UTC, "Asia/Vladivostok"), "25.12, 08:30");
		assert.strictEqual(defaultFormatDateTime(DEC_24_LATE_UTC, "Pacific/Honolulu"), "24.12, 12:30");
		assert.strictEqual(defaultFormatDateTime("bad-date", "Europe/Moscow"), "—");

		assert.strictEqual(formatMoment(DEC_31_LATE_UTC, "Europe/Moscow"), "01.01, 00:30");
		assert.strictEqual(formatMoment(DEC_31_LATE_UTC, "Asia/Vladivostok"), "01.01, 07:30");
		assert.strictEqual(formatMoment(DEC_31_LATE_UTC, "Pacific/Honolulu"), "31.12, 11:30");
		assert.strictEqual(formatMoment(null, "Asia/Vladivostok"), "—");
		assert.strictEqual(formatMoment("not-valid", "Asia/Vladivostok"), "—");
	});

	it("formatLastMessageTime computes clinic-local isToday and time/date across Moscow, Vladivostok, and Honolulu", () => {
		const nowSameMskDifferentVvo = "2026-12-25T15:00:00Z";
		// In Moscow (+3): DEC_24_LATE_UTC is 25.12 01:30, now is 25.12 18:00 -> SAME clinic day -> HH:mm
		assert.strictEqual(
			formatLastMessageTime(DEC_24_LATE_UTC, "Europe/Moscow", nowSameMskDifferentVvo),
			"01:30",
		);
		// In Vladivostok (+10): DEC_24_LATE_UTC is 25.12 08:30, now is 26.12 01:00 -> DIFFERENT clinic day -> day+month
		const vvoDiffDay = formatLastMessageTime(DEC_24_LATE_UTC, "Asia/Vladivostok", nowSameMskDifferentVvo);
		assert.ok(vvoDiffDay.includes("25") && !vvoDiffDay.includes(":"), `Expected 25 дек., got ${vvoDiffDay}`);

		// In Honolulu (-10): DEC_24_LATE_UTC is 24.12 12:30, now is 25.12 05:00 -> DIFFERENT clinic day -> 24 дек.
		const hnlDiffDay = formatLastMessageTime(DEC_24_LATE_UTC, "Pacific/Honolulu", nowSameMskDifferentVvo);
		assert.ok(hnlDiffDay.includes("24") && !hnlDiffDay.includes(":"), `Expected 24 дек., got ${hnlDiffDay}`);

		// Same clinic day in Honolulu (-10): DEC_31_LATE_UTC (31.12 11:30) vs 2027-01-01T05:00:00Z (31.12 19:00)
		assert.strictEqual(
			formatLastMessageTime(DEC_31_LATE_UTC, "Pacific/Honolulu", "2027-01-01T05:00:00Z"),
			"11:30",
		);

		// Invalid Date guard
		assert.strictEqual(formatLastMessageTime("invalid-date", "Europe/Moscow", nowSameMskDifferentVvo), "");
	});

	it("formatInstallmentDateInClinicTz formats schedule tranches in 3 clinic timezones and guards Invalid Date", () => {
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_24_LATE_UTC, "Europe/Moscow"), "25.12.2026");
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_24_LATE_UTC, "Asia/Vladivostok"), "25.12.2026");
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_24_LATE_UTC, "Pacific/Honolulu"), "24.12.2026");

		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_31_LATE_UTC, "Europe/Kaliningrad"), "31.12.2026");
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_31_LATE_UTC, "Europe/Moscow"), "01.01.2027");
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_31_LATE_UTC, "Asia/Vladivostok"), "01.01.2027");
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_31_LATE_UTC, "Pacific/Honolulu"), "31.12.2026");

		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_31_MID_UTC, "Europe/Moscow"), "31.12.2026");
		assert.strictEqual(formatInstallmentDateInClinicTz(DEC_31_MID_UTC, "Asia/Vladivostok"), "01.01.2027");

		assert.strictEqual(formatInstallmentDateInClinicTz("not-a-date", "Europe/Moscow"), "—");
		assert.strictEqual(formatInstallmentDateInClinicTz(null, "Europe/Moscow"), "—");
		assert.strictEqual(formatInstallmentDateInClinicTz("", "Europe/Moscow"), "—");
	});

	it("formatSlotDateRu keeps pure calendar YYYY-MM-DD stable across UTC-10..UTC+12 and formats ISO timestamps in clinicTimezone", () => {
		for (const tz of ["Europe/Moscow", "Asia/Vladivostok", "Asia/Kamchatka", "Pacific/Honolulu"]) {
			const formatted = formatSlotDateRu("2026-12-24", tz);
			assert.ok(formatted.includes("24"), `Calendar date 2026-12-24 drifted in ${tz}: ${formatted}`);
		}
		const mskTs = formatSlotDateRu(DEC_31_LATE_UTC, "Europe/Moscow");
		const vvoTs = formatSlotDateRu(DEC_31_LATE_UTC, "Asia/Vladivostok");
		const hnlTs = formatSlotDateRu(DEC_31_LATE_UTC, "Pacific/Honolulu");
		assert.ok(mskTs.includes("1") && /янв/i.test(mskTs), `Expected 1 янв. in Moscow, got ${mskTs}`);
		assert.ok(vvoTs.includes("1") && /янв/i.test(vvoTs), `Expected 1 янв. in Vladivostok, got ${vvoTs}`);
		assert.ok(hnlTs.includes("31") && /дек/i.test(hnlTs), `Expected 31 дек. in Honolulu, got ${hnlTs}`);

		assert.strictEqual(formatSlotDateRu("not-a-date", "Europe/Moscow"), "not-a-date");
	});
});
