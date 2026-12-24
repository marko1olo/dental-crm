import React from "react";
import { PHASE_OPTIONS } from "../clinicalTasksPresets";
import type { ClinicalPhaseCode, CustomTaskType } from "../clinicalTasksTypes";
import { DenteButton, DenteTextarea } from "../../ui";

export interface ClinicalPhaseCompletionFormProps {
	readonly notes: string;
	readonly onNotesChange: (notes: string) => void;
	readonly submittingPhase: ClinicalPhaseCode | null;
	readonly onCompletePhase: (code: ClinicalPhaseCode) => void;
	readonly customTaskTypes: readonly CustomTaskType[] | null;
}

export const ClinicalPhaseCompletionForm: React.FC<ClinicalPhaseCompletionFormProps> = ({
	notes,
	onNotesChange,
	submittingPhase,
	onCompletePhase,
	customTaskTypes,
}) => {
	return (
		<div className="ops-form flex flex-col gap-1.5 mb-4">
			<DenteTextarea
				id="clinical-tasks-notes"
				label="Комментарий к передаче (необязательно)"
				className="ops-textarea w-full"
				rows={2}
				value={notes}
				onChange={(event) => onNotesChange(event.target.value)}
				placeholder="Например: зубы 16 и 17 готовы к препарированию под коронки"
			/>
			<div className="flex flex-wrap gap-2 mt-2">
				{PHASE_OPTIONS.map((option) => (
					<DenteButton
						key={option.code}
						variant="secondary"
						size="md"
						multiline
						className="max-sm:w-full max-sm:justify-start text-left !h-auto py-2"
						title={option.hint}
						loading={submittingPhase === option.code}
						onClick={() => void onCompletePhase(option.code)}
					>
						{submittingPhase === option.code ? "Записываю…" : option.buttonLabel}
					</DenteButton>
				))}
				{customTaskTypes?.map((type) => (
					<DenteButton
						key={type.typeCode}
						variant="secondary"
						size="md"
						multiline
						className="max-sm:w-full max-sm:justify-start text-left !h-auto py-2"
						title={type.typeLabel}
						loading={submittingPhase === type.typeCode}
						style={{ borderColor: type.colorHex, color: type.colorHex }}
						onClick={() => void onCompletePhase(type.typeCode as ClinicalPhaseCode)}
					>
						{submittingPhase === type.typeCode ? "Записываю…" : type.typeLabel}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
