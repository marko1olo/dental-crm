import React from "react";
import { DenteCheckbox, DenteInput } from "../../../ui/index.js";

interface RefusalSignFooterProps {
	refusalDoctorFullName: string;
	setRefusalDoctorFullName: (v: string) => void;
	activeDoctorFullName?: string | null | undefined;
	refusalConfirmedAt: string;
	setRefusalConfirmedAt: (v: string) => void;
	refusalConsequencesUnderstood: boolean;
	setRefusalConsequencesUnderstood: (v: boolean) => void;
	refusalSecondOpinionOffered: boolean;
	setRefusalSecondOpinionOffered: (v: boolean) => void;
	refusalEmergencyCareExplained: boolean;
	setRefusalEmergencyCareExplained: (v: boolean) => void;
}

export const RefusalSignFooter: React.FC<RefusalSignFooterProps> = ({
	refusalDoctorFullName,
	setRefusalDoctorFullName,
	activeDoctorFullName,
	refusalConfirmedAt,
	setRefusalConfirmedAt,
	refusalConsequencesUnderstood,
	setRefusalConsequencesUnderstood,
	refusalSecondOpinionOffered,
	setRefusalSecondOpinionOffered,
	refusalEmergencyCareExplained,
	setRefusalEmergencyCareExplained,
}) => (
	<>
		<div className="document-payload-row">
			<DenteInput
				label="Врач"
				value={refusalDoctorFullName}
				onChange={(e) => setRefusalDoctorFullName(e.target.value)}
				placeholder={activeDoctorFullName ?? "врач, проводивший разъяснение"}
			/>
			<DenteInput
				label="Дата подтверждения"
				value={refusalConfirmedAt}
				onChange={(e) => setRefusalConfirmedAt(e.target.value)}
			/>
		</div>
		<DenteCheckbox
			checked={refusalConsequencesUnderstood}
			onCheckedChange={setRefusalConsequencesUnderstood}
			label="Пациент понял последствия отказа"
			className="document-payload-checkbox"
		/>
		<DenteCheckbox
			checked={refusalSecondOpinionOffered}
			onCheckedChange={setRefusalSecondOpinionOffered}
			label="Пациенту предложено второе мнение или альтернатива"
			className="document-payload-checkbox"
		/>
		<DenteCheckbox
			checked={refusalEmergencyCareExplained}
			onCheckedChange={setRefusalEmergencyCareExplained}
			label="Пациенту объяснено, когда нужна экстренная помощь"
			className="document-payload-checkbox"
		/>
	</>
);
