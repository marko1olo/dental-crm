import type { Patient } from "@dental/shared";
import { AlertTriangle } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { PotentialDuplicateItem } from "../patientSearchFuzzy";

export interface PatientSearchDuplicateHintProps {
	potentialDuplicate: PotentialDuplicateItem;
	onSelect: (patient: Patient) => void;
	onTriggerQuickCreate: () => void;
}

export const PatientSearchDuplicateHint: React.FC<PatientSearchDuplicateHintProps> = ({
	potentialDuplicate,
	onSelect,
	onTriggerQuickCreate,
}) => {
	return (
		<div
			data-testid="patient-search-duplicate-hint"
			className="p-2 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-fg)]/70 text-xs flex flex-col gap-1.5 text-[var(--warn-fg)] animate-in fade-in duration-100"
		>
			<div className="flex items-start gap-1.5">
				<AlertTriangle size={14} className="text-current shrink-0 mt-0.5" />
				<div className="min-w-0 flex-1">
					<p className="font-bold m-0 leading-tight">
						Найден похожий пациент: {potentialDuplicate.patient.fullName}
						{potentialDuplicate.patient.phone ? ` (${potentialDuplicate.patient.phone})` : ""}
					</p>
					<p className="m-0 text-[11px] text-[var(--ink-2)] leading-tight">
						{potentialDuplicate.explanation || "Возможен повторный ввод уже существующей карты"}
					</p>
				</div>
			</div>
			<div className="flex items-center gap-2 pt-0.5 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="continue-quick-create-btn"
					onClick={onTriggerQuickCreate}
					className="px-3 text-xs font-medium"
				>
					Продолжить создание
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					data-testid="open-existing-patient-btn"
					onClick={() => onSelect(potentialDuplicate.patient)}
					className="px-3 text-xs font-medium shadow-xs"
				>
					Открыть существующего
				</DenteButton>
			</div>
		</div>
	);
};
