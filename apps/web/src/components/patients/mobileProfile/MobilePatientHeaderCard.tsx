/**
 * DENTE CRM — Mobile Patient Header Card & HUD
 * (Apple HIG & Anti-Desktop-Squeeze Mandate, 390x844 Screen Ergonomics)
 */

import type { Appointment, Dashboard, Patient } from "@dental/shared";
import React, { useMemo } from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { resolveEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { MobilePatientCommGrid } from "./MobilePatientCommGrid";
import { MobilePatientHeroInfo } from "./MobilePatientHeroInfo";
import { MobilePatientSafetyAlertsSection } from "./MobilePatientSafetyAlertsSection";
import { MobilePatientTopBar } from "./MobilePatientTopBar";
import { formatPatientBirthAndAge } from "./types";
import { useMobilePatientSafetyAlerts } from "./useMobilePatientSafetyAlerts";

export interface MobilePatientHeaderCardProps {
	patient: Patient;
	dashboard?: Dashboard | null | undefined;
	onBack: () => void;
	money: (amountRub: number) => string;
	patientCoreDraft?: PatientCoreDraft | null | undefined;
	updatePatientCoreDraft?: ((field: keyof PatientCoreDraft, value: string) => void) | undefined;
	savePatientCore?: (() => Promise<unknown> | void) | undefined;
	patientCoreDirty?: boolean | undefined;
	patientCoreSaveState?: ("idle" | "saving" | "saved" | "error") | undefined;
	onOpenCardTab?: () => void;
}

export const MobilePatientHeaderCard: React.FC<MobilePatientHeaderCardProps> = ({
	patient,
	dashboard: propDashboard,
	onBack,
	money,
	updatePatientCoreDraft,
	savePatientCore,
	patientCoreDirty = false,
	patientCoreSaveState = "idle",
	onOpenCardTab,
}) => {
	const appLogic = useOptionalAppLogicContext();
	const dashboard = propDashboard ?? appLogic?.dashboard;

	const fullName = patient.fullName || "Пациент без имени";
	const initials = useMemo(() => {
		return fullName.split(" ").map((n) => n[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "П";
	}, [fullName]);

	const clinicTimezone = resolveEffectiveClinicTimezone({
		dashboardProfileTimezone: dashboard?.clinicSettings?.profile?.timezone,
		draftProfileTimezone: appLogic?.clinicProfileDraft?.timezone,
	});
	const clinicName =
		dashboard?.clinicSettings?.profile?.clinicName?.trim() ||
		dashboard?.clinicSettings?.profile?.legalName?.trim() ||
		"";
	const phone = patient.phone || "";
	const cleanPhone = phone.replace(/\D/g, "");
	const birthDateStr = formatPatientBirthAndAge(patient.birthDate, clinicTimezone);
	const balanceRub = Number(patient.balanceRub ?? 0);

	const isCurrentlyInVisit = dashboard?.activeVisit?.patientId === patient.id;

	const upcomingAppointment = useMemo(() => {
		const now = Date.now();
		const list = (dashboard?.appointments ?? []).filter((a: Appointment) => a?.patientId === patient.id);
		const upcoming = list.filter((a: Appointment): a is Appointment & { startsAt: string } => {
			if (a.status === "cancelled" || !a.startsAt) return false;
			return new Date(a.startsAt).getTime() >= now - 3600000;
		});
		return upcoming.sort((a: Appointment & { startsAt: string }, b: Appointment & { startsAt: string }) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime())[0] ?? null;
	}, [dashboard?.appointments, patient.id]);

	const { allergyText, somaticRiskFlags } = useMobilePatientSafetyAlerts(patient);

	return (
		<>
			<MobilePatientTopBar
				onBack={onBack}
				patientCoreDirty={patientCoreDirty}
				patientCoreSaveState={patientCoreSaveState}
				savePatientCore={
					savePatientCore
						? () => {
								void savePatientCore();
							}
						: undefined
				}
			/>

			<section className="mobile-patient-hud-card" data-testid="mobile-patient-hud-card">
				<MobilePatientHeroInfo
					patient={patient}
					fullName={fullName}
					initials={initials}
					birthDateStr={birthDateStr}
					isCurrentlyInVisit={isCurrentlyInVisit}
					upcomingAppointment={upcomingAppointment}
					clinicTimezone={clinicTimezone}
					balanceRub={balanceRub}
					money={money}
				/>

				<MobilePatientCommGrid phone={phone} cleanPhone={cleanPhone} fullName={fullName} clinicName={clinicName} />
			</section>

			<MobilePatientSafetyAlertsSection
				allergyText={allergyText}
				somaticRiskFlags={somaticRiskFlags}
				updatePatientCoreDraft={updatePatientCoreDraft}
				onOpenCardTab={onOpenCardTab}
			/>
		</>
	);
};
