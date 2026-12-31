import { CheckCircle2, Clock, PhoneMissed } from "lucide-react";
import React from "react";
import {
	type MissedCallsSlaSummary,
	formatDurationTimer,
} from "../../../store/telephonyStore";
import type { TelephonyCallLogFilter } from "./telephonyDrawerTypes";
import { DenteButton } from "../../ui/DenteButton";

export interface TelephonySlaBannerProps {
	slaSummary: MissedCallsSlaSummary;
	activeFilter: TelephonyCallLogFilter;
	onFilterChange: (filter: TelephonyCallLogFilter) => void;
}

function formatCallsWord(count: number): string {
	const mod100 = Math.abs(count) % 100;
	const mod10 = mod100 % 10;
	if (mod100 >= 11 && mod100 <= 14) return "вызовов";
	if (mod10 === 1) return "вызов";
	if (mod10 >= 2 && mod10 <= 4) return "вызова";
	return "вызовов";
}

export function TelephonySlaBanner({
	slaSummary,
	activeFilter,
	onFilterChange,
}: TelephonySlaBannerProps): React.JSX.Element {
	const hasUnhandled = slaSummary.totalUnhandledCount > 0;
	const hasOverdue = slaSummary.overdueCount > 0;

	return (
		<div
			className={`p-3 rounded-xl border flex items-center justify-between gap-2.5 transition-colors ${
				hasUnhandled
					? hasOverdue
						? "bg-[var(--bad-bg)] border-[var(--bad-line)]"
						: "bg-[var(--warn-bg)] border-[var(--warn-border)]"
					: "bg-[var(--paper-soft)] border-[var(--line)]"
			}`}
			data-testid="telephony-sla-status-banner"
		>
			<div className="flex items-center gap-2.5 min-w-0">
				<div
					className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
						hasUnhandled
							? hasOverdue
								? "bg-[var(--paper)] border-[var(--bad-line)] text-[var(--bad-fg)]"
								: "bg-[var(--paper)] border-[var(--warn-border)] text-[var(--warn-fg)]"
							: "bg-[var(--paper-strong)] border-[var(--line)] text-[var(--primary-text)]"
					}`}
				>
					{hasUnhandled ? (
						<PhoneMissed size={15} className="shrink-0 text-current" />
					) : (
						<CheckCircle2 size={15} className="shrink-0 text-current" />
					)}
				</div>
				<div className="min-w-0">
					<div className="text-xs font-bold text-[var(--ink)] truncate">
						{hasUnhandled
							? `Ждут перезвона: ${slaSummary.totalUnhandledCount}`
							: "Пропущенных без ответа нет"}
					</div>
					<div className="text-[11px] text-[var(--ink-2)] truncate">
						{hasUnhandled
							? hasOverdue
								? `Просрочен срок 15 мин: ${slaSummary.overdueCount} ${formatCallsWord(slaSummary.overdueCount)}`
								: "Регламент клиники: перезвон за 15 минут"
							: "Все входящие обращения обработаны"}
					</div>
				</div>
			</div>

			{hasUnhandled && (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() =>
						onFilterChange(
							activeFilter === "missed_unhandled" ? "all" : "missed_unhandled",
						)
					}
					className="shrink-0 min-h-[34px] max-md:min-h-[44px] text-[11px] font-bold"
					data-testid="telephony-sla-countdown-chip"
					title="Отфильтровать необработанные звонки по SLA 15 минут"
				>
					<Clock size={12} className="text-[var(--primary-text)] shrink-0" />
					<span className="font-mono">
						{slaSummary.nearestRemainingSeconds !== null
							? `SLA ${formatDurationTimer(slaSummary.nearestRemainingSeconds)}`
							: "SLA < 00:00"}
					</span>
				</DenteButton>
			)}
		</div>
	);
}
