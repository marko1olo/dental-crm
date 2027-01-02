/**
 * DENTE Dental CRM — Booking Doctors Section (Solo Doctor Banner / Doctor List)
 *
 * Mandate 8s & Mandate 8n (Solo Doctor Scale Sovereignty)
 */

import type React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { AlertCircle, RotateCw, Star, UserCheck, WifiOff } from "lucide-react";
import { formatBookingDoctorSpecialtyRu } from "../../lib/doctorSpecialtyLabels";
import { DenteButton } from "../ui/DenteButton";
import {
	BookingAnyDoctorCard,
	BookingDoctorCard,
	type BookingDoctorData,
} from "./BookingDoctorCard";

export interface BookingDoctorsSectionProps {
	isSoloDoctor: boolean;
	selectedDoctor: BookingDoctorData | null;
	activeDoctors: BookingDoctorData[];
	selectedDoctorId: string | null;
	onSelectDoctorId: (id: string | null) => void;
	clinicPhone?: string | undefined;
	countryCode?: string | null | undefined;
	showDoctorExperience?: boolean | undefined;
	showDoctorPhoto?: boolean | undefined;
	doctorsLoading?: boolean | undefined;
	doctorsError?: string | null | undefined;
	onRetryDoctors?: (() => void) | undefined;
}

function formatExperienceYearsRu(years: number): string {
	const abs = Math.abs(Math.trunc(years));
	const mod100 = abs % 100;
	const mod10 = abs % 10;
	const word =
		mod100 >= 11 && mod100 <= 14
			? "лет"
			: mod10 === 1
				? "год"
				: mod10 >= 2 && mod10 <= 4
					? "года"
					: "лет";
	return `Опыт ${abs} ${word}`;
}

export const BookingDoctorsSection: React.FC<BookingDoctorsSectionProps> = ({
	isSoloDoctor,
	selectedDoctor,
	activeDoctors,
	selectedDoctorId,
	onSelectDoctorId,
	clinicPhone,
	countryCode,
	showDoctorExperience = true,
	showDoctorPhoto = true,
	doctorsLoading = false,
	doctorsError = null,
	onRetryDoctors,
}) => {
	const cleanedPhone = clinicPhone?.trim() ?? "";
	const clinicTelHref = sanitizeTelHref(cleanedPhone, countryCode);
	const normalizedError = doctorsError?.trim() ?? "";
	if (activeDoctors.length === 0 && normalizedError) {
		const displayError = /^не удалось загрузить список врачей[.:!—\s]*/i.test(normalizedError)
			? "Расписание специалистов сейчас не открылось — выбранные услуга и время сохранились. Нажмите «Повторить» или позвоните администратору."
			: normalizedError;
		const isNetworkError =
			displayError.toLowerCase().includes("связаться") ||
			displayError.toLowerCase().includes("соединени") ||
			displayError.toLowerCase().includes("интернет") ||
			displayError.toLowerCase().includes("сетев");

		return (
			<div
				className="dbw-doctors-error-banner p-4 sm:p-5 rounded-xl border border-[var(--warn-border)] bg-[var(--warning-soft)] text-center my-3 flex flex-col items-center gap-2"
				role="alert"
				aria-live="polite"
				data-testid="booking-doctors-error"
			>
				<div className="w-10 h-10 rounded-full bg-[var(--paper)] border border-[var(--warn-border)] text-[var(--warning-ink)] flex items-center justify-center shrink-0">
					{isNetworkError ? (
						<WifiOff className="w-5 h-5 shrink-0" aria-hidden="true" />
					) : (
						<AlertCircle className="w-5 h-5 shrink-0" aria-hidden="true" />
					)}
				</div>
				<p className="text-sm font-semibold text-[var(--ink)] m-0">
					Не удалось загрузить список врачей
				</p>
				<p className="text-xs sm:text-sm text-[var(--ink)]/90 max-w-md mx-auto m-0 leading-relaxed">
					{displayError}
				</p>
				<div className="flex flex-wrap items-center justify-center gap-2 mt-1">
					{onRetryDoctors ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							clinicalAutonomy
							aria-busy={doctorsLoading ? "true" : undefined}
							onClick={onRetryDoctors}
							leftIcon={
								<RotateCw
									className={`w-4 h-4 shrink-0 ${doctorsLoading ? "animate-spin" : ""}`}
								/>
							}
							className="max-md:min-h-[44px] bg-[var(--paper)] border-[var(--line-strong)] hover:bg-[var(--paper-strong)] dark:bg-[var(--paper-strong)] dark:border-[var(--line-strong)]"
							data-testid="retry-doctors-btn"
						>
							Повторить
						</DenteButton>
					) : null}
					{clinicTelHref ? (
						<a
							href={clinicTelHref}
							className="inline-flex items-center justify-center min-h-[44px] md:min-h-[36px] px-3 text-sm font-semibold text-[var(--primary-text)] hover:underline rounded-lg"
							data-testid="booking-doctors-error-phone"
						>
							{cleanedPhone}
						</a>
					) : cleanedPhone ? (
						<span className="inline-flex items-center justify-center min-h-[44px] md:min-h-[36px] px-3 text-sm font-semibold text-[var(--ink)]" data-testid="booking-doctors-error-phone">
							{cleanedPhone}
						</span>
					) : null}
				</div>
			</div>
		);
	}
	if (activeDoctors.length === 0 && doctorsLoading) {
		return (
			<div
				className="dbw-empty-doctors-banner p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-center my-3"
				aria-live="polite"
				data-testid="booking-doctors-loading"
			>
				<p className="text-sm font-medium text-[var(--ink-muted)] m-0">
					Загружаем список врачей
				</p>
			</div>
		);
	}
	if (activeDoctors.length === 0) {
		return (
			<div
				className="dbw-empty-doctors-banner p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-center my-3"
				data-testid="day0-empty-doctors"
			>
				<p className="text-sm font-semibold text-[var(--ink)]">
					Расписание формируется
				</p>
				<p className="text-xs text-[var(--ink-muted)] mt-1 max-w-md mx-auto">
					{cleanedPhone
						? "Сейчас нет свободных специалистов для прямой онлайн-записи. Оставьте заявку в лист ожидания или позвоните в клинику:"
						: "Сейчас нет свободных специалистов для прямой онлайн-записи. Оставьте заявку в лист ожидания — администратор свяжется с вами."}
				</p>
				{clinicTelHref ? (
					<a
						href={clinicTelHref}
						className="inline-flex items-center justify-center min-h-[44px] px-3 mt-1.5 text-sm font-semibold text-[var(--primary-text)] hover:underline"
					>
						{cleanedPhone}
					</a>
				) : cleanedPhone ? (
					<span className="inline-flex items-center justify-center min-h-[44px] px-3 mt-1.5 text-sm font-semibold text-[var(--ink)]">
						{cleanedPhone}
					</span>
				) : null}
			</div>
		);
	}

	if (isSoloDoctor && selectedDoctor) {
		return (
			<div
				className="dbw-solo-doctor-banner mb-4"
				data-testid="solo-doctor-banner"
			>
				<div className="flex items-center gap-3 min-w-0 flex-1">
					<div className="dbw-solo-avatar w-10 h-10 rounded-full overflow-hidden bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold text-sm flex items-center justify-center shrink-0 border border-[var(--teal-border)]">
						{showDoctorPhoto && selectedDoctor.avatarUrl ? (
							<img
								src={selectedDoctor.avatarUrl}
								alt={selectedDoctor.fullName}
								className="w-full h-full object-cover"
								loading="lazy"
								decoding="async"
							/>
						) : (
							<UserCheck size={20} />
						)}
					</div>
					<div className="min-w-0 flex-1">
						<div className="flex items-center gap-2 flex-wrap">
							<span className="text-xs font-semibold text-[var(--ink-muted)]">
								Ваш доктор
							</span>
							<span className="font-bold text-sm text-[var(--ink)] truncate">
								{selectedDoctor.fullName}
							</span>
						</div>
						<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] flex-wrap mt-0.5">
							{(() => {
								const specialtyLabels = selectedDoctor.specialties
									.map((s) => formatBookingDoctorSpecialtyRu(s))
									.filter(Boolean);
								const metaParts = [
									specialtyLabels.join(", "),
									showDoctorExperience && selectedDoctor.experienceYears
										? formatExperienceYearsRu(selectedDoctor.experienceYears)
										: "",
								].filter(Boolean);
								return metaParts.length > 0 ? (
									<span className="truncate">{metaParts.join(" • ")}</span>
								) : null;
							})()}
							{selectedDoctor.rating > 0 && (
								<span className="dbw-badge-rating text-[11px] font-bold py-0.5 px-1.5 rounded inline-flex items-center gap-0.5 shrink-0">
									<Star size={11} fill="currentColor" aria-hidden="true" />
									{selectedDoctor.rating.toFixed(1)}
								</span>
							)}
						</div>
					</div>
				</div>
			</div>
		);
	}

	if (activeDoctors.length > 1) {
		return (
			<div className="mb-4">
				<div className="text-xs font-semibold normal-case text-[var(--ink-muted)] mb-2">
					Лечащий врач
				</div>
				<div className="dbw-doctors-list">
					<BookingAnyDoctorCard
						isSelected={selectedDoctorId === null}
						onSelect={() => onSelectDoctorId(null)}
					/>
					{activeDoctors.map((doc) => (
						<BookingDoctorCard
							key={doc.id}
							doctor={doc}
							isSelected={selectedDoctorId === doc.id}
							onSelect={(d) => onSelectDoctorId(d.id)}
							showDoctorExperience={showDoctorExperience}
							showDoctorPhoto={showDoctorPhoto}
						/>
					))}
				</div>
			</div>
		);
	}

	return null;
};
