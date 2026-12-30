import { Clock, Plus } from "lucide-react";
import type { QuickBookingSlotInfo } from "../QuickBookingDrawer";
import { formatMinutesForHumans } from "../scheduleDayGrouping";

interface TimelineGapRowProps {
	dateKey: string;
	row: {
		startsAt?: string | undefined;
		endsAt?: string | undefined;
		minutes: number;
	};
	gapStartLabel: string | null;
	gapEndLabel: string | null;
	onEmptySlotClick?: ((slot: QuickBookingSlotInfo) => void) | undefined;
}

export function TimelineGapRow({
	dateKey,
	row,
	gapStartLabel,
	gapEndLabel,
	onEmptySlotClick,
}: TimelineGapRowProps) {
	const handleClick = () => {
		if (typeof onEmptySlotClick === "function") {
			const slotPayload: {
				dateKey: string;
				startsAt?: string;
				endsAt?: string;
				durationMinutes?: number;
			} = {
				dateKey,
			};
			if (row.startsAt) slotPayload.startsAt = row.startsAt;
			if (row.endsAt) slotPayload.endsAt = row.endsAt;
			if (row.minutes) slotPayload.durationMinutes = row.minutes;
			onEmptySlotClick(slotPayload);
		}
	};

	return (
		<div
			data-timeline-focusable="true"
			tabIndex={0}
			role="button"
			onClick={handleClick}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					handleClick();
				}
			}}
			className="schedule-day-gap group my-1.5 px-3.5 py-2 rounded-xl border border-dashed border-[var(--line)] hover:border-[var(--primary)]/60 bg-[var(--paper-soft)]/60 hover:bg-[var(--primary-soft)]/50 transition-all cursor-pointer flex items-center justify-between gap-3 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] focus:ring-2 focus:ring-[var(--primary)] focus:outline-none min-h-[44px]"
			data-testid="schedule-day-gap"
			aria-label={`Свободное окно: ${formatMinutesForHumans(row.minutes)}. Нажмите для быстрой записи`}
			style={{ contentVisibility: "auto", containIntrinsicSize: "1px 44px" }}
		>
			<div className="flex items-center gap-3 min-w-0 flex-1 pl-1">
				{gapStartLabel && gapEndLabel && (
					<span className="w-[104px] shrink-0 font-mono text-xs font-semibold text-[var(--muted)] tabular-nums whitespace-nowrap">
						{gapStartLabel} – {gapEndLabel}
					</span>
				)}
				<div className="min-w-0 flex-1 flex items-center gap-1.5">
					<Clock size={13} className="text-[var(--primary-text)] shrink-0 opacity-80" />
					<span className="whitespace-nowrap font-medium">
						Свободно {formatMinutesForHumans(row.minutes)}
					</span>
				</div>
			</div>
			<span className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] group-hover:border-[var(--primary)]/50 group-hover:text-[var(--primary-text)] text-xs font-semibold flex items-center justify-center gap-1 transition-colors shrink-0 whitespace-nowrap">
				<Plus size={13} className="shrink-0" />
				<span>Записать</span>
			</span>
		</div>
	);
}
