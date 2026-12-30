import React, { useRef, useEffect } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { TreatmentPlanStage, TreatmentPlanStageStatus } from "./types";
import { STAGE_STATUS_CONFIG } from "./treatmentPlanStageConfig";
import { DenteButton } from "../ui/DenteButton";

export interface TreatmentPlanStageStatusMenuProps {
	readonly stage: TreatmentPlanStage;
	readonly currentStatus: TreatmentPlanStageStatus;
	readonly isStatusMenuOpen: boolean;
	readonly setIsStatusMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
	readonly onSelectStatus: (newStatus: TreatmentPlanStageStatus, e?: React.MouseEvent) => void;
}

export const TreatmentPlanStageStatusMenu: React.FC<TreatmentPlanStageStatusMenuProps> = ({
	stage,
	currentStatus,
	isStatusMenuOpen,
	setIsStatusMenuOpen,
	onSelectStatus,
}) => {
	const statusMenuRef = useRef<HTMLDivElement>(null);
	const statusConfig = STAGE_STATUS_CONFIG[currentStatus] || STAGE_STATUS_CONFIG.agreed;
	const StatusIcon = statusConfig.icon;

	useEffect(() => {
		if (!isStatusMenuOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsStatusMenuOpen(false);
		};
		const handleClickOutside = (e: MouseEvent) => {
			if (statusMenuRef.current && !statusMenuRef.current.contains(e.target as Node)) {
				setIsStatusMenuOpen(false);
			}
		};
		document.addEventListener("keydown", handleKeyDown);
		document.addEventListener("mousedown", handleClickOutside);
		return () => {
			document.removeEventListener("keydown", handleKeyDown);
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isStatusMenuOpen, setIsStatusMenuOpen]);

	return (
		<div className="relative inline-flex items-center" ref={statusMenuRef} onClick={(e) => e.stopPropagation()}>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => { e.stopPropagation(); setIsStatusMenuOpen((p) => !p); }}
				className={`!h-6 !px-2.5 !rounded-full text-[11.5px] font-bold border ${statusConfig.badge}`}
				title="Смена статуса этапа: Черновик, Согласован, В работе, Завершён"
				data-testid={`stage-${stage.stageNumber}-status-badge`}
				aria-expanded={isStatusMenuOpen}
				leftIcon={<StatusIcon className="w-3 h-3" />}
				rightIcon={<ChevronDown className={`w-3 h-3 transition-transform ${isStatusMenuOpen ? "rotate-180" : ""}`} />}
			>
				{statusConfig.label}
			</DenteButton>

			{isStatusMenuOpen && (
				<div className="absolute left-0 top-full mt-1 z-50 flex flex-col gap-0.5 p-1 bg-[var(--paper-strong,var(--paper,#ffffff))] border border-[var(--line,var(--border,#cbd5e1))] rounded-xl shadow-xl min-w-[140px] text-xs animate-in fade-in zoom-in-95 duration-100" role="menu">
					{(["draft", "agreed", "in_progress", "completed"] as const).map((st) => {
						const cfg = STAGE_STATUS_CONFIG[st];
						const ItemIcon = cfg.icon;
						const isCurrent = currentStatus === st;
						return (
							<DenteButton
								key={st}
								variant="ghost"
								size="sm"
								onClick={(e) => onSelectStatus(st, e)}
								className={`!w-full !justify-start !px-2 text-xs font-semibold ${
									isCurrent ? "!bg-[var(--primary-soft)] !text-[var(--primary-text)] font-bold" : ""
								}`}
								role="menuitem"
								leftIcon={<ItemIcon className="w-3 h-3" />}
							>
								<span className="flex-1 text-left">{cfg.label}</span>
								{isCurrent && <Check size={12} className="ml-auto text-[var(--primary-text)] shrink-0" />}
							</DenteButton>
						);
					})}
				</div>
			)}
		</div>
	);
};
