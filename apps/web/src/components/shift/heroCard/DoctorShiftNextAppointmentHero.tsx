import React from "react";
import { Calendar, ClipboardCheck } from "lucide-react";
import type { Appointment } from "@dental/shared";
import { PatientAvatar } from "../../PatientAvatar";
import { DenteButton } from "../../ui";
import type { ShiftHeroPatient } from "./DoctorShiftInChairHero";

export type ShiftHeroAppointment = Pick<Appointment, "startsAt"> & { readonly reason?: string | null | undefined };

export interface DoctorShiftNextAppointmentHeroProps {
	readonly nextAppointment: ShiftHeroAppointment;
	readonly nextAppointmentPatient: ShiftHeroPatient | null | undefined;
	readonly formatClockTime: (value: unknown) => string;
	readonly onStartNextAppointment: (patientId: string) => void;
	readonly onOpenSchedule: () => void;
}

export const DoctorShiftNextAppointmentHero: React.FC<DoctorShiftNextAppointmentHeroProps> = ({
	nextAppointment,
	nextAppointmentPatient,
	formatClockTime,
	onStartNextAppointment,
	onOpenSchedule,
}) => (
	<>
		<div className="patient-hero">
			<PatientAvatar
				fullName={nextAppointmentPatient?.fullName ?? "?"}
				size={44}
			/>
			<div className="hero-info min-w-0">
				<h2 className="break-words leading-tight" style={{ color: "var(--ink)" }}>
					{nextAppointmentPatient?.fullName ?? "Пациент не найден"}
				</h2>
				<p className="hero-phone break-words leading-tight" style={{ color: "var(--muted)" }}>
					Ближайший прием сегодня в {formatClockTime(nextAppointment.startsAt)}
					{nextAppointment.reason ? ` · ${nextAppointment.reason}` : ""}
				</p>
			</div>
		</div>
		<div className="hero-actions" style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "10px" }}>
			<DenteButton
				variant="secondary"
				type="button"
				onClick={() => {
					if (nextAppointmentPatient) {
						onStartNextAppointment(nextAppointmentPatient.id);
					}
				}}
				leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>Начать приём</span>
			</DenteButton>
			<DenteButton
				variant="secondary"
				type="button"
				onClick={onOpenSchedule}
				leftIcon={<Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>Все записи дня</span>
			</DenteButton>
		</div>
	</>
);
