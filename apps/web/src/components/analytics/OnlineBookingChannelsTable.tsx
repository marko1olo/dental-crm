import React, { useMemo } from "react";
import { Globe } from "lucide-react";
import {
	DenteCard,
	DenteEmptyState,
	DenteMoney,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import type {
	OnlineBookingSummary,
	SelfBookingChannelMetric,
} from "./onlineBookingModules/onlineBookingTypes";
import { OnlineBookingChannelIcon } from "./onlineBookingModules/OnlineBookingChannelIcon";

function calcChannelRomi(revenueKopecks: number, spentKopecks: number): number | null {
	if (spentKopecks <= 0) return null;
	const profitRatio = (revenueKopecks - spentKopecks) / spentKopecks;
	return Math.round(profitRatio * 100);
}

export interface OnlineBookingChannelsTableProps {
	readonly channels: readonly SelfBookingChannelMetric[];
	readonly selectedChannelKey: string;
	readonly onSelectChannelKey: (key: string) => void;
	readonly savedHours: number;
	readonly onlineSummary: OnlineBookingSummary;
}

export function OnlineBookingChannelsTable({
	channels,
	selectedChannelKey,
	onSelectChannelKey,
	savedHours,
	onlineSummary,
}: OnlineBookingChannelsTableProps) {
	const selectOptions = useMemo(
		() => [
			{ value: "all", label: `Все каналы (${channels.length})` },
			...channels.map((ch) => ({ value: ch.key, label: ch.nameRu })),
		],
		[channels],
	);

	const visibleChannels = useMemo(
		() =>
			selectedChannelKey === "all"
				? channels
				: channels.filter((ch) => ch.key === selectedChannelKey),
		[channels, selectedChannelKey],
	);

	const columns = useMemo<readonly DenteVirtualColumn<SelfBookingChannelMetric>[]>(
		() => [
			{
				key: "channel",
				header: "Канал самозаписи",
				render: (ch) => (
					<div className="flex items-center gap-2 font-semibold text-[var(--ink)] min-w-0">
						<OnlineBookingChannelIcon type={ch.iconType} />
						<span className="whitespace-normal leading-snug" title={ch.nameRu}>
							{ch.nameRu}
						</span>
					</div>
				),
			},
			{
				key: "category",
				header: "Категория",
				render: (ch) => (
					<span className="text-[var(--ink-muted)] truncate max-w-[140px] block" title={ch.categoryRu}>
						{ch.categoryRu}
					</span>
				),
			},
			{
				key: "views",
				header: "Просмотры",
				align: "right",
				render: (ch) => (
					<span className="tabular-nums">{ch.viewsCount.toLocaleString("ru-RU")}</span>
				),
			},
			{
				key: "bookings",
				header: "Записи",
				align: "right",
				render: (ch) => (
					<span className="font-semibold text-[var(--primary)] tabular-nums">
						{ch.bookingsCount}
					</span>
				),
			},
			{
				key: "conversion",
				header: "Конверсия",
				align: "right",
				render: (ch) => {
					const conv = ch.viewsCount > 0 ? (ch.bookingsCount / ch.viewsCount) * 100 : 0;
					return (
						<span className="font-semibold text-[var(--primary)] tabular-nums">
							{conv.toFixed(1)}%
						</span>
					);
				},
			},
			{
				key: "attendance",
				header: "Явка",
				align: "right",
				render: (ch) => {
					const attend = ch.bookingsCount > 0 ? (ch.attendedCount / ch.bookingsCount) * 100 : 0;
					return (
						<span className="tabular-nums whitespace-nowrap">
							{ch.attendedCount}{" "}
							<span className="text-xs text-[var(--ink-muted)]">({attend.toFixed(0)}%)</span>
						</span>
					);
				},
			},
			{
				key: "noShow",
				header: "Неявки",
				align: "right",
				render: (ch) => (
					<span className={`font-medium tabular-nums ${ch.noShowCount > 0 ? "text-[var(--bad-fg)]" : "text-[var(--ink-muted)]"}`}>
						{ch.noShowCount}
					</span>
				),
			},
			{
				key: "revenue",
				header: "Выручка",
				align: "right",
				render: (ch) => <DenteMoney kopecks={ch.revenueKopecks} size="sm" />,
			},
			{
				key: "romi",
				header: "ROMI",
				align: "right",
				render: (ch) => {
					const romi = calcChannelRomi(ch.revenueKopecks, ch.spentKopecks);
					return (
						<span className="font-semibold text-[var(--primary)] tabular-nums">
							{romi === null ? "—" : romi > 0 ? `+${romi}%` : `${romi}%`}
						</span>
					);
				},
			},
		],
		[],
	);

	return (
		<DenteCard
			title="Каналы самозаписи"
			subtitle={savedHours > 0 ? `Сэкономлено времени: ${savedHours} ч.` : undefined}
			headerActions={
				channels.length > 0 ? (
					<div className="hidden sm:block w-52 max-w-full">
						<DenteSelect
							ariaLabel="Фильтр по каналу записи"
							value={selectedChannelKey}
							onChange={onSelectChannelKey}
							options={selectOptions}
						/>
					</div>
				) : undefined
			}
		>
			<div className="space-y-3">
				{channels.length > 0 && (
					<div className="sm:hidden w-full">
						<DenteSelect
							ariaLabel="Фильтр по каналу записи"
							value={selectedChannelKey}
							onChange={onSelectChannelKey}
							options={selectOptions}
						/>
					</div>
				)}
				<DenteVirtualTable
					rows={visibleChannels}
					columns={columns}
					getRowKey={(ch) => ch.key}
					rowHeightPx={48}
					containerHeightPx={420}
					ariaLabel="Каналы автоматической самозаписи"
					emptyState={
						<DenteEmptyState
							icon={<Globe className="w-10 h-10" strokeWidth={1.5} />}
							title="Нет подключённых каналов онлайн-самозаписи"
							description="Подключите виджет самозаписи на сайт клиники, настройте кнопки в Яндекс Картах, 2ГИС или ботах."
						/>
					}
					renderMobileCard={(ch) => {
						const conv = ch.viewsCount > 0 ? (ch.bookingsCount / ch.viewsCount) * 100 : 0;
						const romi = calcChannelRomi(ch.revenueKopecks, ch.spentKopecks);
						return (
							<div className="space-y-2 min-w-0">
								<div className="flex items-center justify-between gap-2">
									<div className="flex items-center gap-2 min-w-0 flex-1">
										<OnlineBookingChannelIcon type={ch.iconType} />
										<div className="min-w-0">
											<div className="text-sm font-semibold text-[var(--ink)] whitespace-normal leading-snug">{ch.nameRu}</div>
											<div className="text-xs text-[var(--ink-muted)] whitespace-normal">{ch.categoryRu}</div>
										</div>
									</div>
									<DenteMoney
										kopecks={ch.revenueKopecks}
										size="sm"
										emphasize={ch.revenueKopecks > 0 ? "positive" : "default"}
									/>
								</div>
								<div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--line-subtle)] text-xs">
									<div>
										<span className="text-[11px] text-[var(--ink-muted)] block">Записи</span>
										<span className="font-semibold tabular-nums">
											{ch.bookingsCount} ({conv.toFixed(1)}%)
										</span>
									</div>
									<div>
										<span className="text-[11px] text-[var(--ink-muted)] block">Явка / Неявки</span>
										<span className="tabular-nums">
											{ch.attendedCount} / <span className={ch.noShowCount > 0 ? "text-[var(--bad-fg)] font-semibold" : "text-[var(--ink-muted)]"}>{ch.noShowCount}</span>
										</span>
									</div>
									<div className="text-right">
										<span className="text-[11px] text-[var(--ink-muted)] block">ROMI</span>
										<span className="font-semibold text-[var(--primary)] tabular-nums">
											{romi === null ? "—" : romi > 0 ? `+${romi}%` : `${romi}%`}
										</span>
									</div>
								</div>
							</div>
						);
					}}
				/>

				{visibleChannels.length > 0 ? (
					<div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
						<span className="font-semibold text-[var(--ink)]">Итого по онлайн-записи:</span>
						<div className="flex flex-wrap items-center gap-4 tabular-nums">
							<span className="text-[var(--ink-muted)]">
								Просмотры: <strong className="text-[var(--ink)]">{onlineSummary.totalViews.toLocaleString("ru-RU")}</strong>
							</span>
							<span className="text-[var(--ink-muted)]">
								Записи: <strong className="text-[var(--primary)]">{onlineSummary.totalBookings}</strong> ({onlineSummary.conversionRatePercent.toFixed(1)}%)
							</span>
							<span className="text-[var(--ink-muted)]">
								Явка: <strong className="text-[var(--ink)]">{onlineSummary.totalAttended} ({onlineSummary.attendanceRatePercent.toFixed(0)}%)</strong>
							</span>
							<span className="inline-flex items-center gap-1 text-[var(--ink-muted)]">
								Выручка: <DenteMoney kopecks={onlineSummary.totalRevenueKopecks} size="xs" emphasize="positive" />
							</span>
							<span className="text-[var(--ink-muted)]">
								ROMI:{" "}
								<strong className="text-[var(--primary)]">
									{onlineSummary.romiPercent !== null
										? onlineSummary.romiPercent > 0
											? `+${onlineSummary.romiPercent}%`
											: `${onlineSummary.romiPercent}%`
										: "—"}
								</strong>
							</span>
						</div>
					</div>
				) : null}
			</div>
		</DenteCard>
	);
}
export default OnlineBookingChannelsTable;
