import { Check, ChevronRight, Star } from "lucide-react";
import type React from "react";
import { formatBookingDoctorSpecialtyRu } from "../../lib/doctorSpecialtyLabels";
import { DenteButton } from "../ui/DenteButton";
import {
	BookingAnyDoctorCard,
	type BookingAnyDoctorCardProps,
} from "./BookingAnyDoctorCard";
import type { BookingDoctorData } from "./contracts/bookingContracts";

export type { BookingDoctorData, BookingAnyDoctorCardProps };
export { BookingAnyDoctorCard };

export interface BookingDoctorCardProps {
	readonly doctor: BookingDoctorData;
	readonly isSelected: boolean;
	readonly onSelect: (doctor: BookingDoctorData) => void;
	readonly className?: string;
	readonly showDoctorExperience?: boolean | undefined;
	readonly showDoctorPhoto?: boolean | undefined;
}

export const BookingDoctorCard: React.FC<BookingDoctorCardProps> = ({
	doctor,
	isSelected,
	onSelect,
	className = "",
	showDoctorExperience = true,
	showDoctorPhoto = true,
}) => {
	const initial = doctor.fullName.replace("Д-р ", "").trim()[0] || "В";
	const nextSlot = doctor.nextAvailableSlot;
	const specialtyLabels = doctor.specialties
		.map((s) => formatBookingDoctorSpecialtyRu(s))
		.filter(Boolean);

	return (
		<DenteButton
			variant="secondary"
			size="md"
			multiline
			type="button"
			className={`dbw-doctor-card ${isSelected ? "selected" : ""} h-auto w-full justify-between ${className}`}
			onClick={() => onSelect(doctor)}
			aria-pressed={isSelected}
		>
			<div className="flex items-center justify-between gap-3 w-full">
				<div className="dbw-doctor-main min-w-0">
					<div className="dbw-doctor-avatar flex-shrink-0" aria-hidden="true">
						{showDoctorPhoto && doctor.avatarUrl ? (
							<img
								src={doctor.avatarUrl}
								alt={doctor.fullName}
								loading="lazy"
								decoding="async"
							/>
						) : (
							<span>{initial}</span>
						)}
						<span className="dbw-doctor-status-dot" />
					</div>
					<div className="dbw-doctor-meta min-w-0 flex-1 text-left">
						<div className="dbw-doctor-name min-w-0 break-words text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
							<span>{doctor.fullName}</span>
							{isSelected && (
								<span className="dbw-doctor-selected-badge inline-flex items-center gap-0.5 text-xs text-[var(--primary-text)] font-semibold">
									<Check size={14} />
								</span>
							)}
						</div>
						{specialtyLabels.length > 0 && (
							<div className="dbw-doctor-specialties min-w-0 break-words text-sm font-medium text-slate-600 dark:text-slate-300">
								{specialtyLabels.join(" • ")}
							</div>
						)}
						<div className="dbw-doctor-badges flex-wrap gap-1.5">
							{doctor.rating > 0 && (
								<span className="dbw-badge-rating text-xs font-bold">
									<Star size={13} fill="#b45309" aria-hidden="true" />{" "}
									{doctor.rating.toFixed(2)}
								</span>
							)}
							{showDoctorExperience && doctor.experienceYears > 0 && (
								<span className="dbw-badge-exp text-xs font-semibold">
									Стаж {doctor.experienceYears} лет
								</span>
							)}
							{nextSlot && (
								<span className="dbw-badge-slot text-[11px] font-semibold text-[var(--primary-text)] bg-[var(--primary-soft)] px-1.5 py-0.5 rounded border border-[var(--primary)]/20">
									{nextSlot}
								</span>
							)}
							{doctor.reviewsCount > 0 && (
								<span className="text-xs font-medium text-slate-500 dark:text-slate-400">
									({doctor.reviewsCount} отзывов)
								</span>
							)}
						</div>
						{doctor.bio && (
							<p className="dbw-doctor-bio min-w-0 break-words text-xs text-slate-600 dark:text-slate-300 mt-1.5">
								{doctor.bio}
							</p>
						)}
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
