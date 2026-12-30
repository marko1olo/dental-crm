import React from "react";
import { Check } from "lucide-react";
import type { TreatmentPlanStageStatus } from "../types";
import type { StageStatusConfigItem } from "../TreatmentPlanStageFooter";
import { DenteButton } from "../../ui/DenteButton";

export interface StageFooterStatusPickerProps {
	readonly currentStatus: TreatmentPlanStageStatus;
	readonly stageStatusConfig: Record<TreatmentPlanStageStatus, StageStatusConfigItem>;
	readonly onSelectStatus: (newStatus: TreatmentPlanStageStatus, e?: React.MouseEvent) => void;
	readonly onClose: () => void;
}

const STAGE_STATUS_KEYS: readonly TreatmentPlanStageStatus[] = [
	"draft",
	"agreed",
	"in_progress",
	"completed",
];

export const StageFooterStatusPicker: React.FC<StageFooterStatusPickerProps> = ({
	currentStatus,
	stageStatusConfig,
	onSelectStatus,
	onClose,
}) => {
	return (
		<>
			<div className="px-2.5 py-1 text-[11.5px] font-semibold text-[var(--ink-muted,#64748b)]">
				Статус этапа:
			</div>
			{STAGE_STATUS_KEYS.map((st) => {
				const cfg = stageStatusConfig[st];
				const ItemIcon = cfg.icon;
				const isCurrent = currentStatus === st;
				return (
					<DenteButton
						key={st}
						variant="ghost"
						size="sm"
						onClick={(e) => {
							onClose();
							onSelectStatus(st, e);
						}}
						className={`!w-full !justify-start !px-2.5 !h-7 text-xs ${
							isCurrent ? "font-bold !text-[var(--primary-text)] !bg-[var(--primary-soft)]" : "font-medium"
						}`}
						role="menuitem"
						leftIcon={<ItemIcon className="w-3 h-3" />}
					>
						<span className="flex-1 text-left">{cfg.label}</span>
						{isCurrent && (
							<Check size={12} className="ml-auto text-[var(--primary-text)] shrink-0" />
						)}
					</DenteButton>
				);
			})}
		</>
	);
};
