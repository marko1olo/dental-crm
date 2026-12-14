/**
 * ShiftHudPayoutBanner.tsx — Баннер начисления к выплате за смену.
 */

import React from "react";
import type { ChairsideShiftEarningsSummary } from "@dental/shared";
import { DenteMoney } from "../../ui";

export interface ShiftHudPayoutBannerProps {
	readonly summary: ChairsideShiftEarningsSummary;
}

export const ShiftHudPayoutBanner: React.FC<ShiftHudPayoutBannerProps> = ({
	summary,
}) => {
	return (
		<div
			className="doctor-shift-hud-payout-banner"
			data-testid="hud-payout-banner"
		>
			<div className="flex flex-col">
				<span className="text-xs font-medium text-[var(--ok-fg)]">
					Начислено к выплате за смену
				</span>
				<DenteMoney
					kopecks={summary.totalEarnedPayoutKop}
					size="hero"
					align="left"
					emphasize="positive"
				/>
			</div>
			<div className="text-right flex flex-col items-end">
				<span className="text-xs font-semibold text-[var(--ok-fg)]">
					Ставка врача: {summary.doctorCommissionPercent}%
				</span>
				<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
					{summary.patientsCompletedCount} из {summary.patientsTotalCount} пац.
				</span>
			</div>
		</div>
	);
};
