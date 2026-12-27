import React from "react";
import { Check, ClipboardCheck, Image as ImageIcon, Phone } from "lucide-react";
import type { Patient } from "@dental/shared";
import { useTranslation } from "../../../i18n";
import { PatientAvatar } from "../../PatientAvatar";
import { DenteButton } from "../../ui";
import { formatPhoneDisplay } from "../../../utils/formatters";
import { ShiftCallout } from "../ShiftCallout";

export type ShiftHeroPatient = Pick<Patient, "id" | "fullName"> & { readonly phone?: string | null | undefined };

export interface DoctorShiftInChairHeroProps {
	readonly currentPatient: ShiftHeroPatient;
	readonly currentPatientHasCallablePhone: boolean;
	readonly currentPatientCallablePhone: string;
	readonly currentAppointmentReason: string;
	readonly onOpenVisit: (patientId: string) => void;
	readonly onOpenImaging: (patientId: string) => void;
	readonly onCallPatientError?: ((msg: string) => void) | undefined;
}

export const DoctorShiftInChairHero: React.FC<DoctorShiftInChairHeroProps> = ({
	currentPatient,
	currentPatientHasCallablePhone,
	currentPatientCallablePhone,
	currentAppointmentReason,
	onOpenVisit,
	onOpenImaging,
	onCallPatientError,
}) => {
	const { t } = useTranslation("nav");
	return (
	<>
		<div className="patient-hero">
			<PatientAvatar fullName={currentPatient.fullName} size={44} />
			<div className="hero-info min-w-0">
				<h2 className="break-words leading-tight" style={{ color: "var(--ink)" }}>
					{currentPatient.fullName}
				</h2>
				<p className="hero-phone break-words tabular-nums" style={{ color: "var(--muted)" }}>
					<bdi dir="ltr">{currentPatient.phone ? formatPhoneDisplay(currentPatient.phone) : t("nav.shiftHeroPhoneMissingShort")}</bdi>
					{currentAppointmentReason ? ` · ${currentAppointmentReason}` : ""}
				</p>
			</div>
		</div>
		<div className="hero-actions">
			<DenteButton
				variant="primary"
				type="button"
				data-testid="btn-shift-hero-open-visit"
				onClick={() => onOpenVisit(currentPatient.id)}
				leftIcon={<ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>{t("nav.shiftHeroOpenVisitBtn")}</span>
			</DenteButton>
			<DenteButton
				variant="secondary"
				type="button"
				onClick={() => onOpenImaging(currentPatient.id)}
				leftIcon={<ImageIcon className="w-4 h-4 shrink-0" aria-hidden="true" />}
			>
				<span>{t("nav.shiftHeroImagingBtn")}</span>
			</DenteButton>
			<DenteButton
				variant="secondary"
				type="button"
				aria-label={t("nav.shiftHeroCallAria")}
				aria-describedby={!currentPatientHasCallablePhone ? "shift-call-guidance" : undefined}
				aria-disabled={!currentPatientHasCallablePhone}
				title={currentPatientHasCallablePhone ? t("nav.shiftHeroCallAria") : t("nav.shiftHeroCallNoPhoneTitle")}
				style={{ opacity: !currentPatientHasCallablePhone ? 0.6 : 1 }}
				leftIcon={<Phone className="w-4 h-4 shrink-0" aria-hidden="true" />}
				onClick={() => {
					if (!currentPatientHasCallablePhone) {
						onCallPatientError?.(t("nav.shiftHeroCallNoPhoneError"));
						return;
					}
					window.location.href = `tel:${currentPatientCallablePhone}`;
				}}
			>
				<span>{t("nav.shiftHeroCallBtn")}</span>
			</DenteButton>
		</div>

		<div className="status-flow min-w-0" aria-label={t("nav.shiftHeroStagesAria")}>
			<span className="status-flow-label shrink-0">{t("nav.shiftHeroStagesLabel")}</span>
			<div className="status-flow-steps flex flex-wrap items-center gap-1.5 min-w-0">
				<span className="status-flow-step done inline-flex items-center gap-1">
					<Check size={12} aria-hidden="true" /> {t("nav.shiftHeroStageBooking")}
				</span>
				<span className="h-px w-3 bg-[var(--line)] shrink-0" aria-hidden="true" />
				<span className="status-flow-step done inline-flex items-center gap-1">
					<Check size={12} aria-hidden="true" /> {t("nav.shiftHeroStageCard")}
				</span>
				<span className="h-px w-3 bg-[var(--line)] shrink-0" aria-hidden="true" />
				<span className="status-flow-step">{t("nav.shiftHeroStagePayment")}</span>
			</div>
		</div>

		{!currentPatientHasCallablePhone && (
			<ShiftCallout id="shift-call-guidance" role="status" aria-live="polite">
				{t("nav.shiftHeroCallGuidance")}
			</ShiftCallout>
		)}
	</>
	);
};
