import React from "react";
import { AlertTriangle, Users } from "lucide-react";
import type { DoctorShiftStats } from "../controlBarModules/shiftControlBarTypes";

export interface DoctorShiftCloseVisitsSectionProps {
	readonly shiftStats: DoctorShiftStats;
	readonly emrSigned: number;
	readonly emrPending: number;
}

export const DoctorShiftCloseVisitsSection: React.FC<DoctorShiftCloseVisitsSectionProps> = ({
	shiftStats,
	emrSigned,
	emrPending,
}) => {
	const hasUnsignedEmr = emrPending > 0;

	return (
		<div className="space-y-3">
			{/* Unsigned cards alert if any */}
			{hasUnsignedEmr && (
				<div className="p-3 sm:p-3.5 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-fg)] text-xs flex items-start gap-2.5">
					<AlertTriangle className="w-4 h-4 text-current shrink-0 mt-0.5" aria-hidden="true" />
					<div>
						<span className="font-bold">Внимание:</span> Не подписано электронных медкарт: {emrPending}. Рекомендуется заверить карты ПЭП до сдачи смены.
					</div>
				</div>
			)}

			{/* Metric: Patients reconciliation */}
			<div className="border border-[var(--line)] rounded-xl p-3 sm:p-3.5 bg-[var(--paper-soft)]">
				<div className="flex items-center justify-between mb-2.5">
					<span className="text-xs font-bold text-[var(--muted)] flex items-center gap-1.5">
						<Users className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" /> Прием пациентов
					</span>
					<span className="text-xs font-medium text-[var(--muted)]">
						По плану: {shiftStats.totalAppointments}
					</span>
				</div>
				<div className="grid grid-cols-3 gap-2">
					<div className="p-2 sm:p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-center">
						<div className="text-base sm:text-lg font-bold text-[var(--primary-text)]">
							{shiftStats.completedCount}
						</div>
						<div className="text-[11px] text-[var(--muted)]">Завершено</div>
					</div>
					<div className="p-2 sm:p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-center">
						<div className="text-base sm:text-lg font-bold text-[var(--info-fg)]">
							{shiftStats.inProgressCount}
						</div>
						<div className="text-[11px] text-[var(--muted)]">В кресле</div>
					</div>
					<div className="p-2 sm:p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-center">
						<div className="text-base sm:text-lg font-bold text-[var(--ok-fg)]">
							{emrSigned}
						</div>
						<div className="text-[11px] text-[var(--muted)]">Карт ПЭП</div>
					</div>
				</div>
			</div>
		</div>
	);
};
