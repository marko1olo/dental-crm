import React from "react";
import { Stethoscope, Zap } from "lucide-react";
import type { Appointment, Dashboard, Patient, ScheduleSuggestion } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { DenteBadge, DenteButton } from "../../ui";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { AppointmentStatusBadgeSelector } from "../AppointmentPaymentBadges";
import { AppointmentCardContextMenu } from "../appointmentContextMenu/index";
import type { ScheduleStaffMember } from "./appointmentCardTypes";
import { CardPatientMetadata } from "./CardPatientMetadata";
import { SCHEDULE_CARD_CONTROL_CLASS } from "./AppointmentCardChips";

export interface CardMicroDensityRowProps {
	appointment: Appointment;
	appointmentPatient?: { id?: string | undefined; fullName?: string | undefined; phone?: string | null | undefined; [key: string]: unknown } | null | undefined;
	appointmentPatientName: string;
	appointmentDoctor?: { id?: string | undefined; fullName?: string | undefined; role?: string | undefined; [key: string]: unknown } | null | undefined;
	patientBalance: number | null;
	isCito: boolean;
	displayStatus: Appointment["status"];
	isQuickStatusUpdating: boolean;
	isLockedStatus: boolean;
	formatTime: (iso: string) => string;
	onOpenVisit?: (() => void) | null | undefined;
	openAppointmentEditor: (appt: Appointment) => void;
	setIsMobileSheetOpen: (open: boolean) => void;
	handleQuickStatusChange: (status: Appointment["status"]) => Promise<void> | void;
	handleShiftAppointmentTime: (mins: number) => Promise<void> | void;
	appointmentLabels?: Record<string, string> | undefined;
	dashboard: Dashboard;
	appointmentSuggestions?: ScheduleSuggestion[] | undefined;
	openScheduleSuggestion?: ((section: string) => void) | undefined;
	repeatAppointment?: ((appt: Appointment) => void) | undefined;
	copyAppointmentToBuffer?: ((appt: Appointment) => void) | undefined;
	effectiveOnFreeSlotToWaitlist?: ((appt: Appointment) => void) | undefined;
}

export function CardMicroDensityRow(props: CardMicroDensityRowProps) {
	const {
		appointment, appointmentPatient, appointmentPatientName, appointmentDoctor,
		patientBalance, isCito, displayStatus, isQuickStatusUpdating, isLockedStatus,
		formatTime, onOpenVisit, openAppointmentEditor, setIsMobileSheetOpen,
		handleQuickStatusChange, handleShiftAppointmentTime, appointmentLabels,
		dashboard, appointmentSuggestions, openScheduleSuggestion, repeatAppointment,
		copyAppointmentToBuffer, effectiveOnFreeSlotToWaitlist,
	} = props;
	const navigateToVisit = () => {
		const pid = appointmentPatient?.id || appointment.patientId;
		if (pid) usePatientStore.getState().setSelectedPatientId(pid);
		navigateClinicHash({
			view: "visit",
			...(pid ? { patientId: pid } : {}),
			preserveParams: true,
		});
		if (onOpenVisit) onOpenVisit();
		else useAppStore.getState().setCurrentView("visit");
	};

	return (
		<div
			className="appointment-card-micro-row flex items-center justify-between gap-1.5 min-w-0 max-w-full w-full select-none"
			data-testid="appointment-card-micro-row"
			data-density="micro"
		>
			<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
				<span className="appointment-card-time font-medium text-xs text-[var(--ink)] shrink-0 tabular-nums tracking-tight">
					{appointment?.startsAt ? formatTime(appointment.startsAt) : ""}
				</span>
				<CardPatientMetadata
					patientName={appointmentPatientName}
					patientId={appointmentPatient?.id || appointment.patientId}
					doctorName={appointmentDoctor?.fullName}
					appointment={appointment}
					sizeVariant="micro"
					onOpenVisit={onOpenVisit}
					openAppointmentEditor={openAppointmentEditor}
					setIsMobileSheetOpen={setIsMobileSheetOpen}
				/>
				{appointment?.reason && (
					<>
						<span className="text-[var(--muted)] opacity-50 shrink-0 select-none">•</span>
						<span className="text-xs text-[var(--muted)] truncate flex-1 min-w-0 font-medium" title={appointment.reason} data-testid="appointment-card-reason">
							{appointment.reason}
						</span>
					</>
				)}
				{isCito && (
					<span title="Срочный приём (острая боль)" data-testid="appointment-cito-badge" className="inline-flex shrink-0">
						<DenteBadge tone="danger" icon={<Zap className="w-3 h-3 shrink-0" aria-hidden="true" />}>
							Срочно
						</DenteBadge>
					</span>
				)}
				{patientBalance !== null && patientBalance < 0 && (
					<span title={`Задолженность: ${Math.abs(patientBalance).toLocaleString("ru-RU")} ₽`} data-testid="appointment-debt-badge" className="inline-flex shrink-0">
						<DenteBadge tone="danger" className="tabular-nums">
							Долг: {Math.abs(patientBalance).toLocaleString("ru-RU")} ₽
						</DenteBadge>
					</span>
				)}
				{patientBalance !== null && patientBalance > 0 && (
					<span title={`Аванс: ${patientBalance.toLocaleString("ru-RU")} ₽`} className="inline-flex shrink-0">
						<DenteBadge tone="success">
							Аванс
						</DenteBadge>
					</span>
				)}
			</div>

			<div className="flex items-center gap-1 shrink-0">
				{displayStatus === "in_treatment" ? (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={(e) => { e.stopPropagation(); navigateToVisit(); showToast(`Открыта карта приёма: ${appointmentPatientName}`, "info"); }}
						className={`${SCHEDULE_CARD_CONTROL_CLASS} text-[var(--primary-text)] border-[var(--primary)]/40`}
						title="Открыть карту приёма пациента"
						data-testid="appointment-micro-open-visit-btn"
						leftIcon={<Stethoscope />}
					>
						<span className="hidden sm:inline">Приём</span>
					</DenteButton>
				) : (displayStatus === "arrived" || displayStatus === "planned" || displayStatus === "confirmed") ? (
					<DenteButton
						variant="secondary"
						size="sm"
						clinicalAutonomy
						loading={isQuickStatusUpdating}
						onClick={(e) => { e.stopPropagation(); if (isQuickStatusUpdating) return; void handleQuickStatusChange("in_treatment"); navigateToVisit(); showToast("Пациент в кресле: открыта медицинская карта", "success"); }}
						className={`${SCHEDULE_CARD_CONTROL_CLASS} text-[var(--primary-text)] border-[var(--primary)]/40`}
						title="Начать приём в кресле"
						data-testid="appointment-micro-start-visit-btn"
						leftIcon={<Stethoscope />}
					>
						<span className="hidden sm:inline">В кресло</span>
					</DenteButton>
				) : null}
				<AppointmentStatusBadgeSelector appointmentId={appointment.id} displayStatus={displayStatus} appointmentLabels={appointmentLabels} isQuickStatusUpdating={isQuickStatusUpdating} isLocked={isLockedStatus} compactMicro={true} onStatusChange={(st) => void handleQuickStatusChange(st)} />
				<AppointmentCardContextMenu appointment={appointment} dashboard={dashboard} appointmentSuggestions={appointmentSuggestions} appointmentPatient={appointmentPatient} appointmentPatientName={appointmentPatientName} appointmentDoctor={appointmentDoctor} isQuickStatusUpdating={isQuickStatusUpdating} openScheduleSuggestion={openScheduleSuggestion} handleShiftAppointmentTime={handleShiftAppointmentTime} handleQuickStatusChange={handleQuickStatusChange} repeatAppointment={repeatAppointment} copyAppointmentToBuffer={copyAppointmentToBuffer} openAppointmentEditor={openAppointmentEditor} onFreeSlotToWaitlist={effectiveOnFreeSlotToWaitlist} />
			</div>
		</div>
	);
}
