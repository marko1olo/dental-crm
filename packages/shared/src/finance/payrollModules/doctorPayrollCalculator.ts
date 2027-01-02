/**
 * packages/shared/src/finance/payrollModules/doctorPayrollCalculator.ts
 * Main calculation engine for doctor piece-rate payroll, stornos, and taxes.
 * Mandate 8b: <= 120 lines.
 */

import type { DoctorPayrollCalculationInput, DoctorPayrollResult } from "./payrollTypes.js";
import { filterServicesForDoctor, resolveDoctorPreset } from "./doctorFilterAndResolver.js";
import { processDoctorServiceItems } from "./doctorServiceItemCalculator.js";
import { processExplicitRefundDeductions } from "./doctorRefundProcessor.js";
import { applyMinimumGuarantee, computeChairRental, computeKpiBonus } from "./doctorRentalAndBonusEngine.js";
import { calculateProgressiveNdflTax } from "./progressiveNdflCalculator.js";
import { percentageOfKopecks, toExactKopecks } from "../../money.js";
import { getClinicWallClockParts, resolveClinicTimeZone } from "../../time/clinicTime.js";

export function calculateDoctorPeriodPayroll(
	input: DoctorPayrollCalculationInput
): DoctorPayrollResult {
	const preset = resolveDoctorPreset(input.specialtyId);
	const basePercent = input.customBasePercentage ?? preset.defaultPercentage;
	const doctorServices = filterServicesForDoctor(input.services, input.doctorId);

	const serviceSummary = processDoctorServiceItems(doctorServices, preset, input, basePercent);
	const explicitRefundSummary = processExplicitRefundDeductions(
		input.refundDeductions,
		input.doctorId,
		basePercent,
		input.periodEndIso,
		serviceSummary.stornoItems.length,
		serviceSummary.stornoItems,
	);

	const isChairRental = input.payoutModel === "chair_rental";
	const chairRentalMode = input.chairRentalMode ?? "fixed";
	const rawNetBase = Math.max(0, serviceSummary.totalGross - serviceSummary.totalLab - serviceSummary.totalMaterial);

	const { chairRentalKop, totalNetBase } = computeChairRental(
		rawNetBase,
		isChairRental,
		chairRentalMode,
		input.chairRentalSplitDoctorPercent,
		input.chairRentalKop,
	);

	const totalRefundDeductionsKop = serviceSummary.totalItemRefundsKop + explicitRefundSummary.explicitRefundKop;
	const totalRefundClawbackKop = explicitRefundSummary.explicitRefundClawbackKop;
	const allStornoItems = [...serviceSummary.stornoItems, ...explicitRefundSummary.stornoItems];
	const totalRefundedCount = serviceSummary.refundedServicesCount + explicitRefundSummary.refundedCount;

	const { kpiPercent, kpiBadge, kpiBonusEarned } = computeKpiBonus(serviceSummary.totalGross, totalNetBase, isChairRental, chairRentalMode);
	const manualAdj = input.manualAdjustmentKop ?? 0;
	const earnedBaseCommission = isChairRental ? totalNetBase : serviceSummary.earnedBase;

	let guaranteeRatio = 1;
	if (typeof input.guaranteeDaysRatio === "number") {
		guaranteeRatio = input.guaranteeDaysRatio;
	} else if (input.periodStartIso && input.periodEndIso) {
		const startMs = Date.parse(input.periodStartIso);
		const endMs = Date.parse(input.periodEndIso);
		if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
			const hasTimePart = (iso: string): boolean => /T\d{2}:\d{2}/.test(iso);
			const hasExplicitOffset = (iso: string): boolean => /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso);
			const resolveCalendarParts = (
				iso: string,
				ms: number,
			): { year: number; month: number; day: number } => {
				const trimmed = iso.trim();
				if (input.clinicTimezone && hasTimePart(trimmed)) {
					const parts = getClinicWallClockParts(ms, resolveClinicTimeZone(input.clinicTimezone));
					return { year: parts.year, month: parts.month, day: parts.day };
				}
				const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
				if (ymdMatch && (!hasTimePart(trimmed) || hasExplicitOffset(trimmed))) {
					return {
						year: Number.parseInt(ymdMatch[1] ?? "", 10),
						month: Number.parseInt(ymdMatch[2] ?? "", 10),
						day: Number.parseInt(ymdMatch[3] ?? "", 10),
					};
				}
				const utcDate = new Date(ms);
				return {
					year: utcDate.getUTCFullYear(),
					month: utcDate.getUTCMonth() + 1,
					day: utcDate.getUTCDate(),
				};
			};
			const startParts = resolveCalendarParts(input.periodStartIso, startMs);
			const endParts = resolveCalendarParts(input.periodEndIso, endMs);
			const startDayUtc = Date.UTC(startParts.year, startParts.month - 1, startParts.day);
			const endDayUtc = Date.UTC(endParts.year, endParts.month - 1, endParts.day);
			const diffDays = Math.max(1, Math.round((endDayUtc - startDayUtc) / 86_400_000) + 1);
			const daysInMonth =
				new Date(Date.UTC(startParts.year, startParts.month, 0)).getUTCDate() || 30;
			if (diffDays < daysInMonth) {
				guaranteeRatio = diffDays / daysInMonth;
			}
		}
	}

	const unallocatedLabDeduction = Math.max(0, input.unallocatedLabKop ?? 0);
	const preGuaranteePayout = earnedBaseCommission + serviceSummary.earnedRetail + kpiBonusEarned + manualAdj - totalRefundClawbackKop - unallocatedLabDeduction;
	const { grossPayout, signedPayout, guaranteeApplied } = applyMinimumGuarantee(
		preGuaranteePayout,
		preset.minGuaranteeMonthlyKop,
		isChairRental,
		doctorServices.length,
		input.applyMinimumGuarantee === true,
		guaranteeRatio,
	);

	const isSoloOrSelfEmployed = isChairRental || input.taxRegime === "self_employed" ||
		(input.taxRegime === undefined && (input.isSoloDoctor === true || preset.specialtyId === "solo_practitioner" || preset.specialtyId === "solo-doctor"));

	const ndflCalculation = isSoloOrSelfEmployed
		? { ndfl13TaxKop: 0, ndfl15TaxKop: 0, ndflTaxKop: 0, isProgressiveApplied: false }
		: calculateProgressiveNdflTax(grossPayout, input.cumulativeYtdGrossKop ?? 0);

	const priorDebtCarryOverKop = Math.max(0, Math.trunc(input.priorDebtCarryOverKop ?? 0));
	const netAfterTaxKop = Math.max(0, grossPayout - ndflCalculation.ndflTaxKop);
	const advancePayoutKop = Math.max(0, Math.trunc(input.advancePayoutKop ?? 0));
	// Art. 137/138 Labor Code RF: deductions apply at EACH payout (up to 20% of net amount paid in that payout).
	// If no debt was withheld during the advance payout (advanceDebtDeductedKop === 0), the 20% cap applies to
	// the remaining final payout (netAfterTaxKop - advancePayoutKop), never to the full monthly net sum.
	const effectiveAdvanceDebtDeductedKop = Math.min(
		priorDebtCarryOverKop,
		Math.max(0, Math.trunc(input.advanceDebtDeductedKop ?? 0)),
	);
	const remainingNetForCapKop = Math.max(0, netAfterTaxKop - advancePayoutKop - effectiveAdvanceDebtDeductedKop);
	const remainingDebtKop = Math.max(0, priorDebtCarryOverKop - effectiveAdvanceDebtDeductedKop);
	const enforceLaborCode137Cap = !isSoloOrSelfEmployed && input.allowExceedLaborCode137Cap !== true;
	const maxDeductibleThisPeriodKop = enforceLaborCode137Cap
		? Number((BigInt(remainingNetForCapKop) * 20n) / 100n)
		: remainingNetForCapKop;
	const finalDebtDeductedKop = Math.min(maxDeductibleThisPeriodKop, remainingDebtKop);
	const priorDebtDeductedKop = effectiveAdvanceDebtDeductedKop + finalDebtDeductedKop;
	const laborCode137DeferredKop = Math.max(0, remainingDebtKop - finalDebtDeductedKop);
	const laborCode137CapApplied =
		enforceLaborCode137Cap && remainingDebtKop > maxDeductibleThisPeriodKop && remainingNetForCapKop > 0;
	const netToDoctor = Math.max(0, netAfterTaxKop - priorDebtDeductedKop);
	const preGuaranteeDeficitKop = signedPayout < 0 ? signedPayout : 0;
	const signedNetBalanceKop =
		preGuaranteeDeficitKop < 0
			? preGuaranteeDeficitKop - advancePayoutKop - priorDebtCarryOverKop
			: netAfterTaxKop - priorDebtCarryOverKop - advancePayoutKop;
	const mainPayoutKop = laborCode137CapApplied
		? Math.max(0, netToDoctor - advancePayoutKop)
		: Math.max(0, signedNetBalanceKop);
	const negativeCarryOverKop = laborCode137CapApplied
		? laborCode137DeferredKop + Math.max(0, advancePayoutKop + effectiveAdvanceDebtDeductedKop - netAfterTaxKop)
		: signedNetBalanceKop < 0
			? -signedNetBalanceKop
			: 0;
	const npd6TaxKop = isSoloOrSelfEmployed ? percentageOfKopecks(toExactKopecks(grossPayout), 600) : 0;

	return {
		doctorId: input.doctorId,
		doctorName: input.doctorName,
		specialtyTitleRu: isChairRental && (preset.specialtyId === "solo_practitioner" || preset.specialtyId === "solo-doctor")
			? "Врач-стоматолог (Аренда кресла / Соло)"
			: preset.titleRu,
		periodLabelRu: `${input.periodStartIso} — ${input.periodEndIso}`,
		identSalaryModel: input.identSalaryModel ?? "net_proportional_discount",
		cashAdvancePolicy: input.cashAdvancePolicy ?? "proportional",
		serviceSalaryPriceKop: serviceSummary.totalSalaryPriceKop,
		priorDebtCarryOverKop,
		priorDebtDeductedKop,
		laborCode137CapApplied,
		laborCode137DeferredKop,
		negativeCarryOverKop,
		signedNetBalanceKop,
		taxRegime: isSoloOrSelfEmployed ? "self_employed" : "employee",
		payoutModel: isChairRental ? "chair_rental" : "percentage",
		chairRentalMode: isChairRental ? chairRentalMode : undefined,
		chairRentalKop,
		advancePayoutKop,
		advanceDebtDeductedKop: effectiveAdvanceDebtDeductedKop,
		mainPayoutKop,
		npd6TaxKop,
		totalGrossRevenueKop: serviceSummary.totalGross,
		totalLabDeductionsKop: serviceSummary.totalLab + unallocatedLabDeduction,
		unallocatedLabDeductionsKop: unallocatedLabDeduction,
		totalMaterialDeductionsKop: serviceSummary.totalMaterial,
		totalNetBaseKop: totalNetBase,
		totalRefundDeductionsKop,
		totalRefundClawbackKop,
		refundedServicesCount: totalRefundedCount,
		stornoItems: allStornoItems,
		warrantyServicesCount: serviceSummary.warrantyServicesCount,
		baseCommissionPercent: isChairRental ? 100 : basePercent,
		earnedBaseCommissionKop: earnedBaseCommission,
		kpiBonusPercent: kpiPercent,
		kpiBonusEarnedKop: kpiBonusEarned,
		kpiTierBadgeRu: kpiBadge,
		earnedRetailCommissionKop: serviceSummary.earnedRetail,
		grossPayoutBeforeTaxKop: grossPayout,
		ndfl13TaxKop: ndflCalculation.ndfl13TaxKop,
		ndfl15TaxKop: ndflCalculation.ndfl15TaxKop,
		ndflTaxKop: ndflCalculation.ndflTaxKop,
		isProgressiveTaxApplied: ndflCalculation.isProgressiveApplied,
		overheadConsumablesCoveredKop: serviceSummary.totalOverheadCovered,
		netPayoutToDoctorKop: netToDoctor,
		minimumGuaranteeApplied: guaranteeApplied,
		manualAdjustmentKop: manualAdj,
		serviceCount: doctorServices.length,
	};
}
