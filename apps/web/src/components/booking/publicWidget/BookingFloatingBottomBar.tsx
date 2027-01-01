import type React from "react";
import { ArrowRight } from "lucide-react";
import { scrollIntoLocalOrWindow } from "../../../utils/scrollIntoLocalOrWindow";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { DenteButton } from "../../ui/DenteButton";
import { formatRussianDate } from "../bookingUtils";
import type { BookingFloatingBottomBarProps, BookingSlotItem } from "./types";

const COMPACT_RU_MONTHS = [
	"янв",
	"фев",
	"мар",
	"апр",
	"май",
	"июн",
	"июл",
	"авг",
	"сен",
	"окт",
	"ноя",
	"дек",
] as const;

export function formatCompactBookingSlotDateTime(
	selectedDate: string,
	selectedSlot: Pick<BookingSlotItem, "time" | "startsAt">,
	clinicTimezone?: string | null,
): string {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;

	if (selectedSlot.startsAt) {
		const instant = new Date(selectedSlot.startsAt);
		if (!Number.isNaN(instant.getTime())) {
			const parts = getClinicWallClockParts(instant, resolvedTz);
			const monthLabel = COMPACT_RU_MONTHS[parts.month - 1] ?? "";
			const hh = String(parts.hour).padStart(2, "0");
			const mm = String(parts.minute).padStart(2, "0");
			return `${parts.day} ${monthLabel}, ${hh}:${mm}`;
		}
	}

	const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(selectedDate.trim());
	if (isoMatch) {
		const monthIdx = Number(isoMatch[2]) - 1;
		const dayNum = Number(isoMatch[3]);
		const monthLabel = COMPACT_RU_MONTHS[monthIdx] ?? "";
		return `${dayNum} ${monthLabel}, ${selectedSlot.time}`;
	}

	return `${selectedDate}, ${selectedSlot.time}`;
}

export const BookingFloatingBottomBar: React.FC<BookingFloatingBottomBarProps> = ({
	selectedCategory,
	selectedDate,
	selectedSlot,
	patientName,
	patientPhone,
	isSubmitting,
	onSubmit,
	clinicTimezone,
	slotConfirmed = true,
	onAdvanceToSlots,
}) => {
	const needsSlotPick = !selectedSlot;
	const needsSlotConfirm = Boolean(selectedSlot) && !slotConfirmed;
	const needsSlotStep = needsSlotPick || needsSlotConfirm;
	const needsContactStep = Boolean(selectedSlot) && slotConfirmed && (!patientName.trim() || !patientPhone.trim());
	const showConfirmedSlotSummary = Boolean(selectedSlot) && slotConfirmed;
	const fullSlotSummary = showConfirmedSlotSummary && selectedSlot
		? `${formatRussianDate(selectedDate)} в ${selectedSlot.time}`
		: `${selectedCategory.durationMinutes} мин`;
	const compactSlotSummary = showConfirmedSlotSummary && selectedSlot
		? formatCompactBookingSlotDateTime(selectedDate, selectedSlot, clinicTimezone)
		: `${selectedCategory.durationMinutes} мин`;

	const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
		if (needsSlotStep) {
			onAdvanceToSlots?.();
			if (typeof document !== "undefined") {
				const target = document.getElementById("dbw-step-slots") ?? document.getElementById("dbw-step-doctor");
				scrollIntoLocalOrWindow(target, { block: "nearest" });
			}
			return;
		}
		if (!patientName.trim()) {
			if (typeof document !== "undefined") {
				const nameInput = document.getElementById("patient-name-input");
				nameInput?.focus({ preventScroll: true });
				scrollIntoLocalOrWindow(nameInput, { block: "center" });
			}
			return;
		}
		if (!patientPhone.trim()) {
			if (typeof document !== "undefined") {
				const phoneInput = document.getElementById("patient-phone-input");
				phoneInput?.focus({ preventScroll: true });
				scrollIntoLocalOrWindow(phoneInput, { block: "center" });
			}
			return;
		}
		onSubmit(e);
	};

	return (
		<aside
			className="dbw-floating-bottom-bar"
			aria-label="Быстрое действие записи"
			data-testid="floating-bottom-bar"
		>
			<div className="dbw-floating-bar-inner">
				<div className="dbw-floating-bar-summary min-w-0 flex-1 pr-3">
					<div className="dbw-floating-summary-service text-sm font-bold leading-tight text-[var(--ink)]">
						{selectedCategory.title}
					</div>
					<div
						className="dbw-floating-summary-meta text-xs leading-tight text-[var(--ink-muted)] flex flex-wrap items-center gap-x-2 gap-y-0.5"
						title={fullSlotSummary}
						aria-label={selectedCategory.priceLabel ? `${selectedCategory.priceLabel}, ${fullSlotSummary}` : fullSlotSummary}
					>
						{selectedCategory.priceLabel ? (
							<span aria-hidden="true" className="font-semibold text-[var(--primary-text)] whitespace-nowrap shrink-0">
								{selectedCategory.priceLabel}
							</span>
						) : null}
						<span aria-hidden="true" className="sm:hidden whitespace-nowrap" data-testid="floating-summary-compact-date">
							{compactSlotSummary}
						</span>
						<span aria-hidden="true" className="hidden sm:inline whitespace-nowrap" data-testid="floating-summary-full-date">
							{fullSlotSummary}
						</span>
					</div>
				</div>

				<DenteButton
					variant="primary"
					size="lg"
					type="button"
					onClick={handleClick}
					loading={isSubmitting}
					className="dbw-floating-cta-btn shrink-0"
					data-testid="floating-primary-cta"
					rightIcon={!isSubmitting ? <ArrowRight size={16} /> : undefined}
					aria-label={
						needsSlotPick
							? "Выбрать время приёма"
							: needsSlotConfirm
								? "Перейти к выбору даты и времени"
								: needsContactStep
									? "Перейти к контактным данным"
									: "Записаться на приём"
					}
				>
					{isSubmitting ? (
						<span>Записываем</span>
					) : needsSlotPick ? (
						<span>Выбрать время</span>
					) : needsSlotConfirm ? (
						<span aria-hidden="true">
							<span className="sm:hidden">Далее</span>
							<span className="hidden sm:inline">К дате и времени</span>
						</span>
					) : needsContactStep ? (
						<span>К контактам</span>
					) : (
						<span>Записаться<span className="hidden sm:inline"> на приём</span></span>
					)}
				</DenteButton>
			</div>
		</aside>
	);
};
