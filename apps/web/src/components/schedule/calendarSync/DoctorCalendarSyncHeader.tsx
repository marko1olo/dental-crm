import { Calendar, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";

export interface DoctorCalendarSyncHeaderProps {
	onClose: () => void;
}

export function DoctorCalendarSyncHeader({
	onClose,
}: DoctorCalendarSyncHeaderProps) {
	return (
		<div className="p-4 sm:p-5 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-3">
			<div className="flex items-center gap-3 min-w-0">
				<div className="rounded-2xl bg-[var(--paper)] shrink-0">
					<div className="w-10 h-10 rounded-2xl bg-[var(--warn-bg)] text-[var(--warn-fg)] flex items-center justify-center border border-[var(--warn-border)]">
						<Calendar className="w-5 h-5 text-current shrink-0" aria-hidden="true" />
					</div>
				</div>
				<div className="min-w-0">
					<h2
						id="calendar-sync-modal-title"
						className="text-base sm:text-lg font-bold text-[var(--ink)] leading-tight"
					>
						Синхронизация расписания (iCal / CalDAV)
					</h2>
					<p className="text-xs text-[var(--muted)] mt-0.5">
						Яндекс Календарь · Apple Calendar (iPhone/Mac) · Google Календарь
					</p>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				onClick={onClose}
				className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--paper)] hover:text-[var(--ink)] shrink-0"
				aria-label="Закрыть окно"
				leftIcon={<X className="h-5 w-5 text-current shrink-0" />}
			/>
		</div>
	);
}
