import React, { useMemo } from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { PatientTopHeaderIdentity } from "./PatientTopHeaderIdentity";
import { PatientTopHeaderActions } from "./PatientTopHeaderActions";
import { formatKopecksHumanRu, rublesToKopecks, type Patient } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { formatPatientBirthAndAge, type PatientHeaderRecord } from "../headerModules/patientHeaderTypes";

export interface PatientTopHeaderProps {
	readonly selectedPatient: PatientHeaderRecord | Patient | null | undefined;
	readonly patientBalance: number;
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
}: PatientTopHeaderProps) {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);

	const allergyText = useMemo(() => {
		if (!selectedPatient) return null;
		const anamnesisAllergies = "anamnesis" in selectedPatient && selectedPatient.anamnesis ? selectedPatient.anamnesis.allergies : undefined;
		const raw = selectedPatient.allergies || anamnesisAllergies || "";
		const str = Array.isArray(raw) ? raw.join(", ") : String(raw || "");
		return str.trim() && !str.toLowerCase().includes("нет") ? str.trim() : null;
	}, [selectedPatient]);

	if (!selectedPatient) return null;

	const fullName = patientCoreDraft?.fullName || selectedPatient.fullName || "Пациент без имени";
	const initials =
		fullName
			.split(" ")
			.map((p: string) => p[0])
			.filter(Boolean)
			.slice(0, 2)
			.join("")
			.toUpperCase() || "П";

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
			className="patient-top-header px-4 py-2.5 rounded-2xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-xs flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 w-full min-w-0"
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
					<div
						className={`dente-money px-2.5 py-1 rounded-lg border text-xs font-mono tabular-nums font-bold shrink-0 shadow-2xs ${
							patientBalance < 0
								? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
								: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
						}`}
						title={`Баланс пациента: ${patientBalance > 0 ? "+" : patientBalance < 0 ? "−" : ""}${formatKopecksHumanRu(rublesToKopecks(Math.abs(patientBalance)))}`}
						data-testid="patient-workspace-balance-badge"
					>
						{patientBalance < 0 ? "Долг: " : "Аванс: +"}
						{formatKopecksHumanRu(rublesToKopecks(Math.abs(patientBalance)))}
					</div>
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
				/>
			</div>
		</div>
	);
}
