import React from "react";
import { CheckCircle2 } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { FamilyRelationshipItem } from "./usePatientRepresentativesLogic";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface RepresentativeFamilyQuickPickerProps {
	relationships: FamilyRelationshipItem[];
	disabled?: boolean;
	compact?: boolean;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
}

export const RepresentativeFamilyQuickPicker: React.FC<RepresentativeFamilyQuickPickerProps> = ({
	relationships,
	disabled = false,
	compact = false,
	onUpdatePatient,
}) => {
	if (relationships.length === 0) return null;

	return (
		<div
			className={`flex flex-col gap-1.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--glass-border)] ${
				compact ? "p-2" : "p-2.5"
			}`}
		>
			<span className="text-[11px] font-bold text-[var(--muted)]">
				Быстрая привязка из членов семьи:
			</span>
			<div className="flex items-center gap-1.5 flex-wrap">
				{relationships.map((rel) => {
					const shortRelLabel = (rel.relationshipLabelRu || "Законный представитель")
						.replace(/\s*\([^)]*\)\s*/g, "")
						.trim() || "Законный представитель";
					return (
					<DenteButton
						key={rel.id}
						type="button"
						variant="secondary"
						size="sm"
						disabled={disabled}
						onClick={() => {
							onUpdatePatient?.("representativeType", shortRelLabel);
							onUpdatePatient?.("representativeFullName", rel.relatedPatientName);
							if (rel.relatedPatientPhone) {
								onUpdatePatient?.("representativePhone", rel.relatedPatientPhone);
							}
							if (rel.documentProofNumber) {
								onUpdatePatient?.("representativeDoc", rel.documentProofNumber);
							}
						}}
						className="h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-2.5 text-xs font-semibold border-[var(--primary)]/40 bg-[var(--teal-soft)] text-[var(--primary-text)] hover:bg-[var(--teal-soft)] gap-1 shrink-0"
						title={`Привязать: ${rel.relatedPatientName} (${shortRelLabel})`}
						data-testid={`bind-family-rep-${rel.id}`}
						leftIcon={<CheckCircle2 size={13} className="shrink-0" />}
					>
						<span>{rel.relatedPatientName} ({shortRelLabel})</span>
					</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
