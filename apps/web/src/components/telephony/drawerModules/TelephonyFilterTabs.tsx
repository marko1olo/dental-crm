import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import type { TelephonyCallLogFilter } from "./telephonyDrawerTypes";

export interface TelephonyFilterTabsProps {
	totalCount: number;
	missedCount: number;
	recordedCount: number;
	activeFilter: TelephonyCallLogFilter;
	onFilterChange: (filter: TelephonyCallLogFilter) => void;
}

export function TelephonyFilterTabs({
	totalCount,
	missedCount,
	recordedCount,
	activeFilter,
	onFilterChange,
}: TelephonyFilterTabsProps): React.JSX.Element {
	return (
			<div
				className="grid grid-cols-1 gap-2 p-1 rounded-xl bg-[var(--paper-soft)] sm:grid-cols-3"
				role="tablist"
				aria-label="Фильтр журнала звонков"
			>
				<DenteButton
					variant={activeFilter === "all" ? "secondary" : "ghost"}
					size="sm"
					type="button"
					role="tab"
					aria-selected={activeFilter === "all"}
					onClick={() => onFilterChange("all")}
					className={`w-full min-w-0 justify-center px-2.5 min-h-[44px] md:min-h-[34px] text-xs font-semibold whitespace-nowrap ${
						activeFilter === "all"
							? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]"
							: "text-[var(--muted)] hover:text-[var(--ink)]"
					}`}
					data-testid="call-log-filter-all"
				>
					<span>Все</span>
					<span className="font-sans tabular-nums text-[11px] opacity-80">({totalCount})</span>
				</DenteButton>

				<DenteButton
					variant={activeFilter === "missed_unhandled" ? "secondary" : "ghost"}
					size="sm"
					type="button"
					role="tab"
					aria-selected={activeFilter === "missed_unhandled"}
					onClick={() => onFilterChange("missed_unhandled")}
					className={`w-full min-w-0 justify-center px-2.5 min-h-[44px] md:min-h-[34px] text-xs font-semibold whitespace-nowrap ${
						activeFilter === "missed_unhandled"
							? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]"
							: "text-[var(--muted)] hover:text-[var(--ink)]"
					}`}
					data-testid="call-log-filter-missed"
				>
					<span>Пропущенные</span>
					<span className="font-sans tabular-nums text-[11px] opacity-80">({missedCount})</span>
				</DenteButton>

				<DenteButton
					variant={activeFilter === "recorded" ? "secondary" : "ghost"}
					size="sm"
					type="button"
					role="tab"
					aria-selected={activeFilter === "recorded"}
					onClick={() => onFilterChange("recorded")}
					className={`w-full min-w-0 justify-center px-2.5 min-h-[44px] md:min-h-[34px] text-xs font-semibold whitespace-nowrap ${
						activeFilter === "recorded"
							? "bg-[var(--paper-strong)] text-[var(--ink)] shadow-xs border-[var(--line)]"
							: "text-[var(--muted)] hover:text-[var(--ink)]"
					}`}
					data-testid="call-log-filter-recorded"
				>
					<span>Записи</span>
					<span className="font-sans tabular-nums text-[11px] opacity-80">({recordedCount})</span>
				</DenteButton>
			</div>
	);
}
