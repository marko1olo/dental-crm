/**
 * DENTE CRM — Mobile Patient History Tab (Визиты и приёмы)
 * (Apple HIG & Anti-Desktop-Squeeze Mandate, Mandate 8b <= 120 lines)
 */

import type { Appointment } from "@dental/shared";
import { Calendar, ChevronRight, Clock, Plus } from "lucide-react";
import React from "react";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { DenteButton } from "../../ui";

export interface MobileHistoryAppointment extends Appointment {
	doctorFullName?: string | null | undefined;
}

export interface MobilePatientHistoryTabProps {
	patientAppointments: readonly MobileHistoryAppointment[];
	onBookAppointment: () => void;
	onOpenVisit?: ((visitId: string) => void) | undefined;
	onStartVisit: () => void;
}

export const MobilePatientHistoryTab: React.FC<MobilePatientHistoryTabProps> = ({
	patientAppointments,
	onBookAppointment,
	onOpenVisit,
	onStartVisit,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	return (
		<div className="flex flex-col gap-3" data-testid="mobile-panel-visits">
			<div className="flex items-center justify-between">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">История визитов ({patientAppointments.length})</h3>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onBookAppointment}
					className="min-h-[44px] h-11 sm:min-h-[32px] sm:h-8 px-3 rounded-xl sm:rounded-lg text-xs font-bold gap-1 shadow-xs"
					data-testid="mobile-btn-book-visit"
					leftIcon={<Plus size={13} />}
				>
					<span>Записать</span>
				</DenteButton>
			</div>

			{patientAppointments.length === 0 ? (
				<div className="p-8 text-center rounded-2xl bg-[var(--paper)] border border-[var(--line)] flex flex-col items-center gap-2">
					<Calendar size={32} className="text-[var(--muted)] opacity-50" />
					<p className="text-xs text-[var(--muted)] m-0">История визитов пуста. Запишите пациента на приём.</p>
					<DenteButton
						type="button"
						variant="primary"
						onClick={onBookAppointment}
						className="mt-2 min-h-[44px] h-11 px-4 rounded-xl font-bold text-xs gap-1.5 shadow-xs"
						leftIcon={<Plus size={14} />}
					>
						<span>Создать запись</span>
					</DenteButton>
				</div>
			) : (
				<div className="flex flex-col gap-2">
					{patientAppointments.map((appt) => {
						const date = new Date(appt.startsAt || 0);
						const isValidDate = !Number.isNaN(date.getTime());
						const dateStr = isValidDate
							? date.toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric", timeZone: clinicTimezone })
							: "—";
						const timeStr = isValidDate
							? date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: clinicTimezone })
							: "—";
						const statusRu = appt.status === "completed" ? "Завершён" : appt.status === "in_treatment" ? "На приёме" : appt.status === "cancelled" ? "Отменён" : "Запланирован";

						return (
							<div key={appt.id} className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2" data-testid={`mobile-visit-card-${appt.id}`}>
								<div className="flex items-center justify-between gap-2">
									<div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink)]">
										<Clock size={13} className="text-[var(--teal-text)]" />
										<span>{dateStr} в {timeStr}</span>
									</div>
									<span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${appt.status === "completed" ? "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30" : appt.status === "in_treatment" ? "bg-[var(--teal-soft)] text-[var(--teal-text)] border-[var(--teal-border)] animate-pulse" : "bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]"}`}>
										{statusRu}
									</span>
								</div>

								{appt.reason && <p className="text-xs text-[var(--ink)] m-0 font-medium line-clamp-2">{appt.reason}</p>}

								<div className="flex items-center justify-between pt-1 border-t border-[var(--line-subtle,#f1f5f9)] text-xs">
									{appt.doctorFullName?.trim() ? <span className="text-[var(--muted)] text-[11px]">Врач: {appt.doctorFullName.trim()}</span> : <span />}
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => { if (onOpenVisit) onOpenVisit(appt.id); else onStartVisit(); }}
										className="text-xs font-bold text-[var(--teal-text)] gap-0.5 px-2 hover:underline"
										rightIcon={<ChevronRight size={13} />}
									>
										<span>К приёму</span>
									</DenteButton>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};
MobilePatientHistoryTab.displayName = "MobilePatientHistoryTab";
