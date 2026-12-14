import React from "react";
import { CheckCircle2 } from "lucide-react";
import { DenteDateInput, DenteSelect } from "../../../ui/index.js";
import {
	SICK_LEAVE_CLOSING_CODES,
	REGIME_VIOLATION_CODES,
} from "../sickLeaveElnPresets";
import { isRecordKey } from "../../../../utils/typeGuards";
import type { SickLeaveFormState } from "../sickLeaveElnEngine";

interface Props {
	formState: SickLeaveFormState;
	setFormState: React.Dispatch<React.SetStateAction<SickLeaveFormState>>;
}

export function ClosingStatusFields({ formState, setFormState }: Props) {
	const closingOptions = Object.values(SICK_LEAVE_CLOSING_CODES).map((c) => ({
		value: c.code,
		label: c.titleRu,
	}));
	const violationOptions = [
		{ value: "", label: "Без нарушений" },
		...Object.values(REGIME_VIOLATION_CODES).map((v) => ({
			value: v.code,
			label: v.titleRu,
		})),
	];

	return (
		<div className="sick-leave-section">
			<h4 className="sick-leave-section-title">
				<CheckCircle2 size={16} />
				Закрытие листка и выход на работу
			</h4>
			<div className="sick-leave-grid-3">
				<div className="sick-leave-field">
					<DenteSelect
						label="Итоговый статус"
						options={closingOptions}
						value={formState.closingCode}
						onChange={(val) => {
							if (isRecordKey(val, SICK_LEAVE_CLOSING_CODES)) {
								setFormState((prev) => ({
									...prev,
									closingCode: val,
								}));
							}
						}}
					/>
				</div>

				{formState.closingCode === "31" && (
					<div className="sick-leave-field">
						<DenteDateInput
							mode="date"
							label="Приступить к работе с"
							value={formState.workResumeDate || ""}
							onChange={(val) =>
								setFormState((prev) => ({ ...prev, workResumeDate: val }))
							}
						/>
					</div>
				)}

				<div className="sick-leave-field">
					<DenteSelect
						label="Отметка о нарушении режима"
						options={violationOptions}
						value={formState.violationCode || ""}
						onChange={(val) => {
							setFormState((prev) => ({
								...prev,
								violationCode: val && isRecordKey(val, REGIME_VIOLATION_CODES) ? val : undefined,
							}));
						}}
					/>
				</div>
			</div>
		</div>
	);
}
