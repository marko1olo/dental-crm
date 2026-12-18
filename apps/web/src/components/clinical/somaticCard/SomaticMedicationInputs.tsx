import React, { useId } from "react";
import type { PatientClinicalSafetyProfile } from "../../patients/safetyMath";
import { DenteInput } from "../../ui";

export interface SomaticMedicationInputsProps {
	readonly profile: PatientClinicalSafetyProfile;
	readonly setProfile: React.Dispatch<React.SetStateAction<PatientClinicalSafetyProfile>>;
}

export const SomaticMedicationInputs: React.FC<SomaticMedicationInputsProps> = ({
	profile,
	setProfile,
}) => {
	const anticoagulantInputId = useId();
	const bisphosphonateInputId = useId();

	if (!profile.takesAnticoagulants && !profile.takesBisphosphonates) {
		return null;
	}

	return (
		<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
			{profile.takesAnticoagulants && (
				<div className="flex flex-col gap-1">
					<label
						htmlFor={anticoagulantInputId}
						className="text-xs font-medium text-[var(--ink)]"
					>
						Препарат антикоагулянта и МНО (INR):
					</label>
					<DenteInput
						id={anticoagulantInputId}
						type="text"
						value={profile.anticoagulantName || ""}
						onChange={(e) =>
							setProfile((prev) => ({ ...prev, anticoagulantName: e.target.value }))
						}
						placeholder="Варфарин (МНО 2.1), Ксарелто 20 мг..."
						containerClassName="min-w-0"
					/>
				</div>
			)}
			{profile.takesBisphosphonates && (
				<div className="flex flex-col gap-1">
					<label
						htmlFor={bisphosphonateInputId}
						className="text-xs font-medium text-[var(--ink)]"
					>
						Препарат бисфосфонатов (MRONJ):
					</label>
					<DenteInput
						id={bisphosphonateInputId}
						type="text"
						value={profile.bisphosphonateName || ""}
						onChange={(e) =>
							setProfile((prev) => ({ ...prev, bisphosphonateName: e.target.value }))
						}
						placeholder="Акласта 5 мг, Пролиа, Фосамакс..."
						containerClassName="min-w-0"
					/>
				</div>
			)}
		</div>
	);
};
