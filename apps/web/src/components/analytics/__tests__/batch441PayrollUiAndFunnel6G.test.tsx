import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { DoctorPayrollResult } from "@dental/shared/payroll";
import { AssistantPayrollTable } from "../AssistantPayrollTable";
import { DoctorPayrollReport } from "../DoctorPayrollReport";
import { AnalyticsForecastLtvSubtab } from "../insights/AnalyticsForecastLtvSubtab";
import { generateDoctorPayslipHtml } from "../../payroll/exports/doctorPayslipHtmlExporter";
import { computeCategoryCards } from "../../finance/doctorPayoutWallet/categoryCardComputer";
import { exportDoctorPayrollToCsv } from "../doctorPayrollExportUtils";

describe("Batch441 — Payroll UI, Solo Doctor, Payslip, Category Cards & LTV Subtab 6G", () => {
	test("1. AssistantPayrollTable renders 'Ставка не задана' when rateConfigured=false instead of 0,00 ₽", () => {
		const html = renderToString(
			React.createElement(AssistantPayrollTable, {
				loading: false,
				assistantRows: [
					{
						assistantId: "a-1",
						assistantName: "Иванова Мария",
						role: "Ассистент стоматолога",
						rateConfigured: false,
						appointmentsAssisted: 14,
						shiftsCount: 4,
						hoursWorked: 24,
						radiographCount: 3,
						surgeryCount: 1,
						baseShiftPayoutRub: 0,
						baseShiftPayoutKopecks: 0,
						radiographPayoutRub: 0,
						radiographPayoutKopecks: 0,
						surgeryPayoutRub: 0,
						surgeryPayoutKopecks: 0,
						grossPayoutRub: 0,
						grossPayoutKopecks: 0,
						ndflTaxRub: 0,
						ndflTaxKopecks: 0,
						payoutRub: 0,
						payoutKopecks: 0,
					},
				],
			}),
		);
		assert.ok(html.includes("Ставка не задана"));
		assert.ok(html.includes("Не рассчитано"));
		assert.equal(html.includes("НДФЛ 13%"), false);
	});

	test("2. DoctorPayrollReport hides Assistants tab and team models in solo_doctor mode and uses '—' while loading", () => {
		const html = renderToString(
			React.createElement(DoctorPayrollReport, {
				period: "month",
				isSoloDoctor: true,
			}),
		);
		assert.equal(html.includes("payroll-role-assistants"), false);
		assert.equal(html.includes("Скидка с врача"), false);
		assert.equal(html.includes("Сначала клиника"), false);
		assert.equal(html.includes(">...<"), false);
	});

	test("3. doctorPayslipHtmlExporter keeps 0 ₽ salaried employee as employee (never ИП/Самозанятый or НПД 6%)", () => {
		const result: DoctorPayrollResult = {
			doctorId: "d-1",
			doctorName: "Петров Иван",
			specialtyId: "therapist",
			specialtyTitleRu: "Терапевт",
			periodLabelRu: "Сентябрь 2026",
			totalGrossRevenueKop: 0,
			totalLabDeductionsKop: 0,
			totalMaterialDeductionsKop: 0,
			totalNetBaseKop: 0,
			baseCommissionPercent: 30,
			earnedBaseCommissionKop: 0,
			earnedRetailCommissionKop: 0,
			kpiTierBadgeRu: "База",
			kpiBonusEarnedKop: 0,
			manualAdjustmentKop: 0,
			minimumGuaranteeApplied: false,
			grossPayoutBeforeTaxKop: 0,
			ndfl13TaxKop: 0,
			ndfl15TaxKop: 0,
			ndflTaxKop: 0,
			netPayoutToDoctorKop: 0,
			taxRegime: "employee",
			payoutModel: "percentage",
			advancePayoutKop: 200_000,
			mainPayoutKop: 0,
		};
		const html = generateDoctorPayslipHtml(result, "ООО Тест");
		assert.equal(html.includes("ИП / Самозанятый"), false);
		assert.equal(html.includes("НПД 6%"), false);
		assert.ok(html.includes("Остаток к перечислению:"));
		assert.equal(html.includes("ОСТАТОК К ПЕРЕЧИСЛЕНИЮ:"), false);
	});

	test("4. categoryCardComputer emits null ratePct when lab/material deduction % not configured", () => {
		const cards = computeCategoryCards({
			doctorUserId: "d-1",
			doctorName: "Врач",
			role: "dentist",
			isActive: true,
			revenueRub: 10000,
			paymentCount: 1,
			materialCostRub: 500,
			materialMovements: 1,
			materialMovementsUnpriced: 0,
			materialsState: "counted",
			labCostRub: 1000,
			withheldLabRub: 1000,
			withheldMaterialRub: 500,
			commissionPct: 30,
			materialDeductionPct: null,
			labDeductionPct: null,
			rateEffectiveFrom: null,
			rateRowCount: 1,
			state: "computed",
			accruedRub: 2550,
			payoutRub: 2550,
			note: "",
		});
		const labCard = cards.find((c) => c.id === "cat-lab-deduction");
		const matCard = cards.find((c) => c.id === "cat-material-deduction");
		assert.equal(labCard?.ratePct, null);
		assert.equal(matCard?.ratePct, null);
	});

	test("5. AnalyticsForecastLtvSubtab renders secondary button for 'Пересчитать витрину' (no pCTA=2)", () => {
		const html = renderToString(
			React.createElement(AnalyticsForecastLtvSubtab, {
				isSoloDoctor: true,
			}),
		);
		assert.ok(html.includes("Пересчитать витрину"));
		assert.equal(html.includes("bg-[var(--primary)]"), false, "Subtab button must be secondary, not primary");
		assert.equal(typeof exportDoctorPayrollToCsv, "function");
	});
});
