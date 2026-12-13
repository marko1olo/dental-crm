import React from "react";
import { DenteDateInput, DenteInput, DenteSelect } from "../../../ui";
import type { IdentityDocType, PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";
import { IDENTITY_DOCUMENT_TYPES } from "./constants";
import { ForeignIdentityDocumentFields } from "./ForeignIdentityDocumentFields";

function toIdentityDocType(value: string): IdentityDocType {
	switch (value) {
		case "passport_rf":
		case "birth_certificate":
		case "foreign_passport":
		case "residence_permit":
		case "other":
			return value;
		default:
			return "other";
	}
}

interface IdentityDocumentFieldsProps {
	patient?: PatientGeneralInfo | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	disabled?: boolean | undefined;
}

export const IdentityDocumentFields: React.FC<IdentityDocumentFieldsProps> = ({
	patient, onUpdatePatient, disabled = false,
}) => {
	return (
		<>
			<div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-[var(--glass-border)]">
				<span className="text-xs font-bold text-[var(--ink)]">
					Реквизиты документа, удостоверяющего личность:
				</span>
				<div className="flex items-center gap-1.5">
					<label htmlFor="select-doc-type-field" className="text-[11px] text-[var(--muted)] font-medium">
						Тип:
					</label>
					<DenteSelect
						id="select-doc-type-field"
						testId="select-doc-type"
						value={patient?.docType ?? "passport_rf"}
						onChange={(val) => onUpdatePatient?.("docType", toIdentityDocType(val))}
						disabled={disabled}
						options={IDENTITY_DOCUMENT_TYPES.map((dt) => ({
							value: dt.code,
							label: dt.labelRu,
						}))}
					/>
				</div>
			</div>

			{!patient?.docType || patient?.docType === "passport_rf" ? (
				<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
					<DenteInput
						label="Серия (4 цифры)"
						type="text" maxLength={4}
						className="text-xs font-mono"
						value={patient?.passportSeries ?? ""}
						onChange={(e) => onUpdatePatient?.("passportSeries", e.target.value.replace(/\D/g, "").slice(0, 4))}
						placeholder="45 10" disabled={disabled} data-testid="input-passport-series"
					/>
					<DenteInput
						label="Номер (6 цифр)"
						type="text" maxLength={6}
						className="text-xs font-mono"
						value={patient?.passportNumber ?? ""}
						onChange={(e) => onUpdatePatient?.("passportNumber", e.target.value.replace(/\D/g, "").slice(0, 6))}
						placeholder="123456" disabled={disabled} data-testid="input-passport-number"
					/>
					<DenteDateInput
						label="Дата выдачи"
						mode="date"
						value={patient?.passportIssuedDate ?? ""}
						onChange={(val) => onUpdatePatient?.("passportIssuedDate", val)}
						disabled={disabled} data-testid="input-passport-issued-date"
					/>
					<DenteInput
						label="Код подр. (XXX-XXX)"
						type="text" maxLength={7}
						className="text-xs font-mono"
						value={patient?.passportDepartmentCode ?? ""}
						onChange={(e) => {
							const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
							const formatted = digits.length > 3 ? `${digits.slice(0, 3)}-${digits.slice(3)}` : digits;
							onUpdatePatient?.("passportDepartmentCode", formatted);
						}}
						placeholder="770-001" disabled={disabled} data-testid="input-passport-department-code"
					/>
					<DenteInput
						label="Кем выдан"
						type="text"
						containerClassName="col-span-2"
						className="text-xs"
						value={patient?.passportIssuedBy ?? ""}
						onChange={(e) => onUpdatePatient?.("passportIssuedBy", e.target.value)}
						placeholder="Отделом УФМС России по гор. Москве..." disabled={disabled} data-testid="input-passport-issued-by"
					/>
				</div>
			) : (
				<ForeignIdentityDocumentFields
					patient={patient}
					onUpdatePatient={onUpdatePatient}
					disabled={disabled}
				/>
			)}
		</>
	);
};
