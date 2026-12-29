import React from "react";
import { Stethoscope } from "lucide-react";
import { DenteInput, DenteSelect, DenteTextarea } from "../../../ui/index.js";
import { INCAPACITY_REASON_CODES } from "../sickLeaveElnPresets";
import { isRecordKey } from "../../../../utils/typeGuards";
import type { SickLeaveFormState } from "../sickLeaveElnEngine";

interface Props {
	formState: SickLeaveFormState;
	setFormState: React.Dispatch<React.SetStateAction<SickLeaveFormState>>;
}

export function DiagnosisParametersFields({ formState, setFormState }: Props) {
	const reasonOptions = Object.values(INCAPACITY_REASON_CODES).map((r) => ({
		value: r.code,
		label: r.titleRu,
	}));

	return (
		<div className="sick-leave-section">
			<h4 className="sick-leave-section-title">
				<Stethoscope size={16} />
				Клинические параметры освобождения от работы
			</h4>
			<div className="sick-leave-grid-3">
				<div className="sick-leave-field">
					<DenteSelect
						label="Причина нетрудоспособности"
						options={reasonOptions}
						value={formState.reasonCode}
						onChange={(val) => {
							if (isRecordKey(val, INCAPACITY_REASON_CODES)) {
								setFormState((prev) => ({
									...prev,
									reasonCode: val,
								}));
							}
						}}
					/>
				</div>

				<div className="sick-leave-field">
					<DenteSelect
						label="Режим лечения"
						options={[{ value: "ambulatory", label: "01 - Амбулаторный" }]}
						value={formState.regimeType}
						onChange={(val) => {
							if (val === "ambulatory") {
								setFormState((prev) => ({
									...prev,
									regimeType: "ambulatory",
								}));
							}
						}}
					/>
				</div>

				<div className="sick-leave-field">
					<DenteInput
						type="text"
						label="Код МКБ-10"
						value={formState.icd10Code}
						placeholder="K10.2"
						onChange={(e) =>
							setFormState((prev) => ({ ...prev, icd10Code: e.target.value }))
						}
					/>
				</div>
			</div>

			<div className="sick-leave-field">
				<DenteTextarea
					label="Клиническое описание диагноза"
					value={formState.diagnosisText}
					placeholder="Например: острый гнойный периостит нижней челюсти"
					onChange={(e) =>
						setFormState((prev) => ({ ...prev, diagnosisText: e.target.value }))
					}
					rows={2}
				/>
			</div>
		</div>
	);
}
