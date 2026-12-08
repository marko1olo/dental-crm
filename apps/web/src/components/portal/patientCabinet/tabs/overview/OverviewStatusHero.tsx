import React from "react";
import { Users } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientPersonalCabinetData } from "../../patientCabinetEngine";
import type { PatientCabinetTab } from "../../modal/types.js";

export interface OverviewStatusHeroProps {
	readonly data: PatientPersonalCabinetData;
	readonly onOpenTab?: ((tab: PatientCabinetTab) => void) | undefined;
}

/**
 * Compact family account strip (renders 0px if no family wallet/bonus pool).
 * Patient identity, card number, doctor, and personal bonuses live strictly
 * in the single top header bar (zero duplicate hero card).
 */
export const OverviewStatusHero: React.FC<OverviewStatusHeroProps> = ({ data, onOpenTab }) => {
	const hasFamily =
		(data.familyBonusPool !== undefined && data.familyBonusPool > 0) ||
		(data.familyBalanceRub !== undefined && data.familyBalanceRub > 0);

	if (!hasFamily) return null;

	return (
		<div className="pc-family-strip" data-testid="pc-patient-status-card">
			<div className="pc-family-strip-info" data-testid="pc-family-pool-pill">
				<Users size={16} className="pc-icon-primary shrink-0" />
				<span className="pc-family-strip-label">
					{`Семейный счёт${data.familyMembersCount ? ` (${data.familyMembersCount} чел.)` : ""}:`}
				</span>
				<strong className="pc-family-strip-val">
					{data.familyBalanceRub !== undefined ? `${data.familyBalanceRub.toLocaleString("ru-RU")} ₽` : ""}
					{data.familyBonusPool !== undefined ? ` • ${data.familyBonusPool.toLocaleString("ru-RU")} бонусов` : ""}
				</strong>
			</div>
			{onOpenTab && (
				<DenteButton
					variant="ghost"
					size="sm"
					className="shrink-0 max-md:min-h-[44px]"
					onClick={() => onOpenTab("family")}
				>
					Управлять
				</DenteButton>
			)}
		</div>
	);
};
