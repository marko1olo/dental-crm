import React, { useMemo } from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { PatientTopHeaderIdentity } from "./PatientTopHeaderIdentity";
import { PatientTopHeaderActions } from "./PatientTopHeaderActions";
import { formatPatientInitials, isNegativeAllergyOrSomaticStatement, type Patient } from "@dental/shared";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { PatientHeaderBalanceBadge } from "../headerModules/PatientHeaderBalanceBadge";
import { formatPatientBirthAndAge, type PatientHeaderRecord } from "../headerModules/patientHeaderTypes";

export interface PatientTopHeaderProps {
	readonly selectedPatient: PatientHeaderRecord | Patient | null | undefined;
	readonly patientBalance: number | null | undefined;
	readonly patientCoreDraft?: PatientCoreDraft | null | undefined;
	readonly patientCoreSaveState: string;
	readonly patientCoreDirty: boolean;
	readonly onSavePatientCore: () => void;
	readonly onOpenVisit: () => void;
	readonly onBookAppointment: () => void;
	readonly onOpenPatientCardModal: () => void;
	readonly onOpenLoyaltyModal: () => void;
	readonly onExecuteSomaticNorm: () => void;
	readonly savePillNode?: React.ReactNode;
	readonly showWhatsappAction?: boolean | undefined;
}

export function PatientTopHeader({
	selectedPatient,
	patientBalance,
	patientCoreDraft,
	patientCoreSaveState,
	patientCoreDirty,
	onSavePatientCore,
	onOpenVisit,
	onBookAppointment,
	onOpenPatientCardModal,
	onOpenLoyaltyModal,
	onExecuteSomaticNorm,
	savePillNode,
	showWhatsappAction = true,
}: PatientTopHeaderProps) {
	const clinicTimezone = useEffectiveClinicTimezone();

	const allergyText = useMemo(() => {
		if (!selectedPatient) return null;
		const anamnesisAllergies = "anamnesis" in selectedPatient && selectedPatient.anamnesis ? selectedPatient.anamnesis.allergies : undefined;
		const raw = selectedPatient.allergies || anamnesisAllergies || "";
		if (isNegativeAllergyOrSomaticStatement(raw)) return null;
		const str = Array.isArray(raw) ? raw.map((item) => String(item).trim()).filter(Boolean).join(", ") : String(raw || "").trim();
		return str || null;
	}, [selectedPatient]);

	if (!selectedPatient) return null;

	const rawFullName = patientCoreDraft?.fullName || selectedPatient.fullName || "";
	const fullName = rawFullName.trim() || "Пациент без имени";
	const initials = formatPatientInitials(rawFullName);

	const birthDateIso = "birthDateIso" in selectedPatient ? selectedPatient.birthDateIso : undefined;
	const birthDateStr = formatPatientBirthAndAge(
		patientCoreDraft?.birthDate || selectedPatient.birthDate || birthDateIso,
		clinicTimezone,
	);
	const phone = patientCoreDraft?.phone || selectedPatient.phone || "";
	const cNum = "cardNumber" in selectedPatient ? selectedPatient.cardNumber : undefined;
	const mNum = "medicalCardNumber" in selectedPatient ? selectedPatient.medicalCardNumber : undefined;
	const cardNumber = cNum
		? `Карта № ${cNum}`
		: mNum
			? `Карта № ${mNum}`
			: "";

	return (
		<div
			className="patient-top-header px-4 py-2.5 sm:py-2 rounded-2xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-xs flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 w-full min-w-0"
			data-testid="patient-top-header"
		>
			<div className="min-w-0 flex-1 basis-[340px] max-w-full">
				<PatientTopHeaderIdentity
					patientId={selectedPatient.id}
					fullName={fullName}
					initials={initials}
					birthDateStr={birthDateStr}
					phone={phone}
					cardNumber={cardNumber}
					allergyText={allergyText}
				/>
			</div>

			<div className="flex items-center justify-start gap-2 flex-wrap max-w-full">
				{patientBalance !== 0 && (
					<PatientHeaderBalanceBadge
						patientId={selectedPatient.id}
						patientFullName={fullName}
						balance={patientBalance}
						testId="patient-workspace-balance-badge"
					/>
				)}

				<PatientTopHeaderActions
					phone={phone}
					fullName={fullName}
					onBookAppointment={onBookAppointment}
					onOpenVisit={onOpenVisit}
					onSavePatientCore={onSavePatientCore}
					onOpenPatientCardModal={onOpenPatientCardModal}
					onOpenLoyaltyModal={onOpenLoyaltyModal}
					onExecuteSomaticNorm={onExecuteSomaticNorm}
					isDirty={patientCoreDirty}
					saveState={patientCoreSaveState}
					selectedPatient={selectedPatient}
					savePillNode={savePillNode}
					showWhatsappAction={showWhatsappAction}
				/>
			</div>
		</div>
	);
}
