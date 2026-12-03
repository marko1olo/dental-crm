import React from "react";
import { UserPlus } from "lucide-react";
import { DenteButton } from "../../ui";

interface MobileStaffFloatingBottomBarProps {
	onOpenAddStaff: () => void;
}

export const MobileStaffFloatingBottomBar: React.FC<MobileStaffFloatingBottomBarProps> = ({
	onOpenAddStaff,
}) => {
	return (
		<div className="fixed bottom-0 left-0 right-0 z-40 p-4 bg-[var(--paper-strong)]/90 backdrop-blur-md border-t border-[var(--line)] pb-[max(16px,env(safe-area-inset-bottom))] shadow-lg">
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				onClick={onOpenAddStaff}
				className="w-full min-h-[52px] rounded-xl text-base font-semibold shadow-md gap-2"
				data-testid="btn-mobile-add-staff-bottom"
				leftIcon={<UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>Добавить нового сотрудника</span>
			</DenteButton>
		</div>
	);
};
