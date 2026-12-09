import React from "react";
import { Moon, Zap } from "lucide-react";
import type { TomorrowRemindersSummary } from "../tomorrowRemindersEngine";

interface TomorrowRemindersBatchFooterProps {
	summary: TomorrowRemindersSummary;
	isDispatching: boolean;
	dispatchProgress: { current: number; total: number } | null;
	allowQuietHoursOverride: boolean;
	setAllowQuietHoursOverride: (allow: boolean) => void;
	onBatchDispatch: () => void;
	onClose: () => void;
}

export function TomorrowRemindersBatchFooter({
	summary,
	isDispatching,
	dispatchProgress,
	allowQuietHoursOverride,
	setAllowQuietHoursOverride,
	onBatchDispatch,
	onClose,
}: TomorrowRemindersBatchFooterProps) {
	return (
		<div className="p-4 sm:p-5 border-t border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
			<div className="flex items-center gap-2 text-xs text-[var(--muted,#64748b)]">
				{summary.isQuietHoursActive && (
					<div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-300 font-medium">
						<Moon className="w-4 h-4 shrink-0" />
						<span>
							Сейчас тихие часы (21:00–08:00). Массовая отправка ограничена.
						</span>
					</div>
				)}
			</div>

			<div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
				<button
					type="button"
					onClick={onClose}
					className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] transition-all cursor-pointer w-full sm:w-auto whitespace-nowrap inline-flex items-center justify-center"
				>
					Отмена
				</button>
				<button
					type="button"
					onClick={(summary.dispatchableCount ?? 0) === 0 ? () => {} : onBatchDispatch}
					aria-busy={isDispatching}
					className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-5 rounded-lg max-md:rounded-xl border-0 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white text-sm font-medium shadow-sm active:scale-95 transition-all cursor-pointer inline-flex items-center justify-center gap-2 w-full sm:w-auto whitespace-nowrap"
				>
					<Zap className="w-4 h-4 shrink-0" />
					<span className="whitespace-nowrap">
						{isDispatching
							? `Отправка (${dispatchProgress?.current || 0}/${dispatchProgress?.total || 0})...`
							: `Отправить напоминания${(summary.dispatchableCount ?? 0) > 0 ? ` (${summary.dispatchableCount})` : ""}`}
					</span>
				</button>
			</div>
		</div>
	);
}
