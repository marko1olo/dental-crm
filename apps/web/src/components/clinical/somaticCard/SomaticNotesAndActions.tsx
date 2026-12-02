import { FileText, RotateCcw, Save } from "lucide-react";
import React, { useId } from "react";
import type { PatientClinicalSafetyProfile } from "../../patients/safetyMath";
import { DenteButton } from "../../ui";

export interface SomaticNotesAndActionsProps {
	readonly isCompact?: boolean;
	readonly profile: PatientClinicalSafetyProfile;
	readonly setProfile: React.Dispatch<React.SetStateAction<PatientClinicalSafetyProfile>>;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly onSyncToDiary: () => void;
	readonly onSave: () => void;
}

export const SomaticNotesAndActions: React.FC<SomaticNotesAndActionsProps> = ({
	isCompact = false,
	profile,
	setProfile,
	onApplyPhysiologicalNorm,
	onSyncToDiary,
	onSave,
}) => {
	const customNotesId = useId();

	return (
		<>
			<div className="flex flex-col gap-1.5">
				<label
					htmlFor={customNotesId}
					className="text-xs font-medium text-[var(--ink-muted)]"
				>
					Клиническое примечание врача к соматическому анамнезу:
				</label>
				<textarea
					id={customNotesId}
					rows={isCompact ? 2 : 3}
					value={profile.customChronicNotes || ""}
					onChange={(e) =>
						setProfile((prev) => ({ ...prev, customChronicNotes: e.target.value }))
					}
					placeholder="Особые отметки врача по общесоматическому состоянию или переносимости препаратов..."
					className="w-full p-2.5 text-xs rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)] transition-all resize-y"
					data-testid="somatic-notes-textarea"
				/>
			</div>

			<div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--line)] flex-wrap">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onApplyPhysiologicalNorm}
					leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					title="Сбросить все риски до физиологической нормы"
				>
					<span>Сброс в норму</span>
				</DenteButton>

				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onSyncToDiary}
						data-testid="sync-diary-btn"
						leftIcon={<FileText className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />}
						title="Перенести текущую формулировку в дневник приёма"
					>
						<span>В дневник приёма</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						onClick={onSave}
						data-testid="save-somatic-btn"
						leftIcon={<Save className="w-4 h-4 shrink-0" aria-hidden="true" />}
						title="Сохранить соматический профиль пациента"
					>
						<span>Сохранить статус</span>
					</DenteButton>
				</div>
			</div>
		</>
	);
};
