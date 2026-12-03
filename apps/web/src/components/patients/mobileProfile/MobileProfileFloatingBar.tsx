import React from "react";
import { Plus, Stethoscope } from "lucide-react";
import { DenteButton } from "../../ui";

export interface MobileProfileFloatingBarProps {
	readonly onStartVisit: () => void;
	readonly onBookAppointment: () => void;
}

export const MobileProfileFloatingBar: React.FC<MobileProfileFloatingBarProps> = ({
	onStartVisit,
	onBookAppointment,
}) => {
	return (
		<div
			className="mobile-profile-floating-bar fixed left-0 right-0 bottom-14 z-30 px-3.5 py-2.5 bg-[var(--paper)]/95 backdrop-blur-md border-t border-[var(--line)] flex items-center gap-2 shadow-lg max-w-[480px] mx-auto"
			data-testid="mobile-profile-floating-bar"
		>
			<DenteButton
				type="button"
				variant="primary"
				onClick={onBookAppointment}
				className="flex-1 min-h-[44px] h-11 rounded-xl font-bold text-sm gap-2 shadow-sm"
				data-testid="mobile-floating-book-btn"
				leftIcon={<Plus size={18} />}
			>
				<span>Записать на приём</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				onClick={onStartVisit}
				className="min-h-[44px] h-11 px-4 rounded-xl font-semibold text-sm gap-1.5"
				data-testid="mobile-floating-start-visit-btn"
				leftIcon={<Stethoscope size={18} className="text-[var(--primary)]" />}
			>
				<span>Начать приём</span>
			</DenteButton>
		</div>
	);
};
