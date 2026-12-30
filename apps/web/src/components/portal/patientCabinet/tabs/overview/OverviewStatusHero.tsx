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
		<div className="pc-card pc-family-strip" data-testid="pc-patient-status-card">
			<div className="flex items-start justify-between gap-2.5 w-full">
				<div className="pc-family-strip-info" data-testid="pc-family-pool-pill">
					<div className="flex items-center gap-2 min-w-0">
						<Users size={16} className="pc-icon-primary text-[var(--pc-accent-text)] shrink-0" />
						<span className="pc-family-strip-label">
							{`Семейный счёт${data.familyMembersCount ? ` (${data.familyMembersCount} чел.)` : ""}:`}
						</span>
					</div>
					<strong className="pc-family-strip-val block">
						{data.familyBalanceRub !== undefined ? `${data.familyBalanceRub.toLocaleString("ru-RU")} ₽` : ""}
						{data.familyBonusPool !== undefined ? ` • ${data.familyBonusPool.toLocaleString("ru-RU")} бонусов` : ""}
					</strong>
					<span className="text-[11px] text-[var(--pc-text-muted)] block">
						Общий семейный депозит и бонусный пул
					</span>
				</div>
				{onOpenTab && (
					<DenteButton
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px]"
						onClick={() => onOpenTab("family")}
					>
						Управлять
					</DenteButton>
				)}
			</div>
		</div>
	);
};
