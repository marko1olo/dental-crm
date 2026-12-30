/**
 * Пошаговая воронка конверсии виджета онлайн-записи (6 этапов).
 */

import type { Kopecks } from "@dental/shared";
import React from "react";
import { ArrowLeft, RotateCcw } from "lucide-react";
import { DenteButton, DenteMoney } from "../ui";

export interface OnlineBookingFunnelViewProps {
	readonly onlineSummary: {
		readonly totalViews: number;
		readonly totalSlotSelected: number;
		readonly totalBookings: number;
		readonly totalAttended: number;
		readonly totalPaid: number;
		readonly totalRevenueKopecks: number;
		readonly avgCheckKopecks: number;
	};
	readonly subTabsSlot?: React.ReactNode | undefined;
	readonly selectedChannelName?: string | null | undefined;
	readonly onResetChannel?: (() => void) | undefined;
	readonly onBackToChannels?: (() => void) | undefined;
}

export function OnlineBookingFunnelView({
	onlineSummary,
	subTabsSlot,
	selectedChannelName,
	onResetChannel,
	onBackToChannels,
}: OnlineBookingFunnelViewProps) {
	return (
		<div className="p-3 sm:p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line-subtle)]">
				{subTabsSlot ?? (
					<h4 className="text-sm font-bold text-[var(--ink)] m-0">
						6 этапов конверсии онлайн-записи (от показа до кассового чека)
					</h4>
				)}
				<div className="flex flex-wrap items-center gap-2">
					{selectedChannelName && (
						<span className="text-xs font-medium text-[var(--primary-text)] bg-[var(--primary-soft)] px-2.5 py-1 rounded-lg">
							Канал: {selectedChannelName}
						</span>
					)}
					{selectedChannelName && onResetChannel && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onResetChannel}
							leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
						>
							Все каналы
						</DenteButton>
					)}
					{onBackToChannels && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onBackToChannels}
							leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
						>
							К каналам
						</DenteButton>
					)}
				</div>
			</div>

			{onlineSummary.totalViews === 0 && (
				<div className="p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--muted)] text-center">
					За выбранный период нет переходов в виджет самозаписи. Данные конверсии обновятся автоматически при первом обращении пациента.
				</div>
			)}

			<div className="grid grid-cols-1 md:grid-cols-6 gap-2">
				{[
					{
						step: "1. Просмотры",
						count: onlineSummary.totalViews,
						label: "Открытий виджета",
						dropoff:
							onlineSummary.totalViews > 0
								? `${((onlineSummary.totalSlotSelected / onlineSummary.totalViews) * 100).toFixed(0)}% перешли`
								: "0% перешли",
						color: "bg-[var(--paper-soft)] text-[var(--ink)]",
					},
					{
						step: "2. Выбор слота",
						count: onlineSummary.totalSlotSelected,
						label: "Выбрали время",
						dropoff:
							onlineSummary.totalSlotSelected > 0
								? `${((onlineSummary.totalBookings / onlineSummary.totalSlotSelected) * 100).toFixed(0)}% ввели контакты`
								: "0% ввели контакты",
						color: "bg-[var(--paper-soft)] text-[var(--ink)]",
					},
					{
						step: "3. Бронь создана",
						count: onlineSummary.totalBookings,
						label: "Подтверждено СМС",
						dropoff:
							onlineSummary.totalBookings > 0
								? `${((onlineSummary.totalAttended / onlineSummary.totalBookings) * 100).toFixed(0)}% явились`
								: "0% явились",
						color: "bg-[var(--paper-soft)] text-[var(--ink)]",
					},
					{
						step: "4. Явка в клинику",
						count: onlineSummary.totalAttended,
						label: "Сели в кресло",
						dropoff:
							onlineSummary.totalAttended > 0
								? `${((onlineSummary.totalPaid / onlineSummary.totalAttended) * 100).toFixed(0)}% оплатили`
								: "0% оплатили",
						color: "bg-[var(--paper-soft)] text-[var(--ink)]",
					},
					{
						step: "5. Оплата лечения",
						count: onlineSummary.totalPaid,
						label: "Оплачено в кассе",
						dropoff: "100% конверсия",
						color: "bg-[var(--paper-soft)] text-[var(--ink)]",
					},
					{
						step: "6. Выручка",
						countNode: (
							<DenteMoney
								kopecks={onlineSummary.totalRevenueKopecks || (0 as Kopecks)}
								size="md"
								align="left"
								className="text-lg font-extrabold"
							/>
						),
						label: "Итоговая выручка",
						dropoffNode: (
							<span className="inline-flex items-center gap-1">
								<span>Ср. чек</span>
								<DenteMoney kopecks={onlineSummary.avgCheckKopecks || (0 as Kopecks)} size="xs" align="left" />
							</span>
						),
						color: "bg-[var(--teal-surface)] text-[var(--teal-text)] font-bold border-[var(--teal)]/30",
					},
				].map((item) => (
					<div
						key={item.step}
						className={`p-2.5 rounded-lg border border-[var(--line)] space-y-1 ${item.color}`}
					>
						<span className="text-xs font-bold block">{item.step}</span>
						<div className="text-lg font-extrabold">
							{"countNode" in item ? item.countNode : item.count}
						</div>
						<span className="text-xs text-[var(--muted)] block truncate" title={item.label}>
							{item.label}
						</span>
						<span className="text-xs font-semibold text-[var(--teal-text)] block mt-0.5 truncate">
							{"dropoffNode" in item ? item.dropoffNode : item.dropoff}
						</span>
					</div>
				))}
			</div>
		</div>
	);
}
