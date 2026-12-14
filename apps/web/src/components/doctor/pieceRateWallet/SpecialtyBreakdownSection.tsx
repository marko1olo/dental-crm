/**
 * SpecialtyBreakdownSection.tsx — Сетка разбивки начислений по направлениям.
 */

import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { DenteMoney } from "../../ui";
import type { DoctorEarningsCategoryBreakdown } from "./types.js";

export interface SpecialtyBreakdownSectionProps {
	readonly specialtyBreakdown: readonly DoctorEarningsCategoryBreakdown[];
	readonly isSoloDoctor?: boolean | undefined;
}

export const SpecialtyBreakdownSection: React.FC<
	SpecialtyBreakdownSectionProps
> = ({ specialtyBreakdown, isSoloDoctor = false }) => {
	if (specialtyBreakdown.length === 0) return null;

	return (
		<div className="dpr-specialty-section">
			<div className="dpr-specialty-title">
				{isSoloDoctor
					? "Разбивка по направлениям"
					: "Разбивка по специальностям и ставкам"}
			</div>
			<div className="dpr-specialty-grid">
				{specialtyBreakdown.map((spec) => (
					<div key={spec.category} className="dpr-specialty-chip">
						<div className="dpr-specialty-header">
							<span>{spec.categoryRu}</span>
							{!isSoloDoctor ? (
								<span className="dpr-specialty-badge">
									{spec.commissionPercent}%
								</span>
							) : null}
						</div>
						<div className="dpr-specialty-stats">
							<span className="inline-flex items-center gap-1">
								Выручка:{" "}
								<DenteMoney
									kopecks={rublesToKopecks(spec.grossRevenueRub)}
									size="xs"
									align="left"
								/>
							</span>
							{spec.labDeductionsRub > 0 ? (
								<span className="dpr-text-muted-deduction inline-flex items-center gap-1">
									ЗТЛ:{" "}
									<DenteMoney
										kopecks={-rublesToKopecks(spec.labDeductionsRub)}
										size="xs"
										align="left"
										emphasize="muted"
									/>
								</span>
							) : null}
							{!isSoloDoctor ? (
								<DenteMoney
									kopecks={rublesToKopecks(spec.doctorEarnedRub)}
									size="xs"
									align="left"
									showSign
									emphasize="positive"
								/>
							) : null}
						</div>
					</div>
				))}
			</div>
		</div>
	);
};
