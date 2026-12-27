import { formatDateRu } from "@dental/shared";
import React from "react";
import { DenteDateInput, DenteInput, DenteTextarea } from "../../../ui/index.js";

interface MinorConsentChildFieldsProps {
	childFullName: string;
	setChildFullName: (v: string) => void;
	childFullNamePlaceholder: string;
	childBirthDate: string;
	setChildBirthDate: (v: string) => void;
	childBirthDatePlaceholder: string;
	interventionScope: string;
	setInterventionScope: (v: string) => void;
	interventionPlaceholder: string;
	diagnosisOrIndication: string;
	setDiagnosisOrIndication: (v: string) => void;
	diagnosisPlaceholder: string;
	risks: string;
	setRisks: (v: string) => void;
	alternatives: string;
	setAlternatives: (v: string) => void;
	doctorFullName: string;
	setDoctorFullName: (v: string) => void;
	doctorPlaceholder: string;
	signedAt: string;
	setSignedAt: (v: string) => void;
}

export const MinorConsentChildFields: React.FC<MinorConsentChildFieldsProps> = ({
	childFullName, setChildFullName, childFullNamePlaceholder,
	childBirthDate, setChildBirthDate, childBirthDatePlaceholder,
	interventionScope, setInterventionScope, interventionPlaceholder,
	diagnosisOrIndication, setDiagnosisOrIndication, diagnosisPlaceholder,
	risks, setRisks, alternatives, setAlternatives,
	doctorFullName, setDoctorFullName, doctorPlaceholder,
	signedAt, setSignedAt,
}) => {
	const rawBirth = childBirthDate.trim();
	const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(rawBirth);
	const normalizedBirthDate = /^\d{4}-\d{2}-\d{2}$/.test(rawBirth)
		? rawBirth
		: ruMatch
			? `${ruMatch[3]}-${ruMatch[2]}-${ruMatch[1]}`
			: "";
	const placeholderFormatted =
		childBirthDatePlaceholder && childBirthDatePlaceholder !== "ДД.ММ.ГГГГ"
			? formatDateRu(childBirthDatePlaceholder)
			: "—";

	return (
		<>
			<div className="document-payload-row">
				<DenteInput
					label="Пациент (ребенок)"
					value={childFullName}
					onChange={(e) => setChildFullName(e.target.value)}
					placeholder={childFullNamePlaceholder}
				/>
				<DenteDateInput
					mode="date"
					label="Дата рождения ребенка"
					value={normalizedBirthDate}
					onChange={setChildBirthDate}
					hint={
						childBirthDatePlaceholder && childBirthDatePlaceholder !== "ДД.ММ.ГГГГ"
							? `Из карты: ${placeholderFormatted !== "—" ? placeholderFormatted : childBirthDatePlaceholder}`
							: undefined
					}
				/>
			</div>
		<DenteTextarea
			label="Объем вмешательства"
			value={interventionScope}
			onChange={(e) => setInterventionScope(e.target.value)}
			placeholder={interventionPlaceholder}
			rows={2}
		/>
		<DenteTextarea
			label="Диагноз или клиническое показание"
			value={diagnosisOrIndication}
			onChange={(e) => setDiagnosisOrIndication(e.target.value)}
			placeholder={diagnosisPlaceholder}
			rows={2}
		/>
		<DenteTextarea
			label="Разъясненные риски и особенности детского возраста"
			value={risks}
			onChange={(e) => setRisks(e.target.value)}
			rows={3}
		/>
		<DenteTextarea
			label="Альтернативы лечения"
			value={alternatives}
			onChange={(e) => setAlternatives(e.target.value)}
			rows={2}
		/>
		<div className="document-payload-row">
			<DenteInput
				label="Лечащий врач"
				value={doctorFullName}
				onChange={(e) => setDoctorFullName(e.target.value)}
				placeholder={doctorPlaceholder}
			/>
			<DenteInput
				label="Дата и время оформления"
				value={signedAt}
				onChange={(e) => setSignedAt(e.target.value)}
			/>
		</div>
		</>
	);
};
