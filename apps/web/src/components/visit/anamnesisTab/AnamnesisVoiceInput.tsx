/**
 * apps/web/src/components/visit/anamnesisTab/AnamnesisVoiceInput.tsx
 *
 * Layer 2: Основные жалобы пациента у кресла и голосовой ввод примечаний врача (Мандат 8e).
 */

import React, { useId } from "react";
import { Check, Plus, Stethoscope } from "lucide-react";
import { SmartMicrophoneButton } from "../../SmartMicrophoneButton";
import { PATIENT_COMPLAINTS_LIST } from "./types";
import { AnamnesisBottomBar } from "./AnamnesisBottomBar";
import { DenteButton, DenteTextarea } from "../../ui";

export interface AnamnesisVoiceInputProps {
	readonly selectedComplaints: readonly string[];
	readonly toggleComplaint: (item: string) => void;
	readonly customNotes: string;
	readonly setCustomNotes: React.Dispatch<React.SetStateAction<string>>;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onApplyToDiary: () => void;
}

export const AnamnesisVoiceInput: React.FC<AnamnesisVoiceInputProps> = ({
	selectedComplaints,
	toggleComplaint,
	customNotes,
	setCustomNotes,
	onApplyPhysiologicalNorm,
	onApplyToDiary,
}) => {
	const customNotesId = useId();

	return (
		<>
			<div className="space-y-2.5">
				<label className="text-xs font-bold text-[var(--ink,#0f172a)] dark:text-slate-200 flex items-center gap-2 tracking-wide">
					<Stethoscope className="w-4 h-4 text-[var(--teal-text)]" />
					<span>4. Основные жалобы пациента у кресла</span>
				</label>
				<div className="flex flex-wrap gap-2">
					{PATIENT_COMPLAINTS_LIST.map((item) => {
						const isSelected = selectedComplaints.includes(item);
						return (
							<DenteButton
								key={item}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => toggleComplaint(item)}
								className={`anamnesis-chip ${isSelected ? "anamnesis-chip--active-teal" : ""}`}
								leftIcon={isSelected ? <Check className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" /> : <Plus className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />}
							>
								<span>{item}</span>
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<label htmlFor={customNotesId} className="text-xs font-bold text-[var(--muted,#64748b)] tracking-wide">
						Дополнительные примечания врача и постоянная терапия:
					</label>
					<div className="flex items-center">
						<SmartMicrophoneButton
							context="visit"
							sterileMode={false}
							className="p-1"
							onResult={(text) => setCustomNotes((prev) => (prev ? `${prev} ${text}` : text))}
						/>
					</div>
				</div>
				<DenteTextarea
					id={customNotesId}
					rows={3}
					value={customNotes}
					onChange={(e) => setCustomNotes(e.target.value)}
					placeholder="Индивидуальные особенности, перенесенные операции, реакция на анестезию, принимаемые препараты..."
					className="text-xs sm:text-sm resize-y"
					data-testid="anamnesis-custom-notes"
				/>
			</div>

			<AnamnesisBottomBar
				onApplyPhysiologicalNorm={onApplyPhysiologicalNorm}
				onApplyToDiary={onApplyToDiary}
			/>
		</>
	);
};
