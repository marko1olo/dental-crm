import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateDoctorPeriodPayroll } from "../payrollModules/doctorPayrollCalculator.js";

describe("Payroll 6G — Labor Code RF Art. 137/138 20% deduction cap & dismissed-doctor warranty rework", () => {
	it("caps priorDebtCarryOverKop deductions at 20% of netAfterTaxKop for salaried employees and defers excess", () => {
		// Gross revenue 1_000_000 kop (10,000 RUB), 30% commission = 300_000 kop gross payout
		// NDFL 13% = 39_000 kop -> netAfterTaxKop = 261_000 kop
		// Art. 137/138 20% cap = floor(261_000 * 20 / 100) = 52_200 kop
		const result = calculateDoctorPeriodPayroll({
			doctorId: "doc-emp-1",
			doctorName: "Иванов И.И.",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			taxRegime: "employee",
			customBasePercentage: 30,
			priorDebtCarryOverKop: 200_000,
			services: [
				{
					id: "srv-1",
					dateIso: "2026-11-10",
					patientName: "Петров П.П.",
					medicalCardNumber: "043-100",
					serviceNameRu: "Лечение кариеса",
					category: "therapy",
					grossRevenueKop: 1_000_000,
					labCostKop: 0,
					materialCostKop: 0,
					doctorId: "doc-emp-1",
				},
			],
		});

		assert.equal(result.grossPayoutBeforeTaxKop, 300_000);
		assert.equal(result.ndflTaxKop, 39_000);
		assert.equal(result.priorDebtCarryOverKop, 200_000);
		assert.equal(result.laborCode137CapApplied, true);
		assert.equal(result.priorDebtDeductedKop, 52_200);
		assert.equal(result.laborCode137DeferredKop, 147_800);
		assert.equal(result.netPayoutToDoctorKop, 261_000 - 52_200);
		assert.equal(result.mainPayoutKop, 208_800);
		assert.equal(result.negativeCarryOverKop, 147_800);
	});

	it("allows exceeding 20% cap when explicit employee consent act (allowExceedLaborCode137Cap) is granted", () => {
		const result = calculateDoctorPeriodPayroll({
			doctorId: "doc-emp-2",
			doctorName: "Сидоров С.С.",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			taxRegime: "employee",
			customBasePercentage: 30,
			priorDebtCarryOverKop: 200_000,
			allowExceedLaborCode137Cap: true,
			services: [
				{
					id: "srv-2",
					dateIso: "2026-11-10",
					patientName: "Смирнов А.А.",
					medicalCardNumber: "043-101",
					serviceNameRu: "Эндодонтия",
					category: "therapy",
					grossRevenueKop: 1_000_000,
					labCostKop: 0,
					materialCostKop: 0,
					doctorId: "doc-emp-2",
				},
			],
		});

		assert.equal(result.laborCode137CapApplied, false);
		assert.equal(result.priorDebtDeductedKop, 200_000);
		assert.equal(result.laborCode137DeferredKop, 0);
		assert.equal(result.mainPayoutKop, 61_000);
		assert.equal(result.negativeCarryOverKop, 0);
	});

	it("pays repairing doctor from clinic warranty fund and never deducts materials when reworking a dismissed doctor's case (MINE-26)", () => {
		const result = calculateDoctorPeriodPayroll({
			doctorId: "doc-repair-1",
			doctorName: "Орлова О.О.",
			specialtyId: "orthopedist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			taxRegime: "employee",
			customBasePercentage: 30,
			services: [
				{
					id: "rework-dismissed-1",
					dateIso: "2026-11-12",
					patientName: "Козлов К.К.",
					medicalCardNumber: "043-202",
					serviceNameRu: "Гарантийная переделка коронки (уволенный врач)",
					category: "orthopedics",
					grossRevenueKop: 0,
					labCostKop: 0,
					materialCostKop: 35_000,
					deductMaterialFromDoctor: true,
					isWarrantyRework: true,
					warrantyType: "doctor_fault",
					originalPerformerId: "doc-dismissed-99",
					originalPerformerDismissed: true,
					warrantyRepairDoctorPayoutKop: 450_000,
					doctorId: "doc-repair-1",
				},
			],
		});

		assert.equal(result.warrantyServicesCount, 1);
		assert.equal(result.earnedBaseCommissionKop, 450_000);
		assert.equal(result.totalMaterialDeductionsKop, 0);
		assert.equal(result.grossPayoutBeforeTaxKop, 450_000);
	});

	it("chains a 137-deferred debt from period A into period B deductions from the persisted negativeCarryOverKop, not the signed net balance (S13-1)", () => {
		const baseInput = {
			doctorId: "doc-chain-1",
			doctorName: "Цепочкин Ц.Ц.",
			specialtyId: "therapist",
			periodStartIso: "2026-11-01",
			periodEndIso: "2026-11-30",
			taxRegime: "employee",
			customBasePercentage: 30,
			services: [
				{
					id: "srv-chain",
					dateIso: "2026-11-10",
					patientName: "Востряков В.В.",
					medicalCardNumber: "043-300",
					serviceNameRu: "Лечение кариеса",
					category: "therapy",
					grossRevenueKop: 500_000,
					labCostKop: 0,
					materialCostKop: 0,
					doctorId: "doc-chain-1",
				},
			],
		} as const;

		// Период A: начисление 150_000, НДФЛ 19_500, netAfterTax 130_500,
		// cap 20% = 26_100. Долг 200_000: удержано 26_100, отложено 173_900.
		// signedNetBalanceA = 130_500 - 200_000 = -69_500 — это НЕ остаток долга.
		const periodA = calculateDoctorPeriodPayroll({
			...baseInput,
			priorDebtCarryOverKop: 200_000,
		});
		assert.equal(periodA.laborCode137CapApplied, true);
		assert.equal(periodA.priorDebtDeductedKop, 26_100);
		assert.equal(periodA.laborCode137DeferredKop, 173_900);
		assert.equal(periodA.negativeCarryOverKop, 173_900);
		assert.equal(periodA.signedNetBalanceKop, -69_500);
		// Хвост: следующий период обязан получить ровно то, что период A
		// персистировал как negativeCarryOverKop (173_900), а не модуль
		// signedNetBalance (-69_500) — иначе уже удержанное в A вычитается дважды.
		const periodB = calculateDoctorPeriodPayroll({
			...baseInput,
			priorDebtCarryOverKop: periodA.negativeCarryOverKop,
		});
		assert.equal(periodB.priorDebtCarryOverKop, 173_900);
		assert.equal(periodB.priorDebtDeductedKop, 26_100);
		assert.equal(periodB.laborCode137DeferredKop, 147_800);
		assert.equal(periodB.negativeCarryOverKop, 147_800);
		// Сходимость: суммарно удержанное за два периода не превышает исходный долг,
		// и остаток долга монотонно убывает (храповик вниз).
		assert.ok(
			periodA.priorDebtDeductedKop + periodB.priorDebtDeductedKop <= 200_000,
		);
		assert.ok(
			periodB.negativeCarryOverKop < periodA.negativeCarryOverKop,
			"remaining deferred debt must strictly decrease period over period",
		);
	});

	it("computes guarantee days ratio strictly in UTC/calendar month without host timezone drift (Feb 28 vs leap Feb 29 vs +03:00 offset)", () => {
		const service = {
			id: "srv-tz-1",
			dateIso: "2026-02-10",
			patientName: "Тест Т.Т.",
			medicalCardNumber: "001",
			serviceNameRu: "Осмотр",
			category: "therapy" as const,
			grossRevenueKop: 0,
			labCostKop: 0,
			materialCostKop: 0,
			doctorId: "doc-tz-1",
		};
		// Full non-leap Feb 2026 (28 days) — must yield ratio = 1 (full guarantee), not 28/31 if host TZ is UTC-5!
		const fullFebNonLeap = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-1",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2026-02-01",
			periodEndIso: "2026-02-28",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [service],
		});
		const halfFebNonLeap = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-1",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2026-02-01",
			periodEndIso: "2026-02-14",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [service],
		});
		const fullFebWithMskOffset = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-1",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2026-02-01T00:00:00+03:00",
			periodEndIso: "2026-02-28T00:00:00+03:00",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [service],
		});
		const fullFebLeap = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-1",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2024-02-01",
			periodEndIso: "2024-02-29",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [{ ...service, dateIso: "2024-02-10" }],
		});
		const twentyEightOfLeap = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-1",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2024-02-01",
			periodEndIso: "2024-02-28",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [{ ...service, dateIso: "2024-02-10" }],
		});

		assert.equal(fullFebNonLeap.minimumGuaranteeApplied, true);
		assert.ok(fullFebNonLeap.grossPayoutBeforeTaxKop > 0);
		assert.equal(
			fullFebWithMskOffset.grossPayoutBeforeTaxKop,
			fullFebNonLeap.grossPayoutBeforeTaxKop,
			"MSK +03:00 start boundary must keep February's 28-day month length",
		);
		assert.equal(
			halfFebNonLeap.grossPayoutBeforeTaxKop,
			Math.round(fullFebNonLeap.grossPayoutBeforeTaxKop * 0.5),
			"14 of 28 Feb days must equal exact 50% of full-month guarantee",
		);
		assert.equal(fullFebLeap.grossPayoutBeforeTaxKop, fullFebNonLeap.grossPayoutBeforeTaxKop);
		assert.ok(
			twentyEightOfLeap.grossPayoutBeforeTaxKop < fullFebLeap.grossPayoutBeforeTaxKop,
			"28 of 29 leap-year Feb days must be strictly prorated below full month",
		);
	});

	it("computes guarantee days ratio using clinicTimezone across year rollover and month boundaries (Asia/Vladivostok vs Europe/Moscow)", () => {
		const service = {
			id: "srv-tz-rollover",
			dateIso: "2027-01-01",
			patientName: "Тест Т.Т.",
			medicalCardNumber: "002",
			serviceNameRu: "Осмотр",
			category: "therapy" as const,
			grossRevenueKop: 0,
			labCostKop: 0,
			materialCostKop: 0,
			doctorId: "doc-tz-2",
		};
		const fullMonthRef = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-2",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2027-01-01",
			periodEndIso: "2027-01-31",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [service],
		});
		// 2026-12-31T14:00:00.000Z = 2027-01-01 00:00 in Asia/Vladivostok (+10) vs 2026-12-31 17:00 in Europe/Moscow (+03)
		// 2027-01-01T13:59:59.999Z = 2027-01-01 23:59 in Asia/Vladivostok (1 day) vs 2027-01-01 16:59 in Europe/Moscow (2 days)
		const vldRollover = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-2",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2026-12-31T14:00:00.000Z",
			periodEndIso: "2027-01-01T13:59:59.999Z",
			clinicTimezone: "Asia/Vladivostok",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [service],
		});
		const mskRollover = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-2",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2026-12-31T14:00:00.000Z",
			periodEndIso: "2027-01-01T13:59:59.999Z",
			clinicTimezone: "Europe/Moscow",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [service],
		});
		assert.equal(
			vldRollover.grossPayoutBeforeTaxKop,
			Math.round(fullMonthRef.grossPayoutBeforeTaxKop * (1 / 31)),
			"Vladivostok year rollover covers only 2027-01-01 (1/31)",
		);
		assert.equal(
			mskRollover.grossPayoutBeforeTaxKop,
			Math.round(fullMonthRef.grossPayoutBeforeTaxKop * (2 / 31)),
			"Moscow spans 2026-12-31 and 2027-01-01 (2/31)",
		);
		// Full Feb 2027 in Asia/Vladivostok: 2027-01-31T14:00Z .. 2027-02-28T13:59:59.999Z (28/28 = 1.0, not 29/31)
		const vldFullFeb2027 = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-2",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2027-01-31T14:00:00.000Z",
			periodEndIso: "2027-02-28T13:59:59.999Z",
			clinicTimezone: "Asia/Vladivostok",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [{ ...service, dateIso: "2027-02-10" }],
		});
		const mskCrossJanFeb2027 = calculateDoctorPeriodPayroll({
			doctorId: "doc-tz-2",
			doctorName: "Тест",
			specialtyId: "therapist",
			periodStartIso: "2027-01-31T14:00:00.000Z",
			periodEndIso: "2027-02-28T13:59:59.999Z",
			clinicTimezone: "Europe/Moscow",
			taxRegime: "employee",
			applyMinimumGuarantee: true,
			services: [{ ...service, dateIso: "2027-02-10" }],
		});
		assert.equal(
			vldFullFeb2027.grossPayoutBeforeTaxKop,
			fullMonthRef.grossPayoutBeforeTaxKop,
			"Full Feb 2027 in Asia/Vladivostok must yield 100% guarantee",
		);
		assert.equal(
			mskCrossJanFeb2027.grossPayoutBeforeTaxKop,
			Math.round(fullMonthRef.grossPayoutBeforeTaxKop * (29 / 31)),
			"Same UTC instants in Europe/Moscow span 29 days starting in 31-day Jan",
		);
	});
});
