import { Check, ChevronRight, Sparkles } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export interface BookingAnyDoctorCardProps {
	readonly isSelected: boolean;
	readonly onSelect: () => void;
	readonly className?: string;
}

export const BookingAnyDoctorCard: React.FC<BookingAnyDoctorCardProps> = ({
	isSelected,
	onSelect,
	className = "",
}) => {
	return (
		<DenteButton
			variant="secondary"
			size="md"
			multiline
			type="button"
			className={`dbw-doctor-card h-auto w-full justify-between ${isSelected ? "selected" : ""} ${className}`}
			onClick={onSelect}
			aria-pressed={isSelected}
		>
			<div className="flex items-center justify-between gap-3 w-full">
				<div className="dbw-doctor-main min-w-0">
					<div className="dbw-doctor-avatar any-specialist flex-shrink-0" aria-hidden="true">
						<Sparkles size={24} />
					</div>
					<div className="dbw-doctor-meta min-w-0 flex-1 text-left">
						<div className="dbw-doctor-name min-w-0 break-words text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
							<span>Любой свободный специалист</span>
							{isSelected && (
								<span className="dbw-doctor-selected-badge inline-flex items-center gap-0.5 text-xs text-[var(--primary-text)] font-semibold">
									<Check size={14} />
								</span>
							)}
						</div>
						<div className="dbw-doctor-specialties min-w-0 break-words text-sm font-medium text-slate-600 dark:text-slate-300">
							Самая быстрая запись на ближайшее удобное время
						</div>
						<div className="dbw-doctor-badges flex-wrap">
							<span className="dbw-badge-rating text-xs font-bold">
								Быстрее всего
							</span>
							<span className="text-xs font-semibold text-[var(--primary-text)]">
								Подберём ближайшего свободного врача
							</span>
						</div>
					</div>
				</div>
				<ChevronRight
					size={20}
					className="dbw-doctor-chevron text-slate-400 flex-shrink-0"
					aria-hidden="true"
				/>
			</div>
		</DenteButton>
	);
};
