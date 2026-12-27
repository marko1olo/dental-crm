import React from "react";
import { ClipboardCheck, CreditCard, UserCheck } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui";
import {
	formatClockTime,
	STATUS_LABELS,
	type ShiftVisitAppointment,
	type ShiftVisitDoctor,
	type ShiftVisitPatient,
} from "./visitsKpiTypes";

export interface DoctorShiftVisitItemProps {
	readonly app: ShiftVisitAppointment;
	readonly patient: ShiftVisitPatient | null | undefined;
	readonly doctor?: ShiftVisitDoctor | null | undefined;
	readonly isCurrent: boolean;
	readonly manyDoctors?: boolean | undefined;
	readonly onOpenAppointmentEmk?: ((patientId: string) => void) | undefined;
	readonly onOpenCashier?: ((patientId: string) => void) | undefined;
}

export const DoctorShiftVisitItem: React.FC<DoctorShiftVisitItemProps> = ({
	app,
	patient,
	doctor,
	isCurrent,
	manyDoctors,
	onOpenAppointmentEmk,
	onOpenCashier,
}) => {
	const timeStart = formatClockTime(app.startsAt);
	const timeEnd = formatClockTime(app.endsAt);
	const statusKey = String(app.status || app.appointmentStatus || app.state || "planned").toLowerCase();
	const isInChair = ["in_chair", "in_treatment", "in_progress"].includes(statusKey);
	const isDone = ["completed", "done"].includes(statusKey);

	return (
		<div
			className={`today-schedule-item min-h-[44px] py-2 px-3 min-w-0 ${isCurrent ? "current-active" : ""}`}
			style={{ width: "100%", borderRadius: "8px" }}
		>
			<div
				className="today-schedule-item-info min-w-0 flex-1 cursor-pointer"
				onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
				role="button"
				tabIndex={0}
				onKeyDown={(e) => {
					if ((e.key === "Enter" || e.key === " ") && patient) {
						e.preventDefault();
						onOpenAppointmentEmk?.(patient.id);
					}
				}}
			>
				<span dir="ltr" className="today-schedule-time inline-block font-mono tabular-nums shrink-0">{timeStart}–{timeEnd}</span>
				<strong className="today-schedule-name break-words leading-tight" style={{ color: "var(--ink)" }}>
					{patient?.fullName?.trim() || "ФИО не заполнено"}
				</strong>
				<span className="today-schedule-reason line-clamp-2 break-words leading-tight">
					{app.reason || "плановый осмотр"}
				</span>
				{manyDoctors && doctor ? (
					<span className="text-xs text-[var(--ink-muted)] truncate leading-tight mt-0.5">
						{doctor.fullName}
					</span>
				) : null}
			</div>

			<div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
				<DenteBadge
					tone={isDone ? "success" : isInChair ? "accent" : "neutral"}
					className="shrink-0 whitespace-nowrap"
				>
					{STATUS_LABELS[statusKey] ?? "Ожидает приёма"}
				</DenteBadge>

				{isDone ? (
					onOpenCashier ? (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => patient && onOpenCashier(patient.id)}
							title="Перейти к оплате на кассе"
							leftIcon={<CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>На кассу</span>
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
							title="Открыть завершённый приём в медкарте"
							leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Медкарта</span>
						</DenteButton>
					)
				) : isInChair ? (
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
						title="Открыть карту и продолжить приём"
						leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Медкарта</span>
					</DenteButton>
				) : (
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
						title="Принять пациента в кресло"
						data-testid="btn-call-to-chair"
						leftIcon={<UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Вызвать в кабинет</span>
					</DenteButton>
				)}
			</div>
		</div>
	);
};
