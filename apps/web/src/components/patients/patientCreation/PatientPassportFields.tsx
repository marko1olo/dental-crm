import { ShieldCheck } from "lucide-react";
import React from "react";
import { FNS_IDENTITY_DOC_TYPES } from "@dental/shared";
import { DenteInput, DenteSelect } from "../../ui";
import {
	formatOmsPolicy,
	formatRussianPassport,
	formatSnils,
} from "../../../utils/inputSanitation";
import type { PatientPassportAddressStepProps } from "./types";

const CREATION_DOC_TYPE_OPTIONS = [
	{ value: "", label: "Не указан" },
	...FNS_IDENTITY_DOC_TYPES.map((dt) => ({ value: dt.code, label: dt.label })),
];

export type PatientPassportFieldsProps = Omit<
	PatientPassportAddressStepProps,
	"showDocFields" | "onToggleDocFields" | "fieldRequirements"
>;

export function PatientPassportFields({
	validationErrors,
	isMinorUnder14,
	snils,
	onSnilsChange,
	insurancePolicyNumber,
	onInsurancePolicyNumberChange,
	identityDocument,
	onIdentityDocumentChange,
	identityDocumentType,
	onIdentityDocumentTypeChange,
	registrationAddress,
	onRegistrationAddressChange,
}: PatientPassportFieldsProps) {
	const selectedDocType = identityDocumentType ?? "";
	const isRfPassport = selectedDocType === "21";
	const docMismatchHint =
		isRfPassport &&
		(identityDocument ?? "").trim().length > 0 &&
		!/^\d{4}\s\d{6}$/.test((identityDocument ?? "").trim())
			? "Для паспорта РФ нужны 4 цифры серии и 6 цифр номера."
			: undefined;
	const docLabel = (() => {
		if (selectedDocType === "03") return "Свидетельство о рождении";
		if (selectedDocType === "07") return "Военный билет";
		if (selectedDocType === "10") return "Паспорт иностранного гражданина";
		if (selectedDocType === "12") return "Вид на жительство";
		if (selectedDocType === "14") return "Временное удостоверение личности";
		if (selectedDocType === "91") return "Иной документ";
		if (selectedDocType === "21") return "Паспорт РФ";
		return isMinorUnder14 ? "Свидетельство о рождении или паспорт" : "Паспорт РФ или другой документ";
	})();
	const docPlaceholder = (() => {
		if (isRfPassport) return "Серия и номер 0000 000000";
		if (selectedDocType === "03") return "Серия и номер, например I-МЮ 123456";
		if (selectedDocType === "10") return "Номер иностранного паспорта";
		if (isMinorUnder14) return "Серия и номер свидетельства о рождении";
		return "Серия и номер документа";
	})();

	return (
		<div className="create-patient-grid-2 mt-2 gap-3" data-testid="patient-creation-docs-spoiler">
			<div className="create-patient-form-field">
				<label htmlFor="patient-create-snils" className="create-patient-label flex items-center gap-1">
					<ShieldCheck size={13} className="text-[var(--teal-text)]" />
					СНИЛС <span className="text-xs text-[var(--muted)] font-normal">(опция, для договора и вычета)</span>
				</label>
				<DenteInput
					id="patient-create-snils"
					data-testid="patient-creation-snils-input"
					inputMode="numeric"
					placeholder="000-000-000 00"
					value={snils || ""}
					onChange={(e) => onSnilsChange(formatSnils(e.target.value))}
					error={validationErrors.snils}
					hint="Не блокирует регистрацию. Требуется для электронной медкарты и справки для налогового вычета."
				/>
			</div>

			<div className="create-patient-form-field">
				<label htmlFor="patient-create-oms" className="create-patient-label">
					Полис ОМС / ДМС <span className="text-xs text-[var(--muted)] font-normal">(опция)</span>
				</label>
				<DenteInput
					id="patient-create-oms"
					data-testid="patient-creation-oms-input"
					placeholder="Номер полиса"
					value={insurancePolicyNumber || ""}
					onChange={(e) => onInsurancePolicyNumberChange(formatOmsPolicy(e.target.value))}
				/>
			</div>

			<div className="create-patient-form-field create-patient-full-width">
				<label htmlFor="patient-create-doc-type" className="create-patient-label">
					Вид документа <span className="text-xs text-[var(--muted)] font-normal">(опция, для договора и вычета)</span>
				</label>
				<DenteSelect
					id="patient-create-doc-type"
					testId="patient-creation-doc-type-select"
					value={selectedDocType}
					onChange={(val) => onIdentityDocumentTypeChange?.(val)}
					options={CREATION_DOC_TYPE_OPTIONS}
				/>
			</div>

			<div className="create-patient-form-field create-patient-full-width">
				<label htmlFor="patient-create-passport" className="create-patient-label">
					{docLabel}{" "}
					<span className="text-xs text-[var(--muted)] font-normal">(опция, для договора и вычета)</span>
				</label>
				<DenteInput
					id="patient-create-passport"
					data-testid="patient-creation-passport-input"
					placeholder={docPlaceholder}
					value={identityDocument || ""}
					onChange={(e) =>
						onIdentityDocumentChange(
							isRfPassport ? formatRussianPassport(e.target.value) : e.target.value,
						)
					}
					error={validationErrors.identityDocument}
					hint={docMismatchHint ?? "Можно внести позже при оформлении договора."}
				/>
			</div>

			<div className="create-patient-form-field create-patient-full-width">
				<label htmlFor="patient-create-address" className="create-patient-label">
					Адрес регистрации / проживания <span className="text-xs text-[var(--muted)] font-normal">(опция)</span>
				</label>
				<DenteInput
					id="patient-create-address"
					data-testid="patient-creation-address-input"
					placeholder="Город, улица, дом, квартира"
					value={registrationAddress || ""}
					onChange={(e) => onRegistrationAddressChange?.(e.target.value)}
					hint="Не блокирует регистрацию. Требуется для договора и справки в ФНС."
				/>
			</div>
		</div>
	);
}
