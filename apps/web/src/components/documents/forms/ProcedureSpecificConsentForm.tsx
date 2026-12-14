/**
 * forms/ProcedureSpecificConsentForm.tsx
 * Procedure specific informed consent form (Mandate 8b <= 120 lines, Mandate 8e, Mandate 8x)
 */

import React from "react";
import type { ReactNode } from "react";
import {
	CLINICAL_CONSENT_PRESETS,
	procedureSpecificConsentProcedureSchema,
	type ProcedureSpecificConsentProcedure,
} from "@dental/shared";
import { AnamnesisField } from "../AnamnesisField";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import type { DocumentSelectOption, DocumentVisitHints } from "./documentFormTypes";
import { DenteInput, DenteSelect, DenteTextarea } from "../../ui/index.js";
import { useProcedureConsentState } from "./procedureConsent/useProcedureConsentState";
import { ProcedureConsentPresetSelector } from "./procedureConsent/ProcedureConsentPresetSelector";
import { ProcedureConsentCheckboxes } from "./procedureConsent/ProcedureConsentCheckboxes";

export interface ProcedureSpecificConsentFormProps extends DocumentVisitHints {
	procedureOptions: readonly DocumentSelectOption<ProcedureSpecificConsentProcedure>[];
	normalizeProcedure: (value: string) => ProcedureSpecificConsentProcedure;
	renderToothRowsEditor: () => ReactNode;
}

export const ProcedureSpecificConsentForm = React.memo(
	function ProcedureSpecificConsentForm({
		activeDoctorFullName,
		activeVisitComplaint,
		inferredTreatmentArea,
		normalizeProcedure,
		procedureOptions,
		renderToothRowsEditor,
	}: ProcedureSpecificConsentFormProps) {
		const s = useProcedureConsentState();

		const allProcedureOptions = React.useMemo(() => {
			const existingValues = new Set(procedureOptions.map((opt) => opt.value));
			const extraOptions: DocumentSelectOption<ProcedureSpecificConsentProcedure>[] = [];
			for (const [key, preset] of Object.entries(CLINICAL_CONSENT_PRESETS)) {
				const parsed = procedureSpecificConsentProcedureSchema.safeParse(key);
				if (parsed.success && !existingValues.has(parsed.data)) {
					extraOptions.push({ value: parsed.data, label: preset.procedureName });
				}
			}
			return [...procedureOptions, ...extraOptions];
		}, [procedureOptions]);

		return (
			<DocumentPayloadCard
				title="Процедурное согласие"
				description="Приложение к согласию для конкретной процедуры: тип, зона, материалы, риски, альтернативы и ограничения."
				notice={<ProcedureConsentPresetSelector selectedType={s.procedureConsentProcedureType} onSelectPreset={s.applyClinicalPreset} />}
			>
				<div className="document-payload-row">
					<DenteSelect
						label="Блок процедуры"
						options={allProcedureOptions}
						value={s.procedureConsentProcedureType}
						onChange={(value) => s.setProcedureConsentProcedureType(normalizeProcedure(value))}
					/>
					<DenteInput
						label="Врач"
						value={s.procedureConsentDoctorFullName}
						onChange={(e) => s.setProcedureConsentDoctorFullName(e.target.value)}
						placeholder={activeDoctorFullName ?? "врач, проводивший разъяснение"}
					/>
				</div>
				<DenteTextarea
					label="Процедура или этап"
					value={s.procedureConsentProcedureName}
					onChange={(e) => s.setProcedureConsentProcedureName(e.target.value)}
					placeholder="название процедуры: например, удаление зуба 48"
					rows={2}
				/>
				<div className="document-payload-row">
					<DenteInput
						label="Область или зубы"
						value={s.procedureConsentToothOrArea}
						onChange={(e) => s.setProcedureConsentToothOrArea(e.target.value)}
						placeholder={inferredTreatmentArea || "FDI / зона лечения"}
					/>
					<DenteInput
						label="Дата подтверждения"
						value={s.procedureConsentConfirmedAt}
						onChange={(e) => s.setProcedureConsentConfirmedAt(e.target.value)}
					/>
				</div>
				<DenteTextarea
					label="Диагноз или клиническое показание"
					value={s.procedureConsentDiagnosisOrIndication}
					onChange={(e) => s.setProcedureConsentDiagnosisOrIndication(e.target.value)}
					placeholder={activeVisitComplaint ?? "показание к процедуре"}
					rows={2}
				/>
				{renderToothRowsEditor()}
				<div className="document-payload-row">
					<DenteInput
						label="Анестезия"
						value={s.procedureConsentAnesthesia}
						onChange={(e) => s.setProcedureConsentAnesthesia(e.target.value)}
					/>
					<DenteInput
						label="Материалы, системы, конструкции"
						value={s.procedureConsentMaterials}
						onChange={(e) => s.setProcedureConsentMaterials(e.target.value)}
					/>
				</div>
				<AnamnesisField
					label="Персональные факторы риска пациента" value={s.procedureConsentPatientRiskFactors} onChange={s.setProcedureConsentPatientRiskFactors}
					placeholder="что именно у этого пациента: аллергия, антикоагулянты, диабет, беременность"
					denialText="Аллергии, постоянные препараты, хронические заболевания, беременность, антикоагулянты и инфекционные риски уточнены перед процедурой, значимых факторов не выявлено."
					denialLabel="Опрошен, значимых факторов нет" rows={3}
				/>
				<DenteTextarea label="Процедурные риски" value={s.procedureConsentSpecificRisks} onChange={(e) => s.setProcedureConsentSpecificRisks(e.target.value)} rows={3} />
				<DenteTextarea label="Альтернативы и отказ" value={s.procedureConsentAlternatives} onChange={(e) => s.setProcedureConsentAlternatives(e.target.value)} rows={3} />
				<DenteTextarea label="После процедуры" value={s.procedureConsentAftercare} onChange={(e) => s.setProcedureConsentAftercare(e.target.value)} rows={3} />
				<ProcedureConsentCheckboxes
					localFormAttached={s.procedureConsentLocalFormAttached} setLocalFormAttached={s.setProcedureConsentLocalFormAttached}
					questionsAnswered={s.procedureConsentQuestionsAnswered} setQuestionsAnswered={s.setProcedureConsentQuestionsAnswered}
					exactProcedureConfirmed={s.procedureConsentExactProcedureConfirmed} setExactProcedureConfirmed={s.setProcedureConsentExactProcedureConfirmed}
					risksUnderstood={s.procedureConsentRisksUnderstood} setRisksUnderstood={s.setProcedureConsentRisksUnderstood}
				/>
			</DocumentPayloadCard>
		);
	},
);

ProcedureSpecificConsentForm.displayName = "ProcedureSpecificConsentForm";
