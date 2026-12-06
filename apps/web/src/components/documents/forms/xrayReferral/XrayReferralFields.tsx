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
				<label>
					Вид исследования
					<select value={xrayStudyType} onChange={(e) => setXrayStudyType(normalizedXrayStudyType(e.target.value))}>
						{typedXrayStudyTypeOptions.map((o) => (
							<option key={o.value} value={o.value}>{o.label}</option>
						))}
					</select>
				</label>
				<label>
					Область
					<input value={xrayArea} onChange={(e) => setXrayArea(e.target.value)} placeholder={inferredTreatmentArea || "зуб / сегмент / челюсть"} />
				</label>
				<label>
					Клинический вопрос
					<textarea value={xrayClinicalQuestion} onChange={(e) => setXrayClinicalQuestion(e.target.value)} placeholder="что нужно подтвердить или исключить" rows={2} />
				</label>
				<label>
					Показание
					<textarea value={xrayIndication} onChange={(e) => setXrayIndication(e.target.value)} placeholder="эндодонтия / имплантация / хирургия / ортодонтия / контроль" rows={2} />
				</label>
				<div className="document-payload-row">
					<label>
						Срочность
						<select value={xrayPriority} onChange={(e) => setXrayPriority(normalizedXrayPriority(e.target.value))}>
							<option value="routine">Планово</option>
							<option value="urgent">Срочно</option>
						</select>
					</label>
					<label>
						Беременность
						<select value={xrayPregnancyStatus} onChange={(e) => setXrayPregnancyStatus(normalizedXrayPregnancyStatus(e.target.value))}>
							{typedXrayPregnancyStatusOptions.map((o) => (
								<option key={o.value} value={o.value}>{o.label}</option>
							))}
						</select>
					</label>
				</div>
				<label>
					Ограничения и защита
					<textarea value={xraySafetyNotes} onChange={(e) => setXraySafetyNotes(e.target.value)} rows={2} />
				</label>
				<div className="document-payload-row">
					<label className="document-payload-checkbox">
						<input checked={xrayIncludeDicomExport} type="checkbox" onChange={(e) => setXrayIncludeDicomExport(e.target.checked)} />
						Нужны исходные файлы снимков
					</label>
					<label className="document-payload-checkbox">
						<input checked={xrayIncludeRadiologistReport} type="checkbox" onChange={(e) => setXrayIncludeRadiologistReport(e.target.checked)} />
						Нужен отчет рентгенолога
					</label>
				</div>
				<label>
					Назначил
					<input value={xrayRequestedBy} onChange={(e) => setXrayRequestedBy(e.target.value)} placeholder={activeDoctorFullName ?? "лечащий врач"} />
				</label>
				<div className="document-payload-row">
					<label>
						Куда направить
						<input value={xrayRecipientClinic} onChange={(e) => setXrayRecipientClinic(e.target.value)} placeholder="свой кабинет / партнерский центр" />
					</label>
					<label>
						Срок
						<input value={xrayDueDate} onChange={(e) => setXrayDueDate(e.target.value)} placeholder="например: до имплантации" />
					</label>
				</div>
			</div>
		);
	},
);
