import React from "react";
import {
	xrayCbctReferralPregnancyStatusSchema,
	xrayCbctReferralPrioritySchema,
	xrayCbctReferralStudyTypeSchema,
	type XrayCbctReferralPregnancyStatus,
	type XrayCbctReferralPriority,
	type XrayCbctReferralStudyType,
} from "@dental/shared";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";
import { DenteCheckbox, DenteInput, DenteSelect, DenteTextarea } from "../../../ui/index.js";

export interface XrayReferralFieldsProps {
	renderClinicalToothRowsEditor?: (() => React.ReactNode) | undefined;
	inferredTreatmentArea?: string | null | undefined;
	normalizedXrayStudyType?: ((val: string) => XrayCbctReferralStudyType) | undefined;
	typedXrayStudyTypeOptions?: ReadonlyArray<{ value: XrayCbctReferralStudyType; label: string }> | undefined;
	normalizedXrayPriority?: ((val: string) => XrayCbctReferralPriority) | undefined;
	normalizedXrayPregnancyStatus?: ((val: string) => XrayCbctReferralPregnancyStatus) | undefined;
	typedXrayPregnancyStatusOptions?: ReadonlyArray<{ value: XrayCbctReferralPregnancyStatus; label: string }> | undefined;
	activeDoctorFullName?: string | null | undefined;
}

function defaultNormalizeXrayStudyType(value: string): XrayCbctReferralStudyType {
	const parsed = xrayCbctReferralStudyTypeSchema.safeParse(value);
	return parsed.success ? parsed.data : "rvg";
}

function defaultNormalizeXrayPriority(value: string): XrayCbctReferralPriority {
	const parsed = xrayCbctReferralPrioritySchema.safeParse(value);
	return parsed.success ? parsed.data : "routine";
}

function defaultNormalizeXrayPregnancyStatus(value: string): XrayCbctReferralPregnancyStatus {
	const parsed = xrayCbctReferralPregnancyStatusSchema.safeParse(value);
	return parsed.success ? parsed.data : "not_applicable";
}

export const XrayReferralFields: React.FC<XrayReferralFieldsProps> = React.memo(
	function XrayReferralFields({
		renderClinicalToothRowsEditor,
		inferredTreatmentArea,
		normalizedXrayStudyType = defaultNormalizeXrayStudyType,
		typedXrayStudyTypeOptions = [],
		normalizedXrayPriority = defaultNormalizeXrayPriority,
		normalizedXrayPregnancyStatus = defaultNormalizeXrayPregnancyStatus,
		typedXrayPregnancyStatusOptions = [],
		activeDoctorFullName,
	}) {
		const {
			xrayStudyType, setXrayStudyType,
			xrayArea, setXrayArea,
			xrayClinicalQuestion, setXrayClinicalQuestion,
			xrayIndication, setXrayIndication,
			xrayPriority, setXrayPriority,
			xrayPregnancyStatus, setXrayPregnancyStatus,
			xraySafetyNotes, setXraySafetyNotes,
			xrayIncludeDicomExport, setXrayIncludeDicomExport,
			xrayIncludeRadiologistReport, setXrayIncludeRadiologistReport,
			xrayRequestedBy, setXrayRequestedBy,
			xrayRecipientClinic, setXrayRecipientClinic,
			xrayDueDate, setXrayDueDate,
		} = useDocumentStore(useShallow((s) => ({ xrayStudyType: s.xrayStudyType, setXrayStudyType: s.setXrayStudyType, xrayArea: s.xrayArea, setXrayArea: s.setXrayArea, xrayClinicalQuestion: s.xrayClinicalQuestion, setXrayClinicalQuestion: s.setXrayClinicalQuestion, xrayIndication: s.xrayIndication, setXrayIndication: s.setXrayIndication, xrayPriority: s.xrayPriority, setXrayPriority: s.setXrayPriority, xrayPregnancyStatus: s.xrayPregnancyStatus, setXrayPregnancyStatus: s.setXrayPregnancyStatus, xraySafetyNotes: s.xraySafetyNotes, setXraySafetyNotes: s.setXraySafetyNotes, xrayIncludeDicomExport: s.xrayIncludeDicomExport, setXrayIncludeDicomExport: s.setXrayIncludeDicomExport, xrayIncludeRadiologistReport: s.xrayIncludeRadiologistReport, setXrayIncludeRadiologistReport: s.setXrayIncludeRadiologistReport, xrayRequestedBy: s.xrayRequestedBy, setXrayRequestedBy: s.setXrayRequestedBy, xrayRecipientClinic: s.xrayRecipientClinic, setXrayRecipientClinic: s.setXrayRecipientClinic, xrayDueDate: s.xrayDueDate, setXrayDueDate: s.setXrayDueDate })));

		return (
			<div className="document-payload-collapsed-content" style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
				{typeof renderClinicalToothRowsEditor === "function" ? renderClinicalToothRowsEditor() : null}
				<DenteSelect
					label="Вид исследования"
					options={typedXrayStudyTypeOptions}
					value={xrayStudyType}
					onChange={(value) => setXrayStudyType(normalizedXrayStudyType(value))}
				/>
				<DenteInput
					label="Область"
					value={xrayArea}
					onChange={(e) => setXrayArea(e.target.value)}
					placeholder={inferredTreatmentArea || "зуб / сегмент / челюсть"}
				/>
				<DenteTextarea
					label="Клинический вопрос"
					value={xrayClinicalQuestion}
					onChange={(e) => setXrayClinicalQuestion(e.target.value)}
					placeholder="что нужно подтвердить или исключить"
					rows={2}
				/>
				<DenteTextarea
					label="Показание"
					value={xrayIndication}
					onChange={(e) => setXrayIndication(e.target.value)}
					placeholder="эндодонтия / имплантация / хирургия / ортодонтия / контроль"
					rows={2}
				/>
				<div className="document-payload-row">
					<DenteSelect
						label="Срочность"
						options={[
							{ value: "routine", label: "Планово" },
							{ value: "urgent", label: "Срочно" },
						]}
						value={xrayPriority}
						onChange={(value) => setXrayPriority(normalizedXrayPriority(value))}
					/>
					<DenteSelect
						label="Беременность"
						options={typedXrayPregnancyStatusOptions}
						value={xrayPregnancyStatus}
						onChange={(value) => setXrayPregnancyStatus(normalizedXrayPregnancyStatus(value))}
					/>
				</div>
				<DenteTextarea
					label="Ограничения и защита"
					value={xraySafetyNotes}
					onChange={(e) => setXraySafetyNotes(e.target.value)}
					rows={2}
				/>
				<div className="document-payload-row">
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={xrayIncludeDicomExport}
						label="Нужны исходные файлы снимков"
						onCheckedChange={(checked) => setXrayIncludeDicomExport(checked)}
					/>
					<DenteCheckbox
						containerClassName="document-payload-checkbox"
						checked={xrayIncludeRadiologistReport}
						label="Нужен отчет рентгенолога"
						onCheckedChange={(checked) => setXrayIncludeRadiologistReport(checked)}
					/>
				</div>
				<DenteInput
					label="Назначил"
					value={xrayRequestedBy}
					onChange={(e) => setXrayRequestedBy(e.target.value)}
					placeholder={activeDoctorFullName ?? "лечащий врач"}
				/>
				<div className="document-payload-row">
					<DenteInput
						label="Куда направить"
						value={xrayRecipientClinic}
						onChange={(e) => setXrayRecipientClinic(e.target.value)}
						placeholder="свой кабинет / партнерский центр"
					/>
					<DenteInput
						label="Срок"
						value={xrayDueDate}
						onChange={(e) => setXrayDueDate(e.target.value)}
						placeholder="например: до имплантации"
					/>
				</div>
			</div>
		);
	},
);
