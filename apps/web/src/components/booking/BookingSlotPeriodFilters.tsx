import { Clock, Sun, Sunrise, Sunset } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui/DenteButton";

export type SlotPeriod = "all" | "morning" | "afternoon" | "evening";

export interface BookingSlotPeriodFiltersProps {
	readonly activePeriodFilter: SlotPeriod;
	readonly onPeriodFilterChange: (period: SlotPeriod) => void;
	readonly totalSlotsCount: number;
	readonly morningCount: number;
	readonly afternoonCount: number;
	readonly eveningCount: number;
}

export const BookingSlotPeriodFilters: React.FC<BookingSlotPeriodFiltersProps> = ({
	activePeriodFilter,
	onPeriodFilterChange,
	totalSlotsCount,
	morningCount,
	afternoonCount,
	eveningCount,
}) => {
	return (
		<div
			className="dbw-period-filter-chips"
			role="tablist"
			aria-label="Фильтр времени суток"
		>
			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				role="tab"
				aria-selected={activePeriodFilter === "all"}
				leftIcon={<Clock className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className={`dbw-chip-btn dente-filter-chip ${activePeriodFilter === "all" ? "active border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
				onClick={() => onPeriodFilterChange("all")}
			>
				Все ({totalSlotsCount})
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				role="tab"
				aria-selected={activePeriodFilter === "morning"}
				leftIcon={<Sunrise className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className={`dbw-chip-btn dente-filter-chip ${activePeriodFilter === "morning" ? "active border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
				onClick={() => onPeriodFilterChange("morning")}
				disabled={morningCount === 0}
			>
				Утро ({morningCount})
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				role="tab"
				aria-selected={activePeriodFilter === "afternoon"}
				leftIcon={<Sun className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className={`dbw-chip-btn dente-filter-chip ${activePeriodFilter === "afternoon" ? "active border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
				onClick={() => onPeriodFilterChange("afternoon")}
				disabled={afternoonCount === 0}
			>
				День ({afternoonCount})
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				role="tab"
				aria-selected={activePeriodFilter === "evening"}
				leftIcon={<Sunset className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className={`dbw-chip-btn dente-filter-chip ${activePeriodFilter === "evening" ? "active border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold" : ""}`}
				onClick={() => onPeriodFilterChange("evening")}
				disabled={eveningCount === 0}
			>
				Вечер ({eveningCount})
			</DenteButton>
		</div>
	);
};
