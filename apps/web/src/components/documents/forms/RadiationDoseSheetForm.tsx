import React, { useState, useMemo } from "react";
import { generateUuidV7 } from "@dental/shared";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { getCurrentClinicTaxYear, resolveClinicTimeZone } from "../ndflXml/fnsNdflXmlPresets";
import { DenteButton } from "../../ui/index.js";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import {
	calculateAnnualRadiationDose,
	type RadiationDoseSheetPayload,
	type PatientRadiationExposureRecord,
	type DentalRadiologyStudyType,
	DEFAULT_EFFECTIVE_DOSES_MSV,
} from "@dental/shared";
import { RadiationDoseTable } from "./radiationDose/RadiationDoseTable";
import { isPlainRecord } from "../../../utils/typeGuards";

export interface RadiationDoseSheetFormProps {
	initialPayload?: Partial<RadiationDoseSheetPayload>;
	onChange?: (payload: RadiationDoseSheetPayload) => void;
	disabled?: boolean;
}

function isExposureRecord(value: unknown): value is PatientRadiationExposureRecord {
	return (
		isPlainRecord(value) &&
		typeof value["id"] === "string" &&
		typeof value["studyDate"] === "string" &&
		typeof value["studyType"] === "string"
	);
}

export const RadiationDoseSheetForm: React.FC<RadiationDoseSheetFormProps> = React.memo(
	function RadiationDoseSheetForm({ initialPayload, onChange, disabled }) {
		const clinicTimezone = useAppStore(
			(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
		);
		const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
		const rawPayload = initialPayload;
		const summaryAnnualDose = isPlainRecord(rawPayload) && isPlainRecord(rawPayload["summaryAnnualDose"])
			? rawPayload["summaryAnnualDose"]
			: undefined;
		const summaryYear = typeof summaryAnnualDose?.["currentYear"] === "number" ? summaryAnnualDose["currentYear"] : undefined;
		const initialExposureRecords =
			isPlainRecord(rawPayload) && Array.isArray(rawPayload["exposureRecords"])
				? rawPayload["exposureRecords"].filter(isExposureRecord)
				: undefined;

		const [currentYear, setCurrentYear] = useState<number>(
			summaryYear ?? rawPayload?.reportingYear ?? getCurrentClinicTaxYear(resolvedClinicTz),
		);

		const [records, setRecords] = useState<PatientRadiationExposureRecord[]>(() => {
			return initialExposureRecords ?? rawPayload?.exposureEntries ?? [];
		});

		const doseAssessment = useMemo(() => {
			return calculateAnnualRadiationDose(records, currentYear);
		}, [records, currentYear]);

		const emitChange = (newRecords: PatientRadiationExposureRecord[], year: number) => {
			if (!onChange) return;
			const assessment = calculateAnnualRadiationDose(newRecords, year);
			onChange({
				formNumber: "Лист дозовых нагрузок",
				clinicLegalName: rawPayload?.clinicLegalName || "Стоматологическая клиника",
				clinicAddress: rawPayload?.clinicAddress,
				clinicOgrn: rawPayload?.clinicOgrn,
				clinicLicenseNumber: rawPayload?.clinicLicenseNumber,
				patientFullName: rawPayload?.patientFullName || "Пациент",
				patientBirthDate: rawPayload?.patientBirthDate || "1990-01-01",
				patientSex: rawPayload?.patientSex || "male",
				medicalCardNumber: rawPayload?.medicalCardNumber || "Медкарта",
				reportingYear: year,
				exposureEntries: newRecords,
				annualSummary: {
					totalDoseYearMsv: assessment.totalDoseYearMsv,
					totalDoseYearMicrosieverts: assessment.totalDoseYearMicrosieverts,
					safetyZone: assessment.safetyZone,
					safetyZoneLabel: assessment.safetyZoneLabel,
					safetyRecommendation: assessment.safetyRecommendation,
				},
				responsibleOfficerFullName: rawPayload?.responsibleOfficerFullName || "Врач-рентгенолог",
			});
		};

		const addStudyRow = (studyType: DentalRadiologyStudyType) => {
			const standardDose = DEFAULT_EFFECTIVE_DOSES_MSV[studyType] ?? 0.003;
			const newEntry: PatientRadiationExposureRecord = {
				id: generateUuidV7(),
				studyDate: getClinicTodayYmd(resolvedClinicTz),
				studyType,
				anatomicalArea: "Зона обследования",
				apparatusModel: "Рентгеновский аппарат",
				tubeVoltageKv: 70,
				tubeCurrentMa: 8,
				exposureTimeSeconds: 0.1,
				effectiveDoseMsv: standardDose,
				effectiveDoseMicrosieverts: standardDose * 1000,
				radiologistFullName: "Врач клиники",
				notes: null,
			};
			const nextRecords = [...records, newEntry];
			setRecords(nextRecords);
			emitChange(nextRecords, currentYear);
		};

		return (
			<div className="document-form-container radiation-dose-sheet-wrapper">
				<DocumentPayloadCard
					title="Учёт рентгенологических исследований"
					description="Регистрация параметров экспозиции и дозиметрии"
				>
					<div className="p-3 mb-4 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--muted)]">
						<div className="flex items-center justify-between flex-wrap gap-3">
							<span>Отчётный период: <strong className="text-[var(--ink)]">{currentYear} год</strong></span>
							<span>Всего исследований: <strong className="text-[var(--ink)]">{records.length}</strong></span>
							<span>Суммарная расчётная доза: <strong className="text-[var(--ink)]">{doseAssessment.totalDoseMsv.toFixed(4)} мЗв</strong></span>
						</div>
					</div>

					<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
						<h4 style={{ margin: 0 }}>История рентгенологических исследований ({records.length})</h4>
						<div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
							<DenteButton type="button" variant="secondary" size="sm" onClick={() => addStudyRow("intraoral_radiovisiography")}>
								+ Визиография
							</DenteButton>
							<DenteButton type="button" variant="secondary" size="sm" onClick={() => addStudyRow("optg_digital_panoramic")}>
								+ ОПТГ
							</DenteButton>
							<DenteButton type="button" variant="secondary" size="sm" onClick={() => addStudyRow("cbct_segment_5x5")}>
								+ КЛКТ 5x5
							</DenteButton>
							<DenteButton type="button" variant="secondary" size="sm" onClick={() => addStudyRow("cbct_jaw_8x8")}>
								+ КЛКТ 8x8
							</DenteButton>
						</div>
					</div>

					<RadiationDoseTable records={records} />
				</DocumentPayloadCard>
			</div>
		);
	},
);
