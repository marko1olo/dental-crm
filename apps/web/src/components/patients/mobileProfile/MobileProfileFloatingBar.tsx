import React from "react";
import { Plus, Stethoscope } from "lucide-react";
import { DenteButton } from "../../ui";

export interface MobileProfileFloatingBarProps {
	readonly onStartVisit: () => void;
	readonly onBookAppointment: () => void;
	readonly bookVariant?: "primary" | "secondary" | undefined;
}

export const MobileProfileFloatingBar: React.FC<MobileProfileFloatingBarProps> = ({
	onStartVisit,
	onBookAppointment,
	bookVariant = "primary",
}) => {
	return (
		<div
			className="mobile-profile-floating-bar flex items-center gap-2"
			data-testid="mobile-profile-floating-bar"
		>
			<DenteButton
				type="button"
				variant={bookVariant}
				onClick={onBookAppointment}
				className="flex-1 min-h-[44px] h-11 px-3 rounded-xl font-bold text-sm gap-1.5 shadow-sm"
				data-testid="mobile-floating-book-btn"
				leftIcon={<Plus size={16} className="shrink-0" />}
			>
				<span>Записать</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="secondary"
				onClick={onStartVisit}
				className="flex-1 min-h-[44px] h-11 px-3 rounded-xl font-semibold text-sm gap-1.5"
				data-testid="mobile-floating-start-visit-btn"
				leftIcon={<Stethoscope size={16} className="text-[var(--primary-text)] shrink-0" />}
			>
				<span>Начать приём</span>
			</DenteButton>
		</div>
	);
};
