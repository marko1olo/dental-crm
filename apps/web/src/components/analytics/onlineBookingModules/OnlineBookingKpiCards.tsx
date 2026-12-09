import React from "react";
import { Banknote, CalendarCheck, TrendingUp, UserCheck } from "lucide-react";
import { formatKopecksRu } from "@dental/shared";
import { countLabel } from "../../../lib/russianPlural";
import type {
	OnlineBookingComparisonData,
	OnlineBookingSummary,
} from "./onlineBookingTypes";

interface OnlineBookingKpiCardsProps {
	readonly onlineSummary: OnlineBookingSummary;
	readonly comparison: OnlineBookingComparisonData;
}

export function OnlineBookingKpiCards({
	onlineSummary,
	comparison,
}: OnlineBookingKpiCardsProps) {
	return (
		<div className="grid grid-cols-2 md:grid-cols-4 gap-1.5 sm:gap-3">
			<div className="p-2 sm:p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0 sm:space-y-1">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Доля самозаписи</span>
					<CalendarCheck size={16} className="text-[var(--primary)] shrink-0" />
				</div>
				<div className="text-base sm:text-2xl leading-tight font-extrabold text-[var(--ink)] tabular-nums">
					{comparison.onlineSharePercent}%
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					{onlineSummary.totalBookings} из {countLabel(comparison.grandTotalBookings, "записи", "записей", "записей")}
				</p>
			</div>

			<div className="p-2 sm:p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0 sm:space-y-1">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Конверсия виджета</span>
					<TrendingUp size={16} className="text-[var(--primary)] shrink-0" />
				</div>
				<div className="text-base sm:text-2xl leading-tight font-extrabold text-[var(--primary)] tabular-nums">
					{Number.isFinite(onlineSummary.conversionRatePercent)
						? onlineSummary.conversionRatePercent.toFixed(1)
						: "0.0"}%
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					{onlineSummary.totalBookings} записей с {onlineSummary.totalViews} просмотров
				</p>
			</div>

			<div className="p-2 sm:p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0 sm:space-y-1">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Явка пациентов</span>
					<UserCheck size={16} className="text-[var(--primary)] shrink-0" />
				</div>
				<div className="text-base sm:text-2xl leading-tight font-extrabold text-[var(--ink)] tabular-nums">
					{Number.isFinite(onlineSummary.attendanceRatePercent)
						? onlineSummary.attendanceRatePercent.toFixed(1)
						: "0.0"}%
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Неявка: {Number.isFinite(onlineSummary.noShowRatePercent)
						? onlineSummary.noShowRatePercent.toFixed(1)
						: "0.0"}% ({onlineSummary.totalNoShow} чел.)
				</p>
			</div>

			<div className="p-2 sm:p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-0 sm:space-y-1">
				<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
					<span>Выручка от самозаписи</span>
					<Banknote size={16} className="text-[var(--primary)] shrink-0" />
				</div>
				<div className="text-base sm:text-2xl leading-tight font-extrabold text-[var(--ink)] tabular-nums">
					{formatKopecksRu(onlineSummary.totalRevenueKopecks)}
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Ср. чек: {formatKopecksRu(onlineSummary.avgCheckKopecks)} · ROMI:{" "}
					{onlineSummary.romiPercent !== null
						? onlineSummary.romiPercent > 0
							? `+${onlineSummary.romiPercent}%`
							: `${onlineSummary.romiPercent}%`
						: "—"}
				</p>
			</div>
		</div>
	);
}
