import React from "react";
import { Calendar } from "lucide-react";
import { DenteButton, DenteInput, DenteTextarea } from "../../../ui/index.js";

export interface InformedConsentInterventionStoreSlice {
	informedConsentIntervention: string;
	setInformedConsentIntervention: (val: string) => void;
	informedConsentToothOrArea: string;
	setInformedConsentToothOrArea: (val: string) => void;
	informedConsentDoctorFullName: string;
	setInformedConsentDoctorFullName: (val: string) => void;
	informedConsentDiagnosisOrIndication: string;
	setInformedConsentDiagnosisOrIndication: (val: string) => void;
	informedConsentExpectedBenefit: string;
	setInformedConsentExpectedBenefit: (val: string) => void;
	informedConsentAnesthesia: string;
	setInformedConsentAnesthesia: (val: string) => void;
	informedConsentConfirmedAt: string;
	setInformedConsentConfirmedAt: (val: string) => void;
}

export interface InformedConsentInterventionSectionProps {
	docStore: InformedConsentInterventionStoreSlice;
	inferredTreatmentArea?: string | null | undefined;
	activeDoctorFullName?: string | null | undefined;
	activeVisitComplaint?: string | null | undefined;
}

export const InformedConsentInterventionSection: React.FC<InformedConsentInterventionSectionProps> = React.memo(
	function InformedConsentInterventionSection({
		docStore,
		inferredTreatmentArea,
		activeDoctorFullName,
		activeVisitComplaint,
	}) {
		return (
			<>
				<DenteTextarea
					label="Планируемое вмешательство"
					value={docStore.informedConsentIntervention}
					onChange={(e) => docStore.setInformedConsentIntervention(e.target.value)}
					placeholder="Что именно делаем: например, лечение кариеса зуба 36 с постановкой пломбы"
					rows={2}
				/>
				<div className="document-payload-row">
					<DenteInput
						label="Область или зубы"
						value={docStore.informedConsentToothOrArea}
						onChange={(e) => docStore.setInformedConsentToothOrArea(e.target.value)}
						placeholder={inferredTreatmentArea || "FDI / зона лечения"}
					/>
					<DenteInput
						label="Врач"
						value={docStore.informedConsentDoctorFullName}
						onChange={(e) => docStore.setInformedConsentDoctorFullName(e.target.value)}
						placeholder={activeDoctorFullName ?? "Врач, проводивший разъяснение"}
					/>
				</div>
				<DenteTextarea
					label="Диагноз или клиническое показание"
					value={docStore.informedConsentDiagnosisOrIndication}
					onChange={(e) => docStore.setInformedConsentDiagnosisOrIndication(e.target.value)}
					placeholder={activeVisitComplaint ?? "Показание к вмешательству"}
					rows={2}
				/>
				<DenteTextarea
					label="Ожидаемая польза"
					value={docStore.informedConsentExpectedBenefit}
					onChange={(e) => docStore.setInformedConsentExpectedBenefit(e.target.value)}
					rows={2}
				/>
				<div className="document-payload-row">
					<DenteInput
						label="Анестезия"
						value={docStore.informedConsentAnesthesia}
						onChange={(e) => docStore.setInformedConsentAnesthesia(e.target.value)}
					/>
					<div className="flex items-end gap-2 min-w-0">
						<DenteInput
							label="Дата подтверждения"
							value={docStore.informedConsentConfirmedAt}
							onChange={(e) => docStore.setInformedConsentConfirmedAt(e.target.value)}
							placeholder="ДД.ММ.ГГГГ"
							leftIcon={<Calendar className="w-4 h-4" aria-hidden="true" />}
							containerClassName="flex-1 min-w-0"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={() =>
								docStore.setInformedConsentConfirmedAt(new Date().toLocaleDateString("ru-RU"))
							}
						>
							Сегодня
						</DenteButton>
					</div>
				</div>
			</>
		);
	},
);
