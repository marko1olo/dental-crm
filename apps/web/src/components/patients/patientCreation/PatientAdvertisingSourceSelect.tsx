import { Megaphone } from "lucide-react";
import React from "react";
import { DenteSelect } from "../../ui";
import { DENTAL_ADVERTISING_SOURCES } from "../patientFieldRequirementsConfig";

export interface PatientAdvertisingSourceSelectProps {
	readonly advertisingSource: string;
	readonly onAdvertisingSourceChange: (source: string) => void;
	readonly requireAdvertisingSource?: boolean | undefined;
	readonly error?: string | undefined;
}

export function PatientAdvertisingSourceSelect({
	advertisingSource,
	onAdvertisingSourceChange,
	requireAdvertisingSource,
	error,
}: PatientAdvertisingSourceSelectProps) {
	return (
		<div className="create-patient-form-field mt-2">
			<label htmlFor="patient-create-advertising-source" className="create-patient-label flex items-center justify-between">
				<span className="inline-flex items-center gap-1.5">
					<Megaphone size={14} className="text-[var(--teal-text)]" />
					Рекламный источник{" "}
					{requireAdvertisingSource ? (
						<span className="text-rose-500 font-bold">*</span>
					) : (
						<span className="text-xs text-[var(--muted)] font-normal">(для аналитики)</span>
					)}
				</span>
				{requireAdvertisingSource && (
					<span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
						Обязательно по настройке клиники
					</span>
				)}
			</label>
			<DenteSelect
				id="patient-create-advertising-source"
				testId="patient-create-advertising-source-select"
				value={advertisingSource}
				onChange={onAdvertisingSourceChange}
				error={error}
				options={[
					{ value: "", label: "— Выберите источник обращения —" },
					...DENTAL_ADVERTISING_SOURCES.map((s) => ({
						value: s.key,
						label: s.label,
						description: s.category,
					})),
				]}
			/>
		</div>
	);
}
