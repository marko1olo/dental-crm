import { Sunrise, Sun, Sunset } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";
import { DenteEmptyState } from "../ui/DenteEmptyState";
import { BookingSlotButton } from "./BookingSlotButton";
import { BookingSlotsEmptyState, type NextOpenBookingDate } from "./BookingSlotsEmptyState";
import { BookingSlotsErrorFallback } from "./BookingSlotsErrorFallback";
import type { BookingSlotItem } from "./contracts/bookingContracts";
import type { SlotPeriod } from "./BookingSlotPeriodFilters";

export interface ClosedDayCopy {
	readonly title: string;
	readonly description: string;
}

export function buildClosedDayCopy(
	closedDayMessage: string,
	nextOpenDate?: NextOpenBookingDate | null,
): ClosedDayCopy {
	const cleanedNote = closedDayMessage
		.replace(/В\s+этот\s+день\s+клиника\s+не\s+работает\.?/gi, "")
		.replace(/Выберите\s+другую\s+дату\.?/gi, "")
		.trim();
	const descriptionParts: string[] = [];
	if (cleanedNote) {
		descriptionParts.push(cleanedNote);
	}
	if (nextOpenDate) {
		descriptionParts.push(`Ближайший рабочий день — ${nextOpenDate.label}.`);
	} else {
		descriptionParts.push(
			"Оставьте заявку в лист ожидания — администратор свяжется с вами, когда откроется расписание.",
		);
	}
	return {
		title: "В этот день клиника не работает",
		description: descriptionParts.join(" "),
	};
}

export interface BookingSlotGridProps {
	readonly slotsLoading: boolean;
	readonly filteredSlots: BookingSlotItem[];
	readonly activePeriodFilter: SlotPeriod;
	readonly morningSlots: BookingSlotItem[];
	readonly afternoonSlots: BookingSlotItem[];
	readonly eveningSlots: BookingSlotItem[];
	readonly selectedSlot: BookingSlotItem | null;
	readonly onSelectSlot: (slot: BookingSlotItem) => void;
	readonly onJoinWaitlist?: (() => void) | undefined;
	readonly nextOpenDate?: NextOpenBookingDate | null | undefined;
	readonly onSelectDate?: ((dateStr: string) => void) | undefined;
	readonly closedDayMessage?: string | null | undefined;
	readonly clinicPhone?: string | undefined;
	readonly countryCode?: string | null | undefined;
	readonly slotError?: string | null | undefined;
	readonly onRetry?: (() => void) | undefined;
}

export const BookingSlotGrid: React.FC<BookingSlotGridProps> = ({
	slotsLoading,
	filteredSlots,
	activePeriodFilter,
	morningSlots,
	afternoonSlots,
	eveningSlots,
	selectedSlot,
	onSelectSlot,
	onJoinWaitlist,
	nextOpenDate,
	onSelectDate,
	closedDayMessage,
	clinicPhone,
	countryCode,
	slotError,
	onRetry,
}) => {
	if (slotsLoading) {
		return (
			<div className="dbw-slots-section" aria-live="polite">
				<div className="dbw-slots-loading-container">
					<div className="dbw-loading-spinner" aria-hidden="true" />
					<div className="text-sm font-semibold text-[var(--ink-muted)]">
						Загрузка свободных интервалов…
					</div>
				</div>
			</div>
		);
	}

	if (slotError && filteredSlots.length === 0) {
		return (
			<BookingSlotsErrorFallback
				slotError={slotError}
				clinicPhone={clinicPhone}
				countryCode={countryCode}
				onRetry={onRetry}
			/>
		);
	}

	if (filteredSlots.length === 0) {
		if (closedDayMessage && closedDayMessage.trim()) {
			const closedCopy = buildClosedDayCopy(closedDayMessage, nextOpenDate);
			return (
				<div className="dbw-slots-section" aria-live="polite">
					<DenteEmptyState
						illustration="schedule"
						compact
						testId="booking-slots-empty-state"
						className="dbw-slots-empty-container border-dashed"
						title={closedCopy.title}
						description={closedCopy.description}
					>
						<div className="flex flex-wrap items-center justify-center gap-2 pt-1.5">
							{nextOpenDate && onSelectDate ? (
								<DenteButton
									variant="secondary"
									size="md"
									type="button"
									data-testid="jump-next-open-day-btn"
									onClick={() => onSelectDate(nextOpenDate.dateStr)}
								>
									{`Показать окна на ${nextOpenDate.label}`}
								</DenteButton>
							) : null}
							{onJoinWaitlist ? (
								<DenteButton
									variant="secondary"
									size="md"
									type="button"
									data-testid="join-waitlist-btn"
									onClick={onJoinWaitlist}
								>
									Оставить заявку в лист ожидания
								</DenteButton>
							) : null}
						</div>
					</DenteEmptyState>
				</div>
			);
		}
		return <BookingSlotsEmptyState onJoinWaitlist={onJoinWaitlist} />;
	}

	const renderSlot = (slot: BookingSlotItem) => (
		<BookingSlotButton
			key={slot.time}
			slot={slot}
			isSelected={selectedSlot?.time === slot.time}
			onSelectSlot={onSelectSlot}
		/>
	);

	return (
		<div className="dbw-slots-section" aria-live="polite">
			<div className="dbw-slots-groups">
				{activePeriodFilter === "all" ? (
					<>
						{morningSlots.length > 0 && (
							<div className="dbw-slot-group">
								<div className="dbw-slots-period-label">
									<Sunrise size={16} />
									<span>Утро (09:00–12:00)</span>
									<span className="dbw-period-count-badge">{morningSlots.length}</span>
								</div>
								<div className="dbw-slots-grid">{morningSlots.map(renderSlot)}</div>
							</div>
						)}
						{afternoonSlots.length > 0 && (
							<div className="dbw-slot-group">
								<div className="dbw-slots-period-label">
									<Sun size={16} />
									<span>День (12:00–16:00)</span>
									<span className="dbw-period-count-badge">{afternoonSlots.length}</span>
								</div>
								<div className="dbw-slots-grid">{afternoonSlots.map(renderSlot)}</div>
							</div>
						)}
						{eveningSlots.length > 0 && (
							<div className="dbw-slot-group">
								<div className="dbw-slots-period-label">
									<Sunset size={16} />
									<span>Вечер (16:00–21:00)</span>
									<span className="dbw-period-count-badge">{eveningSlots.length}</span>
								</div>
								<div className="dbw-slots-grid">{eveningSlots.map(renderSlot)}</div>
							</div>
						)}
					</>
				) : (
					<div className="dbw-slots-grid">{filteredSlots.map(renderSlot)}</div>
				)}
			</div>
		</div>
	);
};
