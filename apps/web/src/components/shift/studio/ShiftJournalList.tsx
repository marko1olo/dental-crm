/**
 * apps/web/src/components/shift/studio/ShiftJournalList.tsx
 *
 * Shift history log with OFD delivery indicators and Z-report reprint triggers.
 */

import React from "react";
import { Printer } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
import { type CashShiftRecord, formatKopecksToRub } from "../shiftCatalogData";
import { formatClockTime } from "../shiftDateHelpers";

export interface ShiftJournalListProps {
	readonly shifts: readonly CashShiftRecord[];
	readonly filter: "all" | "open" | "closed";
	readonly onFilterChange: (filter: "all" | "open" | "closed") => void;
	readonly clinicTimezone?: string | undefined;
	readonly onPrintZReport?: (shift: CashShiftRecord) => void;
}

export const ShiftJournalList: React.FC<ShiftJournalListProps> = ({
	shifts,
	filter,
	onFilterChange,
	clinicTimezone,
	onPrintZReport,
}) => {
	const visibleShifts = shifts.filter((s) => {
		if (filter === "open") return s.status === "open";
		if (filter === "closed") return s.status === "closed";
		return true;
	});

	return (
		<div
			className="space-y-3"
			data-testid="shift-journal-section"
			data-shift-journal-count={visibleShifts.length}
		>
			<div className="flex items-center justify-between gap-2">
				<DenteSegmented<"all" | "open" | "closed">
					size="sm"
					value={filter}
					onChange={onFilterChange}
					ariaLabel="Фильтр смен"
					options={[
						{ value: "all", label: "Все" },
						{ value: "open", label: "Открытые" },
						{ value: "closed", label: "Закрытые" },
					]}
				/>
				<span className="text-xs text-[var(--muted)]">
					Всего смен: <b>{visibleShifts.length}</b>
				</span>
			</div>

			<div className="space-y-2">
				{visibleShifts.map((shift) => (
					<div
						key={shift.id}
						className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
					>
						<div>
							<div className="flex items-center gap-2">
								<span className="font-bold text-[var(--ink)] text-sm">
									{`Смена №${shift.shiftNumber}`}
								</span>
								<span
									className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
										shift.status === "open"
											? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
											: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
									}`}
								>
									{shift.status === "open" ? "Открыта" : "Закрыта"}
								</span>
								<span
									className={`text-[10px] font-semibold ${
										shift.ofdStatus === "delivered"
											? "text-emerald-600"
											: shift.ofdStatus === "error"
												? "text-[var(--danger)]"
												: shift.ofdStatus === "not_fiscalized"
													? "text-[var(--muted)]"
													: "text-amber-600 dark:text-amber-400"
									}`}
								>
									{shift.ofdStatus === "delivered"
										? "ОФД: Доставлен ✓"
										: shift.ofdStatus === "error"
											? "ОФД: Ошибка"
											: shift.ofdStatus === "not_fiscalized"
												? "Не фискализировано"
												: "ОФД: Ожидает"}
								</span>
							</div>
							<div className="text-[11px] text-[var(--muted)] mt-0.5">
								{`${shift.cashierFullName} • Открыта: ${formatClockTime(shift.openedAt, "ru-RU", clinicTimezone) || "—"}`}
							</div>
						</div>

						<div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
							<div className="text-right">
								<div className="font-extrabold text-[var(--ink)]">
									{formatKopecksToRub(shift.totalRevenueKopecks)}
								</div>
								<div className="text-[10px] text-[var(--muted)]">
									{`Нал: ${formatKopecksToRub(shift.revenue.cashKopecks)} • Безнал: ${formatKopecksToRub(shift.revenue.cardKopecks)}`}
								</div>
							</div>

							{shift.status === "closed" && (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => (onPrintZReport ? onPrintZReport(shift) : window.print())}
									title="Распечатать Z-отчёт смены"
									leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
								>
									<span>Z-отчёт</span>
								</DenteButton>
							)}
						</div>
					</div>
				))}
			</div>
		</div>
	);
};

export default ShiftJournalList;
