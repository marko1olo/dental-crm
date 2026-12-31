/**
 * packages/shared/src/finance/payrollModules/assistantPayrollEngine.ts
 * Calculates assistant shift pay, radiograph bonuses, and surgery assistance.
 * Mandate 8b: <= 120 lines.
 */

import type { AssistantPayrollResult, AssistantShiftLogItem, AssistantShiftRateRule } from "./payrollPresetTypes.js";
import { ASSISTANT_SHIFT_RULE } from "./payrollRules.js";
import { calculateProgressiveNdflTax } from "./progressiveNdflCalculator.js";
import { toExactKopecks } from "../../money.js";

/**
 * Calculates assistant shift pay + piece rate bonuses using exact BigInt arithmetic
 * and the canonical 5-tier progressive NDFL calculator (13/15/18/20/22%).
 */
export function calculateAssistantPeriodPayroll(
	assistantId: string,
	assistantName: string,
	periodLabel: string,
	shifts: readonly AssistantShiftLogItem[],
	rules: AssistantShiftRateRule = ASSISTANT_SHIFT_RULE,
	cumulativeYtdGrossKop: number = 0,
): AssistantPayrollResult {
	let totalShifts = 0;
	let totalRadiographs = 0;
	let totalSurgeries = 0;
	let baseShiftPayoutBig = 0n;
	const baseRateBig = BigInt(Math.max(0, Math.trunc(rules.baseShiftRateKop)));

	for (const shift of shifts) {
		totalShifts += 1;
		totalRadiographs += shift.radiographsTakenCount ?? 0;
		totalSurgeries += shift.surgeriesAssistedCount ?? 0;

		if (shift.shiftType === "standard_6h") {
			baseShiftPayoutBig += baseRateBig;
		} else if (shift.shiftType === "full_12h") {
			baseShiftPayoutBig += baseRateBig * 2n;
		} else {
			const hoursMilli = BigInt(Math.max(0, Math.round(shift.hoursWorked * 1000)));
			baseShiftPayoutBig += (hoursMilli * baseRateBig + 3000n) / 6000n;
		}
	}

	const radiographPayoutBig = BigInt(totalRadiographs) * BigInt(Math.max(0, Math.trunc(rules.radiographBonusKop)));
	const surgeryPayoutBig = BigInt(totalSurgeries) * BigInt(Math.max(0, Math.trunc(rules.surgeryAssistanceBonusKop)));
	const grossTotalBig = baseShiftPayoutBig + radiographPayoutBig + surgeryPayoutBig;

	const baseShiftPayoutKop = toExactKopecks(baseShiftPayoutBig);
	const radiographPayoutKop = toExactKopecks(radiographPayoutBig);
	const surgeryPayoutKop = toExactKopecks(surgeryPayoutBig);
	const grossTotal = toExactKopecks(grossTotalBig);

	const ndflResult = calculateProgressiveNdflTax(grossTotal, cumulativeYtdGrossKop);
	const netToAssistant = Math.max(0, grossTotal - ndflResult.ndflTaxKop);

	return {
		assistantId,
		assistantName,
		periodLabelRu: periodLabel,
		totalShifts,
		totalRadiographs,
		totalSurgeries,
		baseShiftPayoutKop,
		radiographPayoutKop,
		surgeryPayoutKop,
		totalGrossPayoutKop: grossTotal,
		ndfl13TaxKop: ndflResult.ndfl13TaxKop,
		ndfl15TaxKop: ndflResult.ndfl15TaxKop,
		ndflTaxKop: ndflResult.ndflTaxKop,
		isProgressiveApplied: ndflResult.isProgressiveApplied,
		netPayoutToAssistantKop: netToAssistant,
	};
}
