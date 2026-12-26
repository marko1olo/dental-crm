import React from "react";
import { DenteButton, DenteInput, DenteSelect } from "../../../ui";
import { STATUTORY_DIARY_TEMPLATES } from "../diaryTemplateTags";

interface DoctorDiaryPlaygroundBarProps {
	testTooth: string;
	onToothChange: (t: string) => void;
	testDiagnosis: string;
	onDiagnosisChange: (d: string) => void;
	activeSpecialtyFilter: string;
	onSpecialtyFilterChange: (s: string) => void;
}

const PRESET_TEETH = ["16", "21", "36", "47", "55"] as const;

export function DoctorDiaryPlaygroundBar({
	testTooth,
	onToothChange,
	testDiagnosis,
	onDiagnosisChange,
	activeSpecialtyFilter,
	onSpecialtyFilterChange,
}: DoctorDiaryPlaygroundBarProps) {
	return (
		<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] grid grid-cols-1 sm:grid-cols-3 gap-3">
			<div>
				<label className="text-xs font-bold text-[var(--ink)] block mb-1.5">
					Пример зуба
				</label>
				<div className="flex flex-wrap items-center gap-2">
					{PRESET_TEETH.map((t) => (
						<DenteButton
							key={t}
							type="button"
							size="sm"
							variant="secondary"
							aria-pressed={testTooth === t}
							onClick={() => onToothChange(t)}
							className={`shrink-0 min-w-[44px] font-bold ${
								testTooth === t
									? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] ring-1 ring-[var(--primary)]/30"
									: ""
							}`}
						>
							{t}
						</DenteButton>
					))}
				</div>
			</div>

			<div>
				<DenteInput
					label="Пример диагноза"
					type="text"
					value={testDiagnosis}
					onChange={(e) => onDiagnosisChange(e.target.value)}
					placeholder="K02.1 Кариес дентина"
				/>
			</div>

			<div>
				<DenteSelect
					label="Направление"
					value={activeSpecialtyFilter}
					onChange={onSpecialtyFilterChange}
					options={[
						{
							value: "all",
							label: `Все направления (${STATUTORY_DIARY_TEMPLATES.length})`,
						},
						{ value: "therapist", label: "Терапия" },
						{ value: "surgeon", label: "Хирургия-имплантология" },
						{ value: "orthopedist", label: "Ортопедия" },
						{ value: "orthodontist", label: "Ортодонтия" },
						{ value: "periodontist", label: "Пародонтология" },
						{ value: "pediatric", label: "Детство" },
					]}
				/>
			</div>
		</div>
	);
}
