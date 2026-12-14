/**
 * forms/procedureConsent/ProcedureConsentCheckboxes.tsx
 * Statutory confirmation checkboxes for procedure consent (Mandate 8b <= 120 lines)
 */

import React from "react";
import { DenteCheckbox } from "../../../ui/index.js";

interface ProcedureConsentCheckboxesProps {
	localFormAttached: boolean;
	setLocalFormAttached: (val: boolean) => void;
	questionsAnswered: boolean;
	setQuestionsAnswered: (val: boolean) => void;
	exactProcedureConfirmed: boolean;
	setExactProcedureConfirmed: (val: boolean) => void;
	risksUnderstood: boolean;
	setRisksUnderstood: (val: boolean) => void;
}

export const ProcedureConsentCheckboxes: React.FC<ProcedureConsentCheckboxesProps> = React.memo(
	function ProcedureConsentCheckboxes(props) {
		const {
			localFormAttached,
			setLocalFormAttached,
			questionsAnswered,
			setQuestionsAnswered,
			exactProcedureConfirmed,
			setExactProcedureConfirmed,
			risksUnderstood,
			setRisksUnderstood,
		} = props;

		return (
			<>
				<DenteCheckbox
					checked={localFormAttached}
					onCheckedChange={setLocalFormAttached}
					label="Локальная форма клиники приложена или включена в пакет"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={questionsAnswered}
					onCheckedChange={setQuestionsAnswered}
					label="Пациент получил ответы на вопросы по процедуре"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={exactProcedureConfirmed}
					onCheckedChange={setExactProcedureConfirmed}
					label="Конкретная процедура, зона и объем названы пациенту"
					className="document-payload-checkbox"
				/>
				<DenteCheckbox
					checked={risksUnderstood}
					onCheckedChange={setRisksUnderstood}
					label="Пациент понял процедурные риски и ограничения"
					className="document-payload-checkbox"
				/>
			</>
		);
	},
);
