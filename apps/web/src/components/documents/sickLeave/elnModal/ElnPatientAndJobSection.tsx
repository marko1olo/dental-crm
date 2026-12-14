import React from "react";
import { UserCheck } from "lucide-react";
import { DenteDateInput, DenteInput, DenteSelect } from "../../../ui/index.js";
import type { ElnPatientAndJobSectionProps } from "./types";

export function ElnPatientAndJobSection({
	patientData,
	onPatientDataChange
}: ElnPatientAndJobSectionProps) {
	return (
		<div className="sick-leave-section">
			<h4 className="sick-leave-section-title">
				<UserCheck size={16} />
				Реквизиты пациента и работодателя
			</h4>
			<div className="sick-leave-grid-3">
				<div className="sick-leave-field">
					<DenteInput
						type="text"
						label="ФИО пациента"
						value={patientData.patientFio}
						onChange={(e) =>
							onPatientDataChange((prev) => ({ ...prev, patientFio: e.target.value }))
						}
					/>
				</div>
				<div className="sick-leave-field">
					<DenteInput
						type="text"
						label="СНИЛС (11 цифр)"
						value={patientData.patientSnils}
						onChange={(e) =>
							onPatientDataChange((prev) => ({ ...prev, patientSnils: e.target.value }))
						}
					/>
				</div>
				<div className="sick-leave-field">
					<DenteDateInput
						mode="date"
						label="Дата рождения"
						value={patientData.patientBirthDate}
						onChange={(val) =>
							onPatientDataChange((prev) => ({ ...prev, patientBirthDate: val }))
						}
					/>
				</div>
			</div>

			<div className="sick-leave-grid-2">
				<div className="sick-leave-field">
					<DenteInput
						type="text"
						label="Место работы (наименование организации)"
						value={patientData.employerName}
						onChange={(e) =>
							onPatientDataChange((prev) => ({ ...prev, employerName: e.target.value }))
						}
					/>
				</div>
				<div className="sick-leave-field">
					<DenteSelect
						label="Вид занятости"
						options={[
							{ value: "primary", label: "Основное место работы" },
							{ value: "secondary", label: "По совместительству" },
						]}
						value={patientData.isPrimaryWorkplace ? "primary" : "secondary"}
						onChange={(val) =>
							onPatientDataChange((prev) => ({
								...prev,
								isPrimaryWorkplace: val === "primary",
							}))
						}
					/>
				</div>
			</div>
		</div>
	);
}
