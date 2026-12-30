import React from "react";
import { Banknote, CalendarCheck, TrendingUp, UserCheck } from "lucide-react";
import { DenteMoney } from "../../ui";
import { countLabel } from "../../../lib/russianPlural";
import type {
	OnlineBookingComparisonData,
	OnlineBookingSummary,
} from "./onlineBookingTypes";

interface OnlineBookingKpiCardsProps {
	readonly onlineSummary: OnlineBookingSummary;
	readonly comparison: OnlineBookingComparisonData;
	readonly hasError?: boolean | undefined;
}

export function OnlineBookingKpiCards({
	onlineSummary,
	comparison,
	hasError = false,
}: OnlineBookingKpiCardsProps) {
	return (
		<div className="grid grid-cols-2 md:grid-cols-4 gap-1.5 sm:gap-2.5">
			<div className="p-2 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0.5">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Доля самозаписи</span>
					<CalendarCheck size={15} className="text-[var(--primary-text)] shrink-0" />
				</div>
				<div className="text-base sm:text-xl leading-tight font-extrabold text-[var(--ink)] tabular-nums">
					{hasError ? "—" : `${comparison.onlineSharePercent}%`}
				</div>
				<p className="text-[11px] text-[var(--ink-muted)] m-0">
					{hasError
						? "Данные не загружены"
						: `${onlineSummary.totalBookings} из ${countLabel(comparison.grandTotalBookings, "записи", "записей", "записей")}`}
				</p>
			</div>

			<div className="p-2 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0.5">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Конверсия виджета</span>
					<TrendingUp size={15} className="text-[var(--primary-text)] shrink-0" />
				</div>
				<div className="text-base sm:text-xl leading-tight font-extrabold text-[var(--primary-text)] tabular-nums">
					{hasError
						? "—"
						: `${Number.isFinite(onlineSummary.conversionRatePercent)
							? onlineSummary.conversionRatePercent.toFixed(1)
							: "0.0"}%`}
				</div>
				<p className="text-[11px] text-[var(--ink-muted)] m-0">
					{hasError
						? "Нет связи с сервером"
						: `${onlineSummary.totalBookings} записей с ${onlineSummary.totalViews} просмотров`}
				</p>
			</div>

			<div className="p-2 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0.5">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Явка пациентов</span>
					<UserCheck size={15} className="text-[var(--primary-text)] shrink-0" />
				</div>
				<div className="text-base sm:text-xl leading-tight font-extrabold text-[var(--ink)] tabular-nums">
					{hasError
						? "—"
						: `${Number.isFinite(onlineSummary.attendanceRatePercent)
							? onlineSummary.attendanceRatePercent.toFixed(1)
							: "0.0"}%`}
				</div>
				<p className="text-[11px] text-[var(--ink-muted)] m-0">
					{hasError
						? "Нет данных о явке"
						: `Неявка: ${Number.isFinite(onlineSummary.noShowRatePercent)
							? onlineSummary.noShowRatePercent.toFixed(1)
							: "0.0"}% (${onlineSummary.totalNoShow} чел.)`}
				</p>
			</div>

			<div className="p-2 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0.5">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Выручка от самозаписи</span>
					<Banknote size={15} className="text-[var(--primary-text)] shrink-0" />
				</div>
				<div className="text-base sm:text-xl leading-tight font-extrabold text-[var(--ink)] tabular-nums">
					{hasError ? (
						<span className="font-mono tabular-nums text-[var(--ink-muted)]">—</span>
					) : (
						<DenteMoney kopecks={onlineSummary.totalRevenueKopecks} size="md" align="left" className="text-base sm:text-xl font-extrabold" />
					)}
				</div>
				<p className="text-[11px] text-[var(--ink-muted)] m-0 flex items-center gap-1 flex-wrap">
					{hasError ? (
						<span>Ошибка загрузки выручки</span>
					) : (
						<>
							<span>Средний чек:</span>
							<DenteMoney kopecks={onlineSummary.avgCheckKopecks} size="xs" align="left" />
							<span>· Окупаемость:{" "}
							{onlineSummary.romiPercent !== null
								? onlineSummary.romiPercent > 0
									? `+${onlineSummary.romiPercent}%`
									: `${onlineSummary.romiPercent}%`
								: "—"}</span>
						</>
					)}
				</p>
			</div>
		</div>
	);
}
