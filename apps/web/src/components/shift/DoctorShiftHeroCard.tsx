import React from "react";
import { Calendar, ClipboardCheck, Zap } from "lucide-react";
import { useTranslation } from "../../i18n";
import { PatientAvatar } from "../PatientAvatar";
import { DenteButton } from "../ui";
import { formatPhoneDisplay } from "../../utils/formatters";
import { DoctorShiftInChairHero, type ShiftHeroPatient } from "./heroCard/DoctorShiftInChairHero";
import { DoctorShiftNextAppointmentHero, type ShiftHeroAppointment } from "./heroCard/DoctorShiftNextAppointmentHero";
import { DoctorShiftEmptyChairHero } from "./heroCard/DoctorShiftEmptyChairHero";

export interface DoctorShiftHeroCardProps {
	readonly isShiftOpen?: boolean | undefined;
	readonly isActuallyInChair?: boolean | undefined;
	readonly onToggleShift?: (() => void) | undefined;
	readonly currentPatient: ShiftHeroPatient | null | undefined;
	readonly currentPatientHasCallablePhone: boolean;
	readonly currentPatientCallablePhone: string;
	readonly currentAppointmentReason: string;
	readonly nextAppointment: ShiftHeroAppointment | null | undefined;
	readonly nextAppointmentPatient: ShiftHeroPatient | null | undefined;
	readonly todayAppointmentsCount: number;
	readonly formatClockTime: (value: unknown) => string;
	readonly onOpenVisit: (patientId: string) => void;
	readonly onOpenImaging: (patientId: string) => void;
	readonly onCallPatientError?: ((msg: string) => void) | undefined;
	readonly onStartNextAppointment: (patientId: string) => void;
	readonly onOpenSchedule: () => void;
}

export const DoctorShiftHeroCard: React.FC<DoctorShiftHeroCardProps> = ({
	isShiftOpen = true,
	isActuallyInChair,
	onToggleShift,
	currentPatient,
	currentPatientHasCallablePhone,
	currentPatientCallablePhone,
	currentAppointmentReason,
	nextAppointment,
	nextAppointmentPatient,
	todayAppointmentsCount,
	formatClockTime,
	onOpenVisit,
	onOpenImaging,
	onCallPatientError,
	onStartNextAppointment,
	onOpenSchedule,
}) => {
	const { t } = useTranslation("nav");
	const showInChair = isShiftOpen && Boolean(currentPatient) && (isActuallyInChair ?? true);
	const closedPreviewPatient = nextAppointmentPatient ?? currentPatient ?? null;
	const closedPreviewReason = nextAppointment?.reason || currentAppointmentReason || "";
	const closedPreviewTime = nextAppointment?.startsAt ? formatClockTime(nextAppointment.startsAt) : "";

	if (!isShiftOpen) {
		return (
			<div className="now-card" data-testid="doctor-shift-hero-card">
				<div className="row-between">
					<p className="eyebrow" style={{ color: "var(--ink-2)" }}>
						{t("nav.shiftHeroPreparing")}
					</p>
				</div>

				{closedPreviewPatient ? (
					<div className="patient-hero">
						<PatientAvatar fullName={closedPreviewPatient.fullName} size={44} />
						<div className="hero-info min-w-0">
							<h2 className="break-words leading-tight" style={{ color: "var(--ink)" }}>
								{closedPreviewPatient.fullName}
							</h2>
							<p className="hero-phone break-words leading-tight tabular-nums" style={{ color: "var(--muted)" }}>
								{closedPreviewTime ? (
									<bdi dir="ltr">{t("nav.shiftHeroBookedAt", { time: closedPreviewTime })}</bdi>
								) : null}
								{closedPreviewPatient.phone ? (
									<>
										{closedPreviewTime ? " · " : null}
										<bdi dir="ltr">{formatPhoneDisplay(closedPreviewPatient.phone)}</bdi>
									</>
								) : null}
								{closedPreviewReason ? (
									<>
										{(closedPreviewTime || closedPreviewPatient.phone) ? " · " : null}
										{closedPreviewReason}
									</>
								) : null}
							</p>
						</div>
					</div>
				) : (
					<p className="m-0 text-sm text-[var(--ink-muted)] leading-relaxed">
						{t("nav.shiftHeroOpenPrompt")}
					</p>
				)}

				<div className="hero-actions flex flex-wrap items-center gap-2">
					{onToggleShift && (
						<DenteButton
							variant="primary"
							type="button"
							data-testid="btn-shift-hero-open-shift"
							onClick={onToggleShift}
							leftIcon={<Zap className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>{t("nav.shiftToggleOpenBtn")}</span>
						</DenteButton>
					)}
					{closedPreviewPatient ? (
						<DenteButton
							variant="secondary"
							type="button"
							data-testid="btn-shift-hero-open-visit"
							onClick={() => onOpenVisit(closedPreviewPatient.id)}
							leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>{t("nav.shiftHeroOpenVisitBtn")}</span>
						</DenteButton>
					) : (
						<DenteButton
							variant="secondary"
							type="button"
							onClick={onOpenSchedule}
							leftIcon={<Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>{t("nav.shiftHeroGoScheduleBtn")}</span>
						</DenteButton>
					)}
				</div>
			</div>
		);
	}

	return (
		<div className="now-card" data-testid="doctor-shift-hero-card">
			<div className="row-between">
				<p className="eyebrow" style={{ color: "var(--ink-2)" }}>
					{showInChair
						? t("nav.shiftHeroInChairEyebrow")
						: nextAppointment
							? t("nav.shiftHeroNextEyebrow")
							: t("nav.shiftHeroCurrentWorkEyebrow")}
				</p>
				{showInChair ? (
					<span className="status-pill status-in_treatment">
						<span className="pulse-dot" aria-hidden="true" />
						{t("nav.shiftHeroInChairBadge")}
					</span>
				) : nextAppointment ? (
					<span className="status-pill status-confirmed">{t("nav.shiftHeroWaitingBadge")}</span>
				) : null}
			</div>

			{showInChair && currentPatient ? (
				<DoctorShiftInChairHero
					currentPatient={currentPatient}
					currentPatientHasCallablePhone={currentPatientHasCallablePhone}
					currentPatientCallablePhone={currentPatientCallablePhone}
					currentAppointmentReason={currentAppointmentReason}
					onOpenVisit={onOpenVisit}
					onOpenImaging={onOpenImaging}
					onCallPatientError={onCallPatientError}
				/>
			) : nextAppointment ? (
				<DoctorShiftNextAppointmentHero
					nextAppointment={nextAppointment}
					nextAppointmentPatient={nextAppointmentPatient}
					formatClockTime={formatClockTime}
					onStartNextAppointment={onStartNextAppointment}
					onOpenSchedule={onOpenSchedule}
				/>
			) : currentPatient ? (
				<DoctorShiftInChairHero
					currentPatient={currentPatient}
					currentPatientHasCallablePhone={currentPatientHasCallablePhone}
					currentPatientCallablePhone={currentPatientCallablePhone}
					currentAppointmentReason={currentAppointmentReason}
					onOpenVisit={onOpenVisit}
					onOpenImaging={onOpenImaging}
					onCallPatientError={onCallPatientError}
				/>
			) : (
				<DoctorShiftEmptyChairHero
					todayAppointmentsCount={todayAppointmentsCount}
					onOpenSchedule={onOpenSchedule}
				/>
			)}
		</div>
	);
};
