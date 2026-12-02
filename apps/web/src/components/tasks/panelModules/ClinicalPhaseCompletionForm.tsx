import React from "react";
import { PHASE_OPTIONS } from "../clinicalTasksPresets";
import type { ClinicalPhaseCode, CustomTaskType } from "../clinicalTasksTypes";
import { DenteButton } from "../../ui";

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
			<label className="ops-label text-sm font-medium text-[var(--ink)] block" htmlFor="clinical-tasks-notes">
				Комментарий к передаче (необязательно)
			</label>
			<textarea
				id="clinical-tasks-notes"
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
