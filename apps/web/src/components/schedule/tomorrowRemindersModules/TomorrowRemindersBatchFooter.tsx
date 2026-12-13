import React from "react";
import { Moon, Zap } from "lucide-react";
import { DenteButton } from "../../ui";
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
		<div className="flex flex-col sm:flex-row items-center justify-between gap-3 w-full">
			<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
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
				<DenteButton
					variant="secondary"
					size="md"
					onClick={onClose}
					className="w-full sm:w-auto"
				>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					clinicalAutonomy
					loading={isDispatching}
					onClick={(summary.dispatchableCount ?? 0) === 0 ? () => {} : onBatchDispatch}
					leftIcon={<Zap />}
					className="w-full sm:w-auto"
				>
					{isDispatching
						? `Отправка (${dispatchProgress?.current || 0}/${dispatchProgress?.total || 0})...`
						: `Отправить напоминания${(summary.dispatchableCount ?? 0) > 0 ? ` (${summary.dispatchableCount})` : ""}`}
				</DenteButton>
			</div>
		</div>
	);
}
