import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateProgressiveNdflTax } from "../finance/payrollModules/progressiveNdflCalculator.js";
import {
	calculateDoctorPeriodPayroll,
	calculateAssistantPeriodPayroll,
	generateDoctorPayrollCsv,
	DOCTOR_SPECIALTY_PAYROLL_PRESETS,
	ASSISTANT_SHIFT_RULE,
	KPI_BONUS_TIERS,
	type DoctorCompletedServiceItem,
} from "../finance/doctorPayrollEngine.js";

describe("Doctor & Staff Piece-Rate Payroll Engine", () => {
	it("1.1 Calculates therapist commission with material deductions, NDFL 13%, without false guarantee inflation", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-101",
				dateIso: "2026-08-01",
				patientName: "Иванова Мария Петровна",
				medicalCardNumber: "043/у-101",
				serviceNameRu: "Эстетическая реставрация зуба 1.1 (Filtek Supreme)",
				category: "therapy",
				grossRevenueKop: 1000000, // 10,000.00 RUB
				labCostKop: 0,
				materialCostKop: 200000, // 2,000.00 RUB (materials deducted)
			},
		];

		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Д-р Смирнов А. В.",
			specialtyId: "therapist", // 30% default (First Principles)
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
		});

		assert.equal(res.totalGrossRevenueKop, 1000000);
		assert.equal(res.totalMaterialDeductionsKop, 200000);
		assert.equal(res.totalNetBaseKop, 800000); // 8,000.00 RUB
		assert.equal(res.baseCommissionPercent, 30);
		// Pre-guarantee earned: 30% of 8,000 = 2,400 RUB (240,000 kop)
		// Min guarantee is false by default: piece-rate fairness (no 60,000 RUB distortion for 1 filling)
		assert.equal(res.minimumGuaranteeApplied, false);
		assert.equal(res.grossPayoutBeforeTaxKop, 240000); // 2,400.00 RUB
		assert.equal(res.ndfl13TaxKop, 31200); // 13% of 2,400 = 312.00 RUB
		assert.equal(res.netPayoutToDoctorKop, 208800); // 2,088.00 RUB
	});

	it("1.2 Calculates orthopedist commission with dental lab (ЗТЛ) deductions", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-201",
				dateIso: "2026-08-10",
				patientName: "Кузнецов Петр Сергеевич",
				medicalCardNumber: "043/у-201",
				serviceNameRu: "Коронка из диоксида циркония на имплантате Straumann",
				category: "orthopedics",
				grossRevenueKop: 45000000, // 450,000.00 RUB
				labCostKop: 12000000, // 120,000.00 RUB (dental lab bill deducted)
				materialCostKop: 0,
			},
		];

		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-2",
			doctorName: "Д-р Ортопедов К. М.",
			specialtyId: "orthopedist", // 30% default, deducts lab
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
		});

		assert.equal(res.totalGrossRevenueKop, 45000000);
		assert.equal(res.totalLabDeductionsKop, 12000000);
		assert.equal(res.totalMaterialDeductionsKop, 0);
		assert.equal(res.totalNetBaseKop, 33000000); // 330,000.00 RUB
		// 30% of 330,000 = 99,000 RUB (9,900,000 kop)
		// Min guarantee for orthopedist is 80,000 RUB -> 99,000 > 80,000 so guaranteeApplied = false
		assert.equal(res.minimumGuaranteeApplied, false);
		assert.equal(res.grossPayoutBeforeTaxKop, 9900000);
		assert.equal(res.ndfl13TaxKop, 1287000); // 13% of 99,000 = 12,870.00 RUB
		assert.equal(res.netPayoutToDoctorKop, 8613000); // 86,130.00 RUB
	});

	it("1.3 Calculates high revenue doctor with KPI Tier 1 (+5% bonus)", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-301",
				dateIso: "2026-08-15",
				patientName: "Вип Клиент",
				medicalCardNumber: "043/у-301",
				serviceNameRu: "Тотальная реабилитация All-on-4 / All-on-6",
				category: "therapy",
				grossRevenueKop: 120000000, // 1,200,000.00 RUB (triggers Tier 1: min 1,000,000 -> +5%)
				labCostKop: 0,
				materialCostKop: 20000000, // 200,000.00 RUB
			},
		];

		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-3",
			doctorName: "Д-р Топмастер В. В.",
			specialtyId: "therapist",
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
		});

		assert.equal(res.kpiBonusPercent, 5);
		assert.equal(res.minimumGuaranteeApplied, false);
		// Net base: 1,000,000 RUB (100,000,000 kop)
		// 30% base = 300,000 RUB (30,000,000 kop)
		// 5% KPI = 50,000 RUB (5,000,000 kop)
		// Gross = 350,000 RUB (35,000,000 kop)
		assert.equal(res.earnedBaseCommissionKop, 30000000);
		assert.equal(res.kpiBonusEarnedKop, 5000000);
		assert.equal(res.grossPayoutBeforeTaxKop, 35000000);
		// NDFL 13% = 45,500 RUB (4,550,000 kop)
		assert.equal(res.ndfl13TaxKop, 4550000);
		// Net = 304,500 RUB (30,450,000 kop)
		assert.equal(res.netPayoutToDoctorKop, 30450000);
	});

	it("1.4 Calculates retail home hygiene sales commission (Curaprox / Oral-B)", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-401",
				dateIso: "2026-08-05",
				patientName: "Пациент Гигиены",
				medicalCardNumber: "043/у-401",
				serviceNameRu: "Комплексная профессиональная гигиена Air-Flow",
				category: "hygiene",
				grossRevenueKop: 800000, // 8,000.00 RUB
				labCostKop: 0,
				materialCostKop: 0,
			},
			{
				id: "srv-402",
				dateIso: "2026-08-05",
				patientName: "Пациент Гигиены",
				medicalCardNumber: "043/у-401",
				serviceNameRu: "Набор зубных щеток Curaprox 5460 Ultra Soft + Enzycal",
				category: "retail_hygiene",
				grossRevenueKop: 250000, // 2,500.00 RUB (15% commission for hygienist preset)
				labCostKop: 0,
				materialCostKop: 0,
			},
		];

		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-4",
			doctorName: "Гигиенист Чистова Е. А.",
			specialtyId: "hygienist", // 30% base, 15% retail
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
		});

		// 30% of 8,000 = 2,400 RUB (240,000 kop)
		// 15% of 2,500 = 375 RUB (37,500 kop)
		assert.equal(res.earnedBaseCommissionKop, 240000);
		assert.equal(res.earnedRetailCommissionKop, 37500);
		// Min guarantee is false by default
		assert.equal(res.minimumGuaranteeApplied, false);
		// Total earned: 2,400 + 375 = 2,775 RUB (277,500 kop)
		assert.equal(res.grossPayoutBeforeTaxKop, 277500);
		// NDFL 13%: 13% of 2,775 = 360.75 -> rounded to 361.00 RUB (36,100 kop) per Art. 225
		assert.equal(res.ndfl13TaxKop, 36100);
		assert.equal(res.netPayoutToDoctorKop, 241400);
	});

	it("1.5 Calculates assistant shift rate + radiograph & surgery bonuses", () => {
		const res = calculateAssistantPeriodPayroll(
			"asst-1",
			"Ассистент Анна Иванова",
			"Август 2026",
			[
				{
					id: "shift-1",
					dateIso: "2026-08-01",
					shiftType: "standard_6h",
					hoursWorked: 6,
					radiographsTakenCount: 4, // 4 * 150 = 600 RUB (60,000 kop)
					surgeriesAssistedCount: 1, // 1 * 200 = 200 RUB (20,000 kop)
				},
				{
					id: "shift-2",
					dateIso: "2026-08-02",
					shiftType: "full_12h",
					hoursWorked: 12,
					radiographsTakenCount: 6, // 6 * 150 = 900 RUB (90,000 kop)
					surgeriesAssistedCount: 2, // 2 * 200 = 400 RUB (40,000 kop)
				},
			],
		);

		// Shift 1: 3,500 RUB (350,000 kop)
		// Shift 2: 7,000 RUB (700,000 kop)
		// Base shifts total: 10,500 RUB (1,050,000 kop)
		assert.equal(res.baseShiftPayoutKop, 1050000);
		// Total radiographs: 10 * 150 = 1,500 RUB (150,000 kop)
		assert.equal(res.radiographPayoutKop, 150000);
		// Total surgeries: 3 * 200 = 600 RUB (60,000 kop)
		assert.equal(res.surgeryPayoutKop, 60000);
		// Gross total: 10,500 + 1,500 + 600 = 12,600 RUB (1,260,000 kop)
		assert.equal(res.totalGrossPayoutKop, 1260000);
		// NDFL 13%: 13% of 12,600 = 1,638 RUB (163,800 kop)
		assert.equal(res.ndfl13TaxKop, 163800);
		// Net to assistant: 12,600 - 1,638 = 10,962 RUB (1,096,200 kop)
		assert.equal(res.netPayoutToAssistantKop, 1096200);
	});

	it("1.6 Generates valid Russian doctor payslip summary CSV with UTF-8 BOM", () => {
		const resWithServices = calculateDoctorPeriodPayroll({
			doctorId: "doc-1",
			doctorName: "Д-р Смирнов А. В.",
			specialtyId: "therapist",
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services: [
				{
					id: "srv-1",
					dateIso: "2026-08-01",
					patientName: "Пациент",
					medicalCardNumber: "043/у-01",
					serviceNameRu: "Консультация врача-стоматолога",
					category: "therapy",
					grossRevenueKop: 100000,
					labCostKop: 0,
					materialCostKop: 0,
				},
			],
		});
		const csv = generateDoctorPayrollCsv([resWithServices]);
		assert.ok(csv.startsWith("\uFEFF"));
		assert.ok(csv.includes("Табельный ID;Врач;Специальность;Период"));
		assert.ok(csv.includes("Д-р Смирнов А. В."));
		assert.ok(csv.includes("261.00")); // Net payout rub "На руки"
		assert.ok(csv.includes("39.00"));  // NDFL 13% tax rub
	});

	it("1.7 Enforces NDFL 13% rounding to whole rubles per Art. 225 p. 6 Tax Code RF with non-trivial kopecks", () => {
		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-exact",
			doctorName: "Д-р Точный Р. Ф.",
			specialtyId: "therapist", // 25%
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services: [
				{
					id: "srv-exact-1",
					dateIso: "2026-08-10",
					patientName: "Пациент",
					medicalCardNumber: "043/у-exact",
					serviceNameRu: "Эндодонтия сложная",
					category: "therapy",
					grossRevenueKop: 40000000, // 400,000.00 RUB
					labCostKop: 0,
					materialCostKop: 13333333, // 133,333.33 RUB
				},
			],
		});

		// Net base: 400,000.00 - 133,333.33 = 266,666.67 RUB (26,666,667 kop)
		assert.equal(res.totalNetBaseKop, 26666667);
		// 30% of net base = Math.round(26666667 * 0.30) = 8,000,000 kop (80,000.00 RUB)
		assert.equal(res.grossPayoutBeforeTaxKop, 8000000);
		// Art. 225 p. 6 Tax Code RF: 80,000 * 0.13 = 10,400 RUB (1,040,000 kop)
		assert.equal(res.ndfl13TaxKop, 1040000);
		// Net payout: 8,000,000 - 1,040,000 = 6,960,000 kop (69,600.00 RUB)
		assert.equal(res.netPayoutToDoctorKop, 6960000);
		// Zero drift invariant: gross = ndfl + net
		assert.equal(res.grossPayoutBeforeTaxKop, res.ndfl13TaxKop + res.netPayoutToDoctorKop);
	});

	it("1.8 Progressive NDFL (2025 scale: 13/15/18/20/22 per Art. 224 p. 1.1) with whole-ruble rounding per Art. 225 p. 6 Tax Code RF", () => {
		// Scenario A: Payout crosses the 2025 progressive tiers in a single period
		// Gross payout before tax: 7,500,000 RUB (750,000,000 kop)
		// 2025 scale (176-ФЗ): 2.4M @ 13% = 312,000 RUB; (5M - 2.4M) @ 15% = 390,000 RUB;
		// (7.5M - 5M) @ 18% = 450,000 RUB. Total tax = 1,152,000 RUB (115,200,000 kop)
		// Net to doctor = 6,348,000 RUB (634,800,000 kop)
		const servicesStraddle: DoctorCompletedServiceItem[] = [
			{
				id: "srv-top-1",
				dateIso: "2026-08-20",
				patientName: "Пациент Премиум",
				medicalCardNumber: "043/у-999",
				serviceNameRu: "Тотальная реконструкция челюстей (All-on-6 Nobel)",
				category: "surgery",
				grossRevenueKop: 3000000000, // 30,000,000 RUB
				labCostKop: 0,
				materialCostKop: 0,
			},
		];

		const resStraddle = calculateDoctorPeriodPayroll({
			doctorId: "doc-straddle",
			doctorName: "Д-р Прогрессивный П. П.",
			specialtyId: "surgeon_implantologist", // 20%
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services: servicesStraddle,
		});

		// Net base: 30,000,000 RUB
		// 20% base = 6,000,000 RUB (600,000,000 kop)
		// KPI bonus: Tier 1 (+5%) on 30M -> 5% of 30M = 1,500,000 RUB -> Gross = 7,500,000 RUB (750,000,000 kop)
		assert.equal(resStraddle.grossPayoutBeforeTaxKop, 750000000);
		assert.equal(resStraddle.isProgressiveTaxApplied, true);
		// Base-tier portion (first 2.4M of gross) @ 13% = 312,000 RUB (31,200,000 kop)
		assert.equal(resStraddle.ndfl13TaxKop, 31200000);
		// Progressive tiers (15/18/20/22 above 2.4M): 1,152,000 - 312,000 = 840,000 RUB (84,000,000 kop)
		assert.equal(resStraddle.ndfl15TaxKop, 84000000);
		// Total tax: 312,000 + 390,000 + 450,000 = 1,152,000 RUB (115,200,000 kop)
		assert.equal(resStraddle.ndflTaxKop, 115200000);
		// Net to doctor: 7,500,000 - 1,152,000 = 6,348,000 RUB (634,800,000 kop)
		assert.equal(resStraddle.netPayoutToDoctorKop, 634800000);

		// Scenario B: Doctor already had 5,000,000 RUB YTD cumulative gross income
		// Every ruble of this payout lands in the 18% tier (5M–20M) of the 2025 scale
		const resAlreadyAbove = calculateDoctorPeriodPayroll({
			doctorId: "doc-already-above",
			doctorName: "Д-р Высокодоходный В. Д.",
			specialtyId: "therapist", // 30%
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services: [
				{
					id: "srv-norm-1",
					dateIso: "2026-08-10",
					patientName: "Пациент",
					medicalCardNumber: "043/у-01",
					serviceNameRu: "Реставрация зуба",
					category: "therapy",
					grossRevenueKop: 40000000, // 400,000 RUB
					labCostKop: 0,
					materialCostKop: 0,
				},
			],
			cumulativeYtdGrossKop: 500000000, // Exactly 5,000,000 RUB already accumulated
		});

		// 30% of 400,000 = 120,000 RUB (12,000,000 kop)
		assert.equal(resAlreadyAbove.grossPayoutBeforeTaxKop, 12000000);
		assert.equal(resAlreadyAbove.isProgressiveTaxApplied, true);
		assert.equal(resAlreadyAbove.ndfl13TaxKop, 0);
		// 18% of 120,000 (marginal on YTD diff) = 21,600 RUB (2,160,000 kop)
		assert.equal(resAlreadyAbove.ndfl15TaxKop, 2160000);
		assert.equal(resAlreadyAbove.ndflTaxKop, 2160000);
		assert.equal(resAlreadyAbove.netPayoutToDoctorKop, 9840000); // 98,400 RUB

		// Boundary matrix: 2.4M, 2.4M+1RUB, 5M, 20M, 50M, straddle 2.35M+150k, negative/zero refund
		const boundaryCases: Array<{ payout: number; ytd: number; label: string }> = [
			{ payout: 240_000_000, ytd: 0, label: "exact 2.4M" },
			{ payout: 240_000_100, ytd: 0, label: "2.4M + 1 RUB" },
			{ payout: 15_000_000, ytd: 235_000_000, label: "straddle 2.35M + 150k" },
			{ payout: 500_000_000, ytd: 0, label: "exact 5M" },
			{ payout: 2_000_000_000, ytd: 0, label: "exact 20M" },
			{ payout: 5_000_000_000, ytd: 0, label: "exact 50M" },
			{ payout: 100_000_000, ytd: 5_000_000_000, label: "1M above 50M (22%)" },
			{ payout: 10_000_000, ytd: -50_000_000, label: "negative YTD cumulative" },
			{ payout: -10_000_000, ytd: 300_000_000, label: "negative refund payout" },
			{ payout: 0, ytd: 300_000_000, label: "zero payout" },
		];
		for (const c of boundaryCases) {
			const r = calculateProgressiveNdflTax(c.payout, c.ytd);
			assert.equal(r.ndfl13TaxKop + r.ndfl15TaxKop, r.ndflTaxKop, `sum invariant failed for ${c.label}`);
			assert.ok(Number.isFinite(r.effectiveRatePercent), `effectiveRatePercent finite for ${c.label}`);
		}
		const straddle235 = calculateProgressiveNdflTax(15_000_000, 235_000_000);
		assert.equal(straddle235.ndfl13TaxKop, 650_000); // 50k @ 13% = 6,500 RUB
		assert.equal(straddle235.ndfl15TaxKop, 1_500_000); // 100k @ 15% = 15,000 RUB
		assert.equal(straddle235.ndflTaxKop, 2_150_000);
		assert.equal(straddle235.isProgressiveApplied, true);
		const over50M = calculateProgressiveNdflTax(100_000_000, 5_000_000_000);
		assert.equal(over50M.ndfl13TaxKop, 0);
		assert.equal(over50M.ndfl15TaxKop, 22_000_000);
		assert.equal(over50M.ndflTaxKop, 22_000_000);
	});

	it("1.9 Protects general clinic overhead consumables (gloves, napkins, saliva ejectors) from doctor salary deduction", () => {
		const servicesWithOverhead: DoctorCompletedServiceItem[] = [
			{
				id: "srv-overhead-1",
				dateIso: "2026-08-15",
				patientName: "Пациент Терапии",
				medicalCardNumber: "043/у-701",
				serviceNameRu: "Лечение периодонтита зуба 4.6",
				category: "therapy",
				grossRevenueKop: 2000000, // 20,000 RUB
				labCostKop: 0,
				materialCostKop: 350000, // Total material cost 3,500 RUB
				materialItems: [
					{ name: "Салфетка нагрудная стоматологическая", costKop: 5000 }, // 50 RUB overhead
					{ name: "Ватные валики стоматологические 10 мм", costKop: 4000 }, // 40 RUB overhead
					{ name: "Слюноотсос одноразовый с наконечником", costKop: 6000 }, // 60 RUB overhead
					{ name: "Перчатки нитриловые неопудренные", costKop: 15000 },     // 150 RUB overhead
					{ name: "Маска медицинская трехслойная", costKop: 5000 },          // 50 RUB overhead
					{ name: "Композит Filtek Ultimate шприц A2", costKop: 265000 },    // 2,650 RUB direct clinical material
				],
			},
		];

		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-clean-overhead",
			doctorName: "Д-р Защищенный З. П.",
			specialtyId: "therapist", // 30%
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services: servicesWithOverhead,
		});

		// Overhead total: 50 + 40 + 60 + 150 + 50 = 350 RUB = 35,000 kop
		assert.equal(res.overheadConsumablesCoveredKop, 35000);
		// Direct material deducted from doctor: ONLY 2,650 RUB (265,000 kop)
		assert.equal(res.totalMaterialDeductionsKop, 265000);
		// Net base: 20,000 - 2,650 = 17,350 RUB (1,735,000 kop) (NOT 20,000 - 3,500 = 16,500)
		assert.equal(res.totalNetBaseKop, 1735000);
		// 30% of 17,350 = 5,205.00 RUB -> 520,500 kop
		assert.equal(res.earnedBaseCommissionKop, 520500);
	});

	it("1.10 Zero NDFL deduction for self-employed doctor (ИП / Самозанятый) and solo practitioner (Mandate 8e/8n)", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-solo-1",
				dateIso: "2026-08-20",
				patientName: "Самозанятый Клиент",
				medicalCardNumber: "043/у-801",
				serviceNameRu: "Комплексная реставрация зуба",
				category: "therapy",
				grossRevenueKop: 10000000, // 100,000 RUB
				labCostKop: 0,
				materialCostKop: 1000000, // 10,000 RUB
			},
		];

		const resSelfEmployed = calculateDoctorPeriodPayroll({
			doctorId: "doc-self-employed",
			doctorName: "Д-р Свободный С. С.",
			specialtyId: "general_dentist",
			customBasePercentage: 25,
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
			taxRegime: "self_employed",
		});

		// Net base: 90,000 RUB -> 25% = 22,500 RUB (2,250,000 kop)
		// Minimum guarantee is false by default: self-employed gets actual earned 22,500 RUB
		assert.equal(resSelfEmployed.minimumGuaranteeApplied, false);
		assert.equal(resSelfEmployed.grossPayoutBeforeTaxKop, 2250000);
		assert.equal(resSelfEmployed.ndfl13TaxKop, 0);
		assert.equal(resSelfEmployed.ndflTaxKop, 0);
		assert.equal(resSelfEmployed.netPayoutToDoctorKop, 2250000);
		assert.equal(resSelfEmployed.taxRegime, "self_employed");

		const resSoloDoc = calculateDoctorPeriodPayroll({
			doctorId: "doc-solo-auto",
			doctorName: "Д-р Соло И. П.",
			specialtyId: "solo_practitioner", // 100%
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
		});

		assert.equal(resSoloDoc.ndfl13TaxKop, 0);
		assert.equal(resSoloDoc.ndflTaxKop, 0);
		assert.equal(resSoloDoc.netPayoutToDoctorKop, resSoloDoc.grossPayoutBeforeTaxKop);
		assert.equal(resSoloDoc.taxRegime, "self_employed");
	});

	it("1.11 Chair rental mode (Mandates 8e, 8n): Revenue - Chair Rental - ZTL - Materials = Net Income + Advance & NPD 6%", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-chair-1",
				dateIso: "2026-08-05",
				patientName: "Пациент Аренды",
				medicalCardNumber: "043/у-901",
				serviceNameRu: "Протезирование на диоксиде циркония",
				category: "orthopedics",
				grossRevenueKop: 25000000, // 250,000.00 RUB
				labCostKop: 5000000, // 50,000.00 RUB
				materialCostKop: 1000000, // 10,000.00 RUB
			},
		];

		const res = calculateDoctorPeriodPayroll({
			doctorId: "doc-chair-solo",
			doctorName: "Д-р Арендатор К. С.",
			specialtyId: "general_dentist",
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
			payoutModel: "chair_rental",
			chairRentalKop: 4000000, // 40,000.00 RUB chair rental
			advancePayoutKop: 5000000, // 50,000.00 RUB advance paid earlier
		});

		// Revenue (250,000) - Lab (50,000) - Materials (10,000) - Rental (40,000) = 150,000.00 RUB net (15,000,000 kop)
		assert.equal(res.payoutModel, "chair_rental");
		assert.equal(res.chairRentalKop, 4000000);
		assert.equal(res.totalGrossRevenueKop, 25000000);
		assert.equal(res.totalLabDeductionsKop, 5000000);
		assert.equal(res.totalMaterialDeductionsKop, 1000000);
		assert.equal(res.totalNetBaseKop, 15000000);
		assert.equal(res.grossPayoutBeforeTaxKop, 15000000);
		assert.equal(res.netPayoutToDoctorKop, 15000000);
		assert.equal(res.ndfl13TaxKop, 0); // Self-employed / solo doctor: no NDFL withheld
		assert.equal(res.taxRegime, "self_employed");
		// Advance split: advance 50,000 RUB, main payout remainder: 100,000 RUB
		assert.equal(res.advancePayoutKop, 5000000);
		assert.equal(res.mainPayoutKop, 10000000);
		// Self-employed NPD 6%: 6% of 150,000 = 9,000.00 RUB (900,000 kop)
		assert.equal(res.npd6TaxKop, 900000);
	});

	it("1.12 Explicitly applies minimum guarantee when applyMinimumGuarantee: true is passed", () => {
		const services: DoctorCompletedServiceItem[] = [
			{
				id: "srv-guar-1",
				dateIso: "2026-08-01",
				patientName: "Пациент Гарантии",
				medicalCardNumber: "043/у-01",
				serviceNameRu: "Консультация",
				category: "therapy",
				grossRevenueKop: 100000, // 1,000 RUB
				labCostKop: 0,
				materialCostKop: 0,
			},
		];

		// Month period: 2026-08-01 to 2026-08-31 (full month guarantee = 60,000 RUB)
		const resMonth = calculateDoctorPeriodPayroll({
			doctorId: "doc-guar-month",
			doctorName: "Д-р Гарантированный Г. Г.",
			specialtyId: "therapist", // 60,000 RUB min guarantee (6,000,000 kop)
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-31",
			services,
			applyMinimumGuarantee: true,
		});

		assert.equal(resMonth.minimumGuaranteeApplied, true);
		assert.equal(resMonth.grossPayoutBeforeTaxKop, 6000000);
		assert.equal(resMonth.ndfl13TaxKop, 780000);
		assert.equal(resMonth.netPayoutToDoctorKop, 5220000);

		// Single day period: 2026-08-01 to 2026-08-01 (1 of 31 days)
		const resDay = calculateDoctorPeriodPayroll({
			doctorId: "doc-guar-day",
			doctorName: "Д-р Дневной Д. Д.",
			specialtyId: "therapist",
			periodStartIso: "2026-08-01",
			periodEndIso: "2026-08-01",
			services,
			applyMinimumGuarantee: true,
		});

		// 1 day guarantee: 6,000,000 * (1/31) = 193,548 kop
		// Doctor earned: 30% of 1,000 = 300 RUB (30,000 kop) < 193,548 kop
		assert.equal(resDay.minimumGuaranteeApplied, true);
		assert.equal(resDay.grossPayoutBeforeTaxKop, 193548);
	});

	it("1.13 IDENT 3 salary models (gross_before_discount, 2A proportional, 2B doctor_bears_discount) with salaryPriceKop", () => {
		// Service listPrice = 10,000 RUB (1,000,000 kop), salaryPrice = 8,000 RUB (800,000 kop), discount = 2,000 RUB (200,000 kop)
		// Patient paid 8,000 RUB (800,000 kop), commission = 30%, self_employed (0 NDFL)
		const baseItem = {
			id: "srv-ident-1",
			dateIso: "2026-10-15",
			patientName: "Пациент ИДЕНТ",
			medicalCardNumber: "043-901",
			serviceNameRu: "Эндодонтия канала",
			category: "therapy" as const,
			grossRevenueKop: 800000,
			listPriceKop: 1000000,
			discountKop: 200000,
			salaryPriceKop: 800000,
			labCostKop: 0,
			materialCostKop: 0,
			doctorId: "doc-ident",
			isPaid: true,
			actuallyPaidGrossKop: 800000,
		};

		// Formula 1: Gross before discount -> base = salaryPriceKop (800,000) -> 30% = 240,000 kop
		const f1 = calculateDoctorPeriodPayroll({
			doctorId: "doc-ident",
			doctorName: "Д-р Идентов И.И.",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [baseItem],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			identSalaryModel: "gross_before_discount",
		});
		assert.equal(f1.totalGrossRevenueKop, 800000);
		assert.equal(f1.earnedBaseCommissionKop, 240000);
		assert.equal(f1.serviceSalaryPriceKop, 800000);

		// Formula 2A: Proportional discount -> 800,000 * (1 - 200,000/1,000,000) = 640,000 -> 30% = 192,000 kop
		const f2a = calculateDoctorPeriodPayroll({
			doctorId: "doc-ident",
			doctorName: "Д-р Идентов И.И.",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [baseItem],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			identSalaryModel: "net_proportional_discount",
		});
		assert.equal(f2a.totalGrossRevenueKop, 640000);
		assert.equal(f2a.earnedBaseCommissionKop, 192000);

		// Formula 2B: Doctor bears full discount -> max(0, 800,000 - 200,000) = 600,000 -> 30% = 180,000 kop
		const f2b = calculateDoctorPeriodPayroll({
			doctorId: "doc-ident",
			doctorName: "Д-р Идентов И.И.",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [baseItem],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			identSalaryModel: "net_doctor_bears_discount",
		});
		assert.equal(f2b.totalGrossRevenueKop, 600000);
		assert.equal(f2b.earnedBaseCommissionKop, 180000);
	});

	it("1.14 IDENT Cash Advance 3 policies (clinic_first, doctor_first, proportional) on partial payment", () => {
		// listPrice = 10,000 RUB, salaryPrice = 7,000 RUB (clinic cost = 3,000 RUB), discount = 0, patient paid = 5,000 RUB
		const partialItem = {
			id: "srv-adv-1",
			dateIso: "2026-10-16",
			patientName: "Пациент Авансов",
			medicalCardNumber: "043-902",
			serviceNameRu: "Коронка металлокерамическая",
			category: "orthopedics" as const,
			grossRevenueKop: 1000000,
			listPriceKop: 1000000,
			discountKop: 0,
			salaryPriceKop: 700000,
			labCostKop: 0,
			materialCostKop: 0,
			doctorId: "doc-adv",
			isPaid: true,
			actuallyPaidGrossKop: 500000,
		};

		// clinic_first: max(0, 500,000 - 300,000) = 200,000 -> 30% = 60,000 kop
		const clinicFirst = calculateDoctorPeriodPayroll({
			doctorId: "doc-adv",
			doctorName: "Д-р Авансов А.А.",
			specialtyId: "orthopedist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [partialItem],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "clinic_first",
		});
		assert.equal(clinicFirst.totalGrossRevenueKop, 200000);
		assert.equal(clinicFirst.earnedBaseCommissionKop, 60000);

		// doctor_first: min(500,000, 700,000) = 500,000 -> 30% = 150,000 kop
		const doctorFirst = calculateDoctorPeriodPayroll({
			doctorId: "doc-adv",
			doctorName: "Д-р Авансов А.А.",
			specialtyId: "orthopedist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [partialItem],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "doctor_first",
		});
		assert.equal(doctorFirst.totalGrossRevenueKop, 500000);
		assert.equal(doctorFirst.earnedBaseCommissionKop, 150000);

		// proportional: 700,000 * (500,000 / 1,000,000) = 350,000 -> 30% = 105,000 kop
		const proportional = calculateDoctorPeriodPayroll({
			doctorId: "doc-adv",
			doctorName: "Д-р Авансов А.А.",
			specialtyId: "orthopedist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [partialItem],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			identSalaryModel: "net_proportional_discount",
			cashAdvancePolicy: "proportional",
		});
		assert.equal(proportional.totalGrossRevenueKop, 350000);
		assert.equal(proportional.earnedBaseCommissionKop, 105000);
	});

	it("1.15 Negative balance debt carries over into next period without silent Math.max(0) erasure", () => {
		// Month 1: Earned 100,000 kop (30% of 333,333? Actually 1,000,000 * 30% = 300,000), clawback from 2,000,000 refund (600,000 clawback) -> -300,000 deficit!
		const m1 = calculateDoctorPeriodPayroll({
			doctorId: "doc-debt",
			doctorName: "Д-р Долгов Д.Д.",
			specialtyId: "therapist",
			periodStartIso: "2026-09-01",
			periodEndIso: "2026-09-30",
			services: [{
				id: "s-m1",
				dateIso: "2026-09-10",
				patientName: "Пациент 1",
				medicalCardNumber: "043-910",
				serviceNameRu: "Лечение",
				category: "therapy",
				grossRevenueKop: 1000000,
				labCostKop: 0,
				materialCostKop: 0,
				doctorId: "doc-debt",
			}],
			refundDeductions: [{
				serviceId: "ref-m1",
				serviceNameRu: "Возврат за прошлый месяц",
				refundedGrossKop: 2000000,
				dateIso: "2026-09-15",
				reasonRu: "Гарантийный возврат",
				doctorId: "doc-debt",
			}],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			advancePayoutKop: 100000,
		});
		// Deficit = (300,000 - 600,000) - 100,000 advance = -400,000 kop
		assert.equal(m1.signedNetBalanceKop, -400000);
		assert.equal(m1.negativeCarryOverKop, 400000);
		assert.equal(m1.mainPayoutKop, 0);

		// Month 2: Earned 600,000 kop (30% of 2,000,000) minus carried-over 400,000 debt = 200,000 payout!
		const m2 = calculateDoctorPeriodPayroll({
			doctorId: "doc-debt",
			doctorName: "Д-р Долгов Д.Д.",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			services: [{
				id: "s-m2",
				dateIso: "2026-10-05",
				patientName: "Пациент 2",
				medicalCardNumber: "043-911",
				serviceNameRu: "Реставрация",
				category: "therapy",
				grossRevenueKop: 2000000,
				labCostKop: 0,
				materialCostKop: 0,
				doctorId: "doc-debt",
			}],
			customBasePercentage: 30,
			taxRegime: "self_employed",
			priorDebtCarryOverKop: m1.negativeCarryOverKop,
		});
		assert.equal(m2.priorDebtDeductedKop, 400000);
		assert.equal(m2.signedNetBalanceKop, 200000);
		assert.equal(m2.negativeCarryOverKop, 0);
		assert.equal(m2.mainPayoutKop, 200000);
	});

	it("1.16 Deducts positive labCostKop even for therapist preset (deductsLabCosts=false) and ignores negative labCostKop", () => {
		const resPositive = calculateDoctorPeriodPayroll({
			doctorId: "doc-ther-lab",
			doctorName: "Д-р Терапевт Вкладка",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			taxRegime: "self_employed",
			customBasePercentage: 30,
			services: [
				{
					id: "srv-ther-lab-1",
					dateIso: "2026-10-12",
					patientName: "Пациент Керамики",
					medicalCardNumber: "043-950",
					serviceNameRu: "Керамическая вкладка",
					category: "therapy",
					grossRevenueKop: 1_000_000,
					labCostKop: 50_000,
					materialCostKop: 0,
					doctorId: "doc-ther-lab",
				},
			],
		});
		assert.equal(resPositive.totalLabDeductionsKop, 50_000);
		assert.equal(resPositive.totalNetBaseKop, 950_000);
		assert.equal(resPositive.earnedBaseCommissionKop, 285_000);

		const resNegative = calculateDoctorPeriodPayroll({
			doctorId: "doc-ther-lab",
			doctorName: "Д-р Терапевт Вкладка",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			taxRegime: "self_employed",
			customBasePercentage: 30,
			services: [
				{
					id: "srv-ther-lab-2",
					dateIso: "2026-10-12",
					patientName: "Пациент Отрицательный",
					medicalCardNumber: "043-951",
					serviceNameRu: "Осмотр",
					category: "therapy",
					grossRevenueKop: 1_000_000,
					labCostKop: -10_000,
					materialCostKop: 0,
					doctorId: "doc-ther-lab",
				},
			],
		});
		assert.equal(resNegative.totalLabDeductionsKop, 0);
		assert.equal(resNegative.totalNetBaseKop, 1_000_000);
		assert.equal(resNegative.earnedBaseCommissionKop, 300_000);
	});
});
