import React from "react";
import { ChevronLeft, Plus } from "lucide-react";
import { DenteButton } from "../../ui";

interface MobileStaffTopBarProps {
	onBackToSettings: () => void;
	staffCount: number;
	onOpenAddStaff: () => void;
}

export const MobileStaffTopBar: React.FC<MobileStaffTopBarProps> = ({
	onBackToSettings,
	staffCount,
	onOpenAddStaff,
}) => {
	return (
		<div className="sticky top-0 z-30 bg-[var(--paper)]/95 backdrop-blur-md border-b border-[var(--line)] px-4 py-2.5 flex items-center justify-between">
			<DenteButton
				type="button"
				variant="ghost"
				onClick={onBackToSettings}
				className="min-w-[44px] min-h-[44px] -ml-2 px-2 gap-1 text-[15px] font-medium text-[var(--teal)] hover:opacity-80"
				aria-label="Назад в настройки"
				data-testid="btn-mobile-back-to-settings-from-staff"
				leftIcon={<ChevronLeft size={20} className="shrink-0" />}
			>
				<span>Настройки</span>
			</DenteButton>

			<div className="text-center min-w-0 px-2 flex flex-col items-center">
				<h2 className="text-[17px] font-semibold text-[var(--ink)] tracking-tight truncate leading-tight">
					Персонал
				</h2>
				<span className="text-[11px] font-medium text-[var(--muted)]">
					{staffCount} в штате
				</span>
			</div>

			<DenteButton
				type="button"
				variant="ghost"
				onClick={onOpenAddStaff}
				className="min-w-[44px] min-h-[44px] -mr-2 w-11 h-11 rounded-full p-0 text-[var(--teal)] hover:bg-[var(--teal-soft)]"
				aria-label="Добавить сотрудника"
				data-testid="btn-mobile-add-staff-top"
			>
				<Plus className="w-4 h-4 shrink-0" />
			</DenteButton>
		</div>
	);
};
