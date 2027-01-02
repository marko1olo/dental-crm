import React, { type ChangeEvent } from "react";
import { FNS_IDENTITY_DOC_TYPES } from "@dental/shared";
import {
	formatOmsPolicy,
	formatRussianPassport,
	formatSnils,
	formatTaxpayerInn,
} from "../../utils/inputSanitation";
import { DenteInput, DenteSelect } from "../ui";
import type { PatientAdministrativeProfileDraft } from "./patientsViewModules";

type TextFieldChangeEvent = ChangeEvent<HTMLInputElement | HTMLTextAreaElement>;

const IDENTITY_DOC_TYPE_OPTIONS = [
	{ value: "", label: "Не указан" },
	...FNS_IDENTITY_DOC_TYPES.map((dt) => ({ value: dt.code, label: dt.label })),
];

interface PatientIdentityFieldsProps {
	draft: PatientAdministrativeProfileDraft;
	updateDraft: (field: keyof PatientAdministrativeProfileDraft, value: string | number[]) => void;
}

export const PatientIdentityFields: React.FC<PatientIdentityFieldsProps> = ({
	draft,
	updateDraft,
}) => {
	const selectedDocType = draft.identityDocumentType ?? "";
	const isRfPassport = selectedDocType === "21";

	return (
	<>
		<label>
			Вид документа
			<DenteSelect
				value={selectedDocType}
				onChange={(val) => {
					const prevType = selectedDocType;
					updateDraft("identityDocumentType", val);
					if (prevType === "21" && val !== "21") {
						return;
					}
					if (val === "21" && draft.identityDocument) {
						const digits = draft.identityDocument.replace(/\D/g, "");
						if (digits.length === 10) {
							updateDraft("identityDocument", formatRussianPassport(draft.identityDocument));
						}
					}
				}}
				options={IDENTITY_DOC_TYPE_OPTIONS}
				testId="select-patient-admin-doc-type"
			/>
		</label>
		<label>
			Серия и номер документа
			<DenteInput
				autoComplete="off"
				value={draft.identityDocument}
				onChange={(e: TextFieldChangeEvent) =>
					updateDraft(
						"identityDocument",
						isRfPassport ? formatRussianPassport(e.target.value) : e.target.value,
					)
				}
				placeholder={isRfPassport ? "0000 000000" : "Серия и номер документа"}
				hint={
					isRfPassport && draft.identityDocument.trim().length > 0 && !/^\d{4}\s\d{6}$/.test(draft.identityDocument.trim())
						? "Для паспорта РФ нужны 4 цифры серии и 6 цифр номера."
						: undefined
				}
				data-testid="input-patient-admin-identity-doc"
			/>
		</label>
		<label>
			ИНН пациента
			<DenteInput
				inputMode="numeric"
				autoComplete="off"
				pattern="[0-9]*"
				value={draft.taxpayerInn}
				onChange={(e: TextFieldChangeEvent) => updateDraft("taxpayerInn", formatTaxpayerInn(e.target.value))}
				placeholder="10 или 12 цифр (необязательно)"
				data-testid="input-patient-admin-inn"
			/>
		</label>
		<label>
			Полис ДМС / ОМС
			<DenteInput
				autoComplete="off"
				value={draft.insurancePolicyNumber}
				onChange={(e: TextFieldChangeEvent) => updateDraft("insurancePolicyNumber", formatOmsPolicy(e.target.value))}
				placeholder="Номер полиса"
			/>
		</label>
		<label>
			СНИЛС
			<DenteInput
				inputMode="numeric"
				autoComplete="off"
				pattern="[0-9 -]*"
				value={draft.snils}
				onChange={(e: TextFieldChangeEvent) => updateDraft("snils", formatSnils(e.target.value))}
				placeholder="000-000-000 00"
			/>
		</label>
		<label>
			Адрес регистрации
			<DenteInput
				autoComplete="street-address"
				value={draft.registrationAddress}
				onChange={(e: TextFieldChangeEvent) => updateDraft("registrationAddress", e.target.value)}
				placeholder="Индекс, город, улица, дом"
			/>
		</label>
		<label>
			Адрес проживания
			<DenteInput
				autoComplete="street-address"
				value={draft.residentialAddress}
				onChange={(e: TextFieldChangeEvent) => updateDraft("residentialAddress", e.target.value)}
				placeholder="Если отличается"
			/>
		</label>
	</>
	);
};
