import React from "react";
import type { CuratorPatientQueueItem } from "@dental/shared";
import { DenteMoney } from "../../ui";

export interface CuratorCardFinancialsProps {
	readonly item: CuratorPatientQueueItem;
	readonly isSoloDoctor?: boolean | undefined;
}

export const CuratorCardFinancials: React.FC<CuratorCardFinancialsProps> = ({
	item,
	isSoloDoctor = false,
}) => {
	return (
		<div className="curator-patient-financials">
			<div className="curator-fin-item col-span-2 sm:flex-1 min-w-0">
				<span className="curator-fin-label">План лечения</span>
				<span className="curator-fin-value text-[13px] break-words">
					{item.treatmentPlanTitle}
				</span>
			</div>
			<div className="curator-fin-item">
				<span className="curator-fin-label">Итого по смете</span>
				<DenteMoney kopecks={item.planTotalPriceKopecks} size="sm" align="left" />
			</div>
			<div className="curator-fin-item">
				<span className="curator-fin-label">Внесено</span>
				<DenteMoney
					kopecks={item.paidAmountKopecks}
					size="sm"
					align="left"
					className="!text-[var(--primary-text,var(--primary))] font-semibold"
				/>
			</div>
			<div className="curator-fin-item">
				<span className="curator-fin-label">Остаток</span>
				<DenteMoney
					kopecks={item.remainingAmountKopecks}
					size="sm"
					align="left"
					emphasize={item.remainingAmountKopecks > 0 ? "default" : "muted"}
				/>
			</div>
			{!isSoloDoctor ? (
				<div className="curator-fin-item">
					<span className="curator-fin-label">Куратор</span>
					<span className="curator-fin-value text-[13px]">
						{item.curatorFullName}
					</span>
				</div>
			) : null}
		</div>
	);
};
