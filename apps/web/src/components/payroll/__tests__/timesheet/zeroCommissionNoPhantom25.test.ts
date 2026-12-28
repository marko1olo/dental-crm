import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { canonicalPayrollToWalletReport } from "../../../finance/doctorPayoutWallet/canonicalPayrollAdapter.js";
import { DoctorWalletBalanceHeader } from "../../../finance/doctorPayoutWallet/DoctorWalletBalanceHeader.js";
import {
	calculateDoctorPayrollFromOrders,
	calculateDoctorPayrollSummary,
	generateDoctorPayslipA5Html,
	generateDoctorPayslipMessengerText,
	resolveConfiguredDoctorCommissionPercent,
	type PayrollDoctorProfile,
	type PayrollServiceOrder,
} from "../../payrollCatalogData.js";
import {
	buildDoctorPayrollCalculation,
	calculateOrderNetAndFee,
	exportDoctorPayrollToCsv,
} from "../../doctorPayrollModalUtils.js";
import { DoctorPayrollStudioModal } from "../../DoctorPayrollStudioModal.js";
import { DoctorPayrollTabPanel } from "../../DoctorPayrollTabPanel.js";
import { PayrollSummaryTable } from "../../PayrollSummaryTable.js";

const SAMPLE_ORDER: PayrollServiceOrder = {
	id: "ord-zero-1",
	orderNumber: "ТЕР-001",
	dateIso: "2026-10-20",
	patientName: "Пациент Проверки",
	medicalCardNumber: "ЭМК-01",
	serviceNameRu: "Пломба композитная",
	category: "therapy",
	categoryLabelRu: "Терапия",
	grossKopecks: 1_000_000,
	labCostKopecks: 0,
	materialCostKopecks: 200_000,
	isPaid54Fz: true,
	paidKopecks: 1_000_000,
	doctorId: "doc-zero",
};

const DOCTOR_EXPLICIT_ZERO: PayrollDoctorProfile = {
	id: "doc-zero",
	name: "Д-р Ноль",
	initials: "ДН",
	specialtyId: "therapy",
	specialtyTitleRu: "Стоматолог-терапевт",
	commissionPercent: 0,
	commissionRateConfigured: true,
	payoutModel: "percentage",
	motivationScheme: "net_percentage",
	defaultShiftRateKop: 0,
	minGuaranteeMonthlyKop: 0,
	taxRegime: "employee",
};

const DOCTOR_UNCONFIGURED: PayrollDoctorProfile = {
	id: "doc-missing",
	name: "Д-р Без Ставки",
	initials: "БС",
	specialtyId: "therapy",
	specialtyTitleRu: "Стоматолог-терапевт",
	commissionPercent: null,
	commissionRateConfigured: false,
	payoutModel: "percentage",
	motivationScheme: "net_percentage",
	defaultShiftRateKop: 0,
	minGuaranteeMonthlyKop: 0,
	taxRegime: "employee",
};

describe("Zero commission & unconfigured rate integrity (no phantom 25%)", () => {
	it("canonicalPayrollToWalletReport preserves 0%, marks missing/unconfigured as rate_missing, and handles chair_rental", () => {
		const baseSummary = {
			doctorId: "doc-1",
			doctorName: "Врач Тест",
			schemeType: "net_percentage",
			totalGrossKopecks: 1_000_000,
			totalLabCostKopecks: 0,
			totalMaterialCostKopecks: 0,
			totalNetBaseKopecks: 1_000_000,
			doctorAccruedKopecks: 0,
			chairRentalKopecks: 0,
			advanceKopecks: 0,
			ndfl13TaxKopecks: 0,
			payoutKopecks: 0,
			payoutStatus: "accrued" as const,
			servicesCount: 1,
		};

		const zeroReport = canonicalPayrollToWalletReport(
			{
				ok: true,
				summary: { ...baseSummary, commissionPercent: 0, commissionRateConfigured: true },
				orders: [],
			},
			{ from: "2026-10-01", to: "2026-10-31" },
		);
		assert.equal(zeroReport.rows[0]?.commissionPct, 0);
		assert.equal(zeroReport.rows[0]?.state, "computed");
		assert.equal(zeroReport.totals.doctorsWithoutRate, 0);
		assert.equal(zeroReport.totals.doctorsCounted, 1);

		const unconfiguredReport = canonicalPayrollToWalletReport(
			{
				ok: true,
				summary: { ...baseSummary, commissionPercent: null, commissionRateConfigured: false },
				orders: [],
			},
			{ from: "2026-10-01", to: "2026-10-31" },
		);
		assert.equal(unconfiguredReport.rows[0]?.commissionPct, null);
		assert.equal(unconfiguredReport.rows[0]?.state, "rate_missing");
		assert.equal(unconfiguredReport.totals.doctorsWithoutRate, 1);
		assert.equal(unconfiguredReport.totals.doctorsCounted, 0);

		const omittedReport = canonicalPayrollToWalletReport(
			{ ok: true, summary: baseSummary, orders: [] },
			{ from: "2026-10-01", to: "2026-10-31" },
		);
		assert.equal(omittedReport.rows[0]?.commissionPct, null);
		assert.equal(omittedReport.rows[0]?.state, "rate_missing");
		assert.equal(omittedReport.totals.doctorsWithoutRate, 1);

		const rentalReport = canonicalPayrollToWalletReport(
			{
				ok: true,
				summary: { ...baseSummary, schemeType: "chair_rental", commissionRateConfigured: true },
				orders: [],
			},
			{ from: "2026-10-01", to: "2026-10-31" },
		);
		assert.equal(rentalReport.rows[0]?.commissionPct, null);
		assert.equal(rentalReport.rows[0]?.state, "computed");
		assert.equal(rentalReport.totals.doctorsWithoutRate, 0);

		const missingRow = unconfiguredReport.rows[0];
		assert.ok(missingRow);
		const missingHeaderHtml = renderToStaticMarkup(
			React.createElement(DoctorWalletBalanceHeader, {
				monthLabel: "Октябрь 2026",
				month: "2026-10",
				monthInputId: "m-test",
				onMonthChange: () => {},
				availableDoctors: unconfiguredReport.rows,
				currentDoctor: missingRow,
				onSelectDoctor: () => {},
				totalWithheld: 0,
			}),
		);
		assert.ok(missingHeaderHtml.includes("Не задана"));
		assert.ok(missingHeaderHtml.includes("Ставка процента не задана"));
		assert.equal(missingHeaderHtml.includes("25%"), false);

		const zeroRow = zeroReport.rows[0];
		assert.ok(zeroRow);
		const zeroHeaderHtml = renderToStaticMarkup(
			React.createElement(DoctorWalletBalanceHeader, {
				monthLabel: "Октябрь 2026",
				month: "2026-10",
				monthInputId: "m-test-zero",
				onMonthChange: () => {},
				availableDoctors: zeroReport.rows,
				currentDoctor: zeroRow,
				onSelectDoctor: () => {},
				totalWithheld: 0,
			}),
		);
		assert.ok(zeroHeaderHtml.includes("0%"));
		assert.equal(zeroHeaderHtml.includes("25%"), false);
		assert.equal(zeroHeaderHtml.includes("Не задана"), false);
	});

	it("calculateOrderNetAndFee, buildDoctorPayrollCalculation, and summary keep 0% and null distinct from 25%", () => {
		assert.equal(resolveConfiguredDoctorCommissionPercent(DOCTOR_EXPLICIT_ZERO), 0);
		assert.equal(resolveConfiguredDoctorCommissionPercent(DOCTOR_UNCONFIGURED), null);
		assert.equal(resolveConfiguredDoctorCommissionPercent(DOCTOR_UNCONFIGURED, 0), 0);
		assert.equal(resolveConfiguredDoctorCommissionPercent(null), null);

		const zeroFee = calculateOrderNetAndFee(SAMPLE_ORDER, DOCTOR_EXPLICIT_ZERO, null);
		assert.equal(zeroFee.netBase, 800_000);
		assert.equal(zeroFee.fee, 0);

		const missingFee = calculateOrderNetAndFee(
			{ ...SAMPLE_ORDER, doctorId: "doc-missing" },
			DOCTOR_UNCONFIGURED,
			null,
		);
		assert.equal(missingFee.netBase, 800_000);
		assert.equal(missingFee.fee, 0);

		const nullDoctorFee = calculateOrderNetAndFee(SAMPLE_ORDER, null, null);
		assert.equal(nullDoctorFee.netBase, 800_000);
		assert.equal(nullDoctorFee.fee, 0);

		const zeroCatDoc: PayrollDoctorProfile = {
			...DOCTOR_EXPLICIT_ZERO,
			commissionPercent: 30,
			categoryRates: { therapy: 0 },
		};
		assert.equal(calculateOrderNetAndFee(SAMPLE_ORDER, zeroCatDoc, null).fee, 0);

		const zeroSummary = calculateDoctorPayrollSummary({
			orders: [SAMPLE_ORDER],
			doctor: DOCTOR_EXPLICIT_ZERO,
		});
		assert.equal(zeroSummary.doctorAccruedKopecks, 0);

		const missingSummary = calculateDoctorPayrollSummary({
			orders: [{ ...SAMPLE_ORDER, doctorId: "doc-missing" }],
			doctor: DOCTOR_UNCONFIGURED,
		});
		assert.equal(missingSummary.doctorAccruedKopecks, 0);

		const zeroCalc = buildDoctorPayrollCalculation(
			zeroSummary,
			DOCTOR_EXPLICIT_ZERO,
			{ startIso: "2026-10-01", endIso: "2026-10-31" },
			null,
		);
		assert.equal(zeroCalc.commissionPercent, 0);

		const missingCalc = buildDoctorPayrollCalculation(
			missingSummary,
			DOCTOR_UNCONFIGURED,
			{ startIso: "2026-10-01", endIso: "2026-10-31" },
			null,
		);
		assert.equal(missingCalc.commissionPercent, null);

		const nullCalc = buildDoctorPayrollCalculation(
			missingSummary,
			null,
			{ startIso: "2026-10-01", endIso: "2026-10-31" },
			null,
		);
		assert.equal(nullCalc.commissionPercent, null);

		const missingFromOrders = calculateDoctorPayrollFromOrders(
			[{ ...SAMPLE_ORDER, doctorId: "doc-missing" }],
			DOCTOR_UNCONFIGURED,
		);
		assert.equal(missingFromOrders.commissionPercent, null);
		assert.equal(missingFromOrders.earnedDoctorKopecks, 0);

		const missingHtml = generateDoctorPayslipA5Html(missingCalc, DOCTOR_UNCONFIGURED, "Клиника");
		assert.ok(missingHtml.includes("Ставка не задана"));
		assert.ok(missingHtml.includes("не рассчитано (ставка не задана)"));
		assert.ok(missingHtml.includes("Настройки → Персонал"));
		assert.equal(missingHtml.includes("25%"), false);

		const xssDoctor: PayrollDoctorProfile = {
			...DOCTOR_UNCONFIGURED,
			name: '<script>alert("x")</script>',
		};
		const xssHtml = generateDoctorPayslipA5Html(
			{ ...missingCalc, doctorName: xssDoctor.name },
			xssDoctor,
			'<img src=x onerror=alert(1)>',
		);
		assert.equal(xssHtml.includes("<script>alert"), false);
		assert.ok(xssHtml.includes("&lt;script&gt;"));
		assert.ok(xssHtml.includes("&lt;img src=x onerror=alert(1)&gt;"));

		const missingText = generateDoctorPayslipMessengerText(missingCalc, DOCTOR_UNCONFIGURED, "Клиника");
		assert.ok(missingText.includes("ставка не задана"));
		assert.ok(missingText.includes("не рассчитано (ставка не задана)"));
		assert.equal(missingText.includes("25%"), false);

		const zeroHtml = generateDoctorPayslipA5Html(zeroCalc, DOCTOR_EXPLICIT_ZERO, "Клиника");
		assert.ok(zeroHtml.includes("Сдельная ставка 0%"));
		assert.equal(zeroHtml.includes("Ставка не задана"), false);
		assert.equal(zeroHtml.includes("не рассчитано"), false);
		assert.equal(zeroHtml.includes("25%"), false);
	});

	it("DoctorPayrollStudioModal, DoctorPayrollTabPanel, and PayrollSummaryTable show honest labels without 25% fallback", async () => {
		const missingSummary = calculateDoctorPayrollSummary({
			orders: [{ ...SAMPLE_ORDER, doctorId: "doc-missing" }],
			doctor: DOCTOR_UNCONFIGURED,
		});
		const zeroSummary = calculateDoctorPayrollSummary({
			orders: [SAMPLE_ORDER],
			doctor: DOCTOR_EXPLICIT_ZERO,
		});

		const tableHtml = renderToStaticMarkup(
			React.createElement(PayrollSummaryTable, {
				rows: [
					{ doctor: DOCTOR_UNCONFIGURED, summary: missingSummary },
					{ doctor: DOCTOR_EXPLICIT_ZERO, summary: zeroSummary },
				],
				hasOrders: true,
				onSelectDoctorDetails: () => {},
			}),
		);
		assert.ok(tableHtml.includes("Не задана"));
		assert.ok(tableHtml.includes("0%"));
		assert.equal(tableHtml.includes("25%"), false);

		const panelMissingHtml = renderToStaticMarkup(
			React.createElement(DoctorPayrollTabPanel, {
				doctor: DOCTOR_UNCONFIGURED,
				doctors: [DOCTOR_UNCONFIGURED, DOCTOR_EXPLICIT_ZERO],
				onSelectDoctor: () => {},
				effectiveOrders: [{ ...SAMPLE_ORDER, doctorId: "doc-missing" }],
				periodDates: { startIso: "2026-10-01", endIso: "2026-10-31", labelRu: "Октябрь 2026" },
				clinicName: "Клиника",
				isRkoPaid: false,
				isDemo: false,
				rub: (k: number) => `${k} к.`,
				allDoctorsSummaries: [],
			}),
		);
		assert.ok(panelMissingHtml.includes("без ставки"));
		assert.ok(panelMissingHtml.includes("Ставка не задана"));
		assert.ok(panelMissingHtml.includes("Ставка процента не задана"));
		assert.equal(/aria-checked="true"[^>]*>25%<\/button>/.test(panelMissingHtml), false);

		const modalHtml = renderToStaticMarkup(
			React.createElement(DoctorPayrollStudioModal, {
				isOpen: true,
				onClose: () => {},
				clinicName: "Клиника",
				doctorsList: [
					{ id: "doc-no-rate", name: "Д-р Новая", specialtyId: "therapy" },
					{
						id: "doc-explicit-zero",
						name: "Д-р Ноль",
						specialtyId: "therapy",
						commissionPercent: 0,
						commissionRateConfigured: true,
					},
				],
				orders: [{ ...SAMPLE_ORDER, doctorId: "doc-no-rate" }],
			}),
		);
		assert.ok(modalHtml.includes("Не задана"));
		assert.ok(modalHtml.includes("0%"));
		assert.equal(modalHtml.includes("25%"), false);
		assert.equal(/<button[^>]*data-testid="payroll-studio-primary-cta"[^>]*\sdisabled/.test(modalHtml), false);

		// Verify CSV export outputs "Не задана" and "0%" instead of "null%" or "25%"
		const capturedBlobs: Blob[] = [];
		const origCreateObjectURL = URL.createObjectURL;
		const origRevokeObjectURL = URL.revokeObjectURL;
		const origDocument = (globalThis as { document?: unknown }).document;
		URL.createObjectURL = (obj: Blob | MediaSource) => {
			if (obj instanceof Blob) capturedBlobs.push(obj);
			return "blob:test-csv";
		};
		URL.revokeObjectURL = () => {};
		(globalThis as { document?: unknown }).document = {
			createElement: () => ({ href: "", download: "", click: () => {} }),
		};
		try {
			exportDoctorPayrollToCsv(
				[
					{ doctor: DOCTOR_UNCONFIGURED, summary: missingSummary },
					{ doctor: DOCTOR_EXPLICIT_ZERO, summary: zeroSummary },
				],
				{ labelRu: "Октябрь 2026", startIso: "2026-10-01", endIso: "2026-10-31" },
			);
		} finally {
			URL.createObjectURL = origCreateObjectURL;
			URL.revokeObjectURL = origRevokeObjectURL;
			(globalThis as { document?: unknown }).document = origDocument;
		}
		const blob = capturedBlobs[0];
		assert.ok(blob);
		const csvText = await blob.text();
		assert.ok(csvText.includes("Не задана"));
		assert.ok(csvText.includes("0%"));
		assert.equal(csvText.includes("null%"), false);
		assert.equal(csvText.includes("25%"), false);
	});
});
