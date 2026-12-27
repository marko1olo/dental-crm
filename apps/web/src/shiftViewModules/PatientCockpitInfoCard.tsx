import React from "react";
import { Calendar, Info, Phone } from "lucide-react";
import { formatBirthDate, formatPhoneDisplay } from "../AppHelpers";
import { PatientAvatar } from "../components/PatientAvatar";
import { useTranslation } from "../i18n";
import type { CockpitPatient } from "./shiftViewTypes";

export type CockpitPatientWithCard = CockpitPatient & {
	readonly cardNumber?: string | null | undefined;
	readonly medicalCardNumber?: string | null | undefined;
};

export interface PatientCockpitInfoCardProps {
	readonly activePatient: CockpitPatientWithCard;
}

function resolveHumanCardNumber(patient: CockpitPatientWithCard): string {
	const raw = patient.cardNumber ?? patient.medicalCardNumber;
	return typeof raw === "string" ? raw.trim() : "";
}

export const PatientCockpitInfoCard: React.FC<PatientCockpitInfoCardProps> = ({ activePatient }) => {
	const { t } = useTranslation("nav");
	const cardNumber = resolveHumanCardNumber(activePatient);
	return (
	<>
		<div className="patient-hero min-w-0">
			<PatientAvatar fullName={activePatient.fullName} size={44} />
			<div className="hero-info min-w-0">
				<h2 style={{ fontSize: "16px", wordBreak: "break-word", lineHeight: 1.25 }}>{activePatient.fullName}</h2>
				{cardNumber ? (
					<p style={{ margin: "1px 0 0", fontSize: "12px", color: "var(--muted)", wordBreak: "break-word" }}>
						{t("nav.patientCockpitCardNumber", { number: cardNumber })}
					</p>
				) : null}
			</div>
		</div>

		<div className="patient-info-list" style={{ display: "flex", flexDirection: "column", gap: "9px", fontSize: "13px", color: "var(--ink-2)", minWidth: 0 }}>
			<div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
				<Calendar size={14} style={{ color: "var(--muted)", flexShrink: 0 }} />
				<span className="min-w-0 break-words">
					{t("nav.patientCockpitBirthDateLabel")}{" "}
					<strong style={{ color: "var(--ink)", fontWeight: 600 }}>
						{activePatient.birthDate ? <bdi dir="ltr">{formatBirthDate(activePatient.birthDate as string)}</bdi> : t("nav.patientCockpitNotSet")}
					</strong>
				</span>
			</div>
			<div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
				<Phone size={14} style={{ color: "var(--muted)", flexShrink: 0 }} />
				<span className="min-w-0 break-words">
					{t("nav.patientCockpitPhoneLabel")}{" "}
					<strong style={{ color: "var(--ink)", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
						{activePatient.phone ? <bdi dir="ltr">{formatPhoneDisplay(activePatient.phone)}</bdi> : t("nav.patientCockpitPhoneNotSet")}
					</strong>
				</span>
			</div>
			{activePatient.notes && (
				<div style={{ display: "flex", alignItems: "flex-start", gap: "8px", minWidth: 0 }}>
					<Info size={14} style={{ color: "var(--muted)", flexShrink: 0, marginTop: "2px" }} />
					<span className="min-w-0 break-words leading-tight">
						{t("nav.patientCockpitNotesLabel")} <strong style={{ color: "var(--ink)", fontWeight: 600 }}>{activePatient.notes}</strong>
					</span>
				</div>
			)}
		</div>
	</>
	);
};
