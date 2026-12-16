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
		<div className="p-4 sm:p-5 border-b border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex items-center justify-between">
			<div className="flex items-center gap-3">
				<div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center border border-amber-500/20">
					<Calendar className="w-5 h-5" aria-hidden="true" />
				</div>
				<div>
					<h2
						id="calendar-sync-modal-title"
						className="text-base sm:text-lg font-bold text-[var(--ink,#0f172a)] leading-tight"
					>
						Синхронизация расписания (iCal / CalDAV)
					</h2>
					<p className="text-xs text-[var(--muted,#64748b)] mt-0.5">
						Яндекс Календарь • Apple Calendar (iPhone/Mac) • Google Календарь
					</p>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="md"
				onClick={onClose}
				className="rounded-xl text-[var(--muted,#64748b)] hover:border-[var(--line,#e2e8f0)] hover:bg-[var(--paper,#ffffff)] hover:text-[var(--ink,#0f172a)]"
				style={{ width: "44px", height: "44px", minWidth: "44px", minHeight: "44px" }}
				aria-label="Закрыть окно"
				leftIcon={<X className="h-5 w-5" />}
			/>
		</div>
	);
}
