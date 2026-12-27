import React from "react";
import { ClipboardCheck, CreditCard, UserCheck } from "lucide-react";
import { useClinicLocale } from "../../../i18n";
import { DenteBadge, DenteButton } from "../../ui";
import {
	formatClockTime,
	getLocalizedVisitStatusLabel,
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
	readonly clinicTimezone?: string | null | undefined;
	readonly onOpenAppointmentEmk?: ((patientId: string) => void) | undefined;
	readonly onOpenCashier?: ((patientId: string) => void) | undefined;
}

export const DoctorShiftVisitItem: React.FC<DoctorShiftVisitItemProps> = ({
	app,
	patient,
	doctor,
	isCurrent,
	manyDoctors,
	clinicTimezone,
	onOpenAppointmentEmk,
	onOpenCashier,
}) => {
	const { t, staffUiLocale, clinicTimeZone, direction } = useClinicLocale();
	const isRtl = direction === "rtl";
	const effectiveTimeZone = clinicTimezone ?? clinicTimeZone;
	const timeStart = formatClockTime(app.startsAt, staffUiLocale, effectiveTimeZone);
	const timeEnd = formatClockTime(app.endsAt, staffUiLocale, effectiveTimeZone);
	const statusKey = String(app.status || app.appointmentStatus || app.state || "planned").toLowerCase();
	const isInChair = ["in_chair", "in_treatment", "in_progress"].includes(statusKey);
	const isDone = ["completed", "done"].includes(statusKey);
	const hasPatient = Boolean(patient?.id);
	const localizedDoctorName = doctor?.fullName
		? (() => {
				const raw = doctor.fullName.trim();
				const stripped = raw.replace(/^(доктор|д-р|врач|dr\.?|د\.?)\s+/i, "").trim();
				return stripped && stripped !== raw ? { prefix: t("nav.shiftDoctorPrefix", { name: "" }).trim(), name: stripped, full: t("nav.shiftDoctorPrefix", { name: stripped }) } : { prefix: "", name: raw, full: raw };
			})()
		: null;

	return (
		<div
			className={`today-schedule-item min-h-[44px] py-2 px-3 min-w-0 flex-wrap overflow-visible ${isCurrent ? "current-active" : ""}`}
			style={{ width: "100%", borderRadius: "8px" }}
		>
			{hasPatient ? (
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
					<span className="today-schedule-time inline-block font-mono tabular-nums shrink-0 self-start text-start">
						<bdi dir="ltr">{timeStart}–{timeEnd}</bdi>
					</span>
					<strong className="today-schedule-name block max-w-full break-words leading-tight" style={{ color: "var(--ink)" }}>
						{patient?.fullName?.trim() || t("nav.shiftVisitNameMissing")}
					</strong>
					<span className="today-schedule-reason block max-w-full line-clamp-2 break-words leading-tight">
						{app.reason?.trim() || t("nav.shiftVisitReasonFallback")}
					</span>
					{manyDoctors && localizedDoctorName ? (
						<span className="block max-w-full text-xs text-[var(--ink-muted)] truncate leading-tight mt-0.5">
							{isRtl ? (
								<>
									{localizedDoctorName.prefix ? `${localizedDoctorName.prefix} ` : null}
									<bdi dir="ltr">{localizedDoctorName.name}</bdi>
								</>
							) : (
								localizedDoctorName.full
							)}
						</span>
					) : null}
				</div>
			) : (
				<div className="today-schedule-item-info min-w-0 flex-1">
					<span className="today-schedule-time inline-block font-mono tabular-nums shrink-0 self-start text-start">
						<bdi dir="ltr">{timeStart}–{timeEnd}</bdi>
					</span>
					<strong className="today-schedule-name block max-w-full break-words leading-tight" style={{ color: "var(--ink-muted)" }}>
						{t("nav.shiftVisitCardUnlinked")}
					</strong>
					<span className="today-schedule-reason block max-w-full line-clamp-2 break-words leading-tight">
						{app.reason?.trim() || t("nav.shiftVisitReasonFallback")}
					</span>
					{manyDoctors && localizedDoctorName ? (
						<span className="block max-w-full text-xs text-[var(--ink-muted)] truncate leading-tight mt-0.5">
							{isRtl ? (
								<>
									{localizedDoctorName.prefix ? `${localizedDoctorName.prefix} ` : null}
									<bdi dir="ltr">{localizedDoctorName.name}</bdi>
								</>
							) : (
								localizedDoctorName.full
							)}
						</span>
					) : null}
				</div>
			)}

			<div className="flex flex-wrap items-center gap-1.5 shrink-0 overflow-visible">
				<DenteBadge
					tone={isDone ? "success" : isInChair ? "accent" : "neutral"}
					className="shrink-0 whitespace-nowrap"
				>
					{getLocalizedVisitStatusLabel(statusKey, t)}
				</DenteBadge>

				{hasPatient ? (
					isDone ? (
						onOpenCashier ? (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => patient && onOpenCashier(patient.id)}
								title={t("nav.shiftVisitToCashierTitle")}
								leftIcon={<CreditCard className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>{t("nav.shiftVisitToCashierBtn")}</span>
							</DenteButton>
						) : (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
								title={t("nav.shiftVisitCardCompletedTitle")}
								leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>{t("nav.shiftVisitCardBtn")}</span>
							</DenteButton>
						)
					) : isInChair ? (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
							title={t("nav.shiftVisitCardActiveTitle")}
							leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>{t("nav.shiftVisitCardBtn")}</span>
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => patient && onOpenAppointmentEmk?.(patient.id)}
							title={t("nav.shiftVisitCallTitle")}
							data-testid="btn-call-to-chair"
							leftIcon={<UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>{t("nav.shiftVisitCallBtn")}</span>
						</DenteButton>
					)
				) : null}
			</div>
		</div>
	);
};
