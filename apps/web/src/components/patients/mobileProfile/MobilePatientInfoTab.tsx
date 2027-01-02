/**
 * DENTE CRM — Mobile Patient Info Tab (Медкарта & Анамнез)
 * (Apple HIG & Anti-Desktop-Squeeze Mandate, Mandate 8b <= 120 lines)
 */

import type { Patient } from "@dental/shared";
import { GitMerge } from "lucide-react";
import React from "react";
import type { PatientCoreDraft } from "../../../AppConstants";
import { useUiSurfaceStore } from "../../../store/uiSurfaceStore";
import { formatPhoneInputForLocale, useClinicLocale } from "../../../i18n";
import { DenteButton, DenteTextarea } from "../../ui";
import { PatientArchiveAndBlacklistWidget } from "../PatientArchiveAndBlacklistWidget";
import { MobilePatientToothQuadrantSelector } from "./MobilePatientToothQuadrantSelector";

export interface MobilePatientInfoTabProps {
	patient: Patient;
	patientCoreDraft?: PatientCoreDraft | null | undefined;
	updatePatientCoreDraft?: ((field: keyof PatientCoreDraft, value: string) => void) | undefined;
	onApplySomaticNorm: () => void;
}

export const MobilePatientInfoTab: React.FC<MobilePatientInfoTabProps> = ({
	patient,
	patientCoreDraft,
	updatePatientCoreDraft,
	onApplySomaticNorm,
}) => {
	const { countryCode } = useClinicLocale();
	const phone = patient.phone || "";
	const adminProfile = patient.administrativeProfile;
	const address = adminProfile?.residentialAddress || adminProfile?.registrationAddress || "";

	return (
		<div className="flex flex-col gap-3" data-testid="mobile-panel-card">
			<div className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2.5">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">Паспортные данные и контакты</h3>
				<div className="grid grid-cols-1 gap-2 text-xs">
					<div className="flex justify-between items-center p-2 rounded-xl bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)] font-medium">Телефон:</span>
						<span className="font-mono font-bold text-[var(--ink)]"><bdi dir="ltr">{phone ? formatPhoneInputForLocale(phone, countryCode) : "Не указан"}</bdi></span>
					</div>
					<div className="flex justify-between items-center p-2 rounded-xl bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)] font-medium">Email:</span>
						<span className="font-mono font-semibold text-[var(--ink)]">{patient.email || "Не указан"}</span>
					</div>
					<div className="flex justify-between items-center p-2 rounded-xl bg-[var(--paper-soft)]">
						<span className="text-[var(--muted)] font-medium">Пол:</span>
						<span className="font-semibold text-[var(--ink)]">{patient.gender === "male" ? "Мужской" : patient.gender === "female" ? "Женский" : "Не указан"}</span>
					</div>
					{adminProfile?.snils && (
						<div className="flex justify-between items-center p-2 rounded-xl bg-[var(--paper-soft)]">
							<span className="text-[var(--muted)] font-medium">СНИЛС:</span>
							<span className="font-mono font-bold text-[var(--ink)]">{adminProfile.snils}</span>
						</div>
					)}
					{address && (
						<div className="flex justify-between items-center p-2 rounded-xl bg-[var(--paper-soft)]">
							<span className="text-[var(--muted)] font-medium">Адрес:</span>
							<span className="font-medium text-[var(--ink)] text-right truncate max-w-[200px]">{address}</span>
						</div>
					)}
				</div>
			</div>

			<div className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2.5">
				<div className="flex items-center justify-between">
					<h3 className="text-xs font-bold text-[var(--muted)] m-0">Клинические заметки и анамнез</h3>
					<DenteButton type="button" variant="ghost" size="sm" onClick={onApplySomaticNorm} className="text-xs font-bold text-[var(--primary-text)] underline px-2">
						+ Норма
					</DenteButton>
				</div>
				<DenteTextarea
					rows={3}
					className="text-xs resize-none"
					value={patientCoreDraft?.notes ?? patient.notes ?? ""}
					onChange={(e) => updatePatientCoreDraft?.("notes", e.target.value)}
					placeholder="Клинические особенности, аллергии, дентофобия..."
					data-testid="mobile-patient-notes-textarea"
				/>
				<div className="flex items-center gap-1.5 flex-wrap">
					{["Дентофобия", "Тошнотный рефлекс", "VIP", "Высокий чек"].map((chip) => (
						<DenteButton
							key={chip}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								const current = patientCoreDraft?.notes ?? patient.notes ?? "";
								if (!current.toLowerCase().includes(chip.toLowerCase())) {
									updatePatientCoreDraft?.("notes", current ? `${current}, ${chip}` : chip);
								}
							}}
							className="h-8 px-2.5 rounded-lg bg-[var(--paper-soft)] hover:bg-[var(--line)] text-[11px] font-semibold"
						>
							+ {chip}
						</DenteButton>
					))}
				</div>
			</div>

			<MobilePatientToothQuadrantSelector patientId={patient.id} />

			<div className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2.5">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">Дубликаты и управление картой</h3>
				<DenteButton
					type="button"
					variant="secondary"
					data-testid="mobile-merge-duplicates-btn"
					onClick={() =>
						useUiSurfaceStore
							.getState()
							.openPrimaryModal("duplicate_merge", { patientId: patient.id })
					}
					className="w-full min-h-[44px] rounded-xl text-sm font-semibold justify-center gap-2"
					leftIcon={<GitMerge className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					Объединить дубликаты
				</DenteButton>
			</div>

			<PatientArchiveAndBlacklistWidget patientId={patient.id} />
		</div>
	);
};
MobilePatientInfoTab.displayName = "MobilePatientInfoTab";
