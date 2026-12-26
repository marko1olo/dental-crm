import React from "react";
import { useVisitStore } from "../../../store/visitStore";
import { CLINICAL_SPECIALTY_SECTIONS, type ClinicalSpecialtySection } from "../clinicalSpecialtySections";
import { CLINICAL_SOAP_PRESETS, type ClinicalSoapPreset } from "../clinicalSoapPresets";
import { DenteButton } from "../../ui";
import { ClinicalSpecialtyCardItem } from "./ClinicalSpecialtyCardItem";

export interface ClinicalSpecialtySectionPanelProps {
	readonly activeSpecialtyCategory?: string;
	readonly setActiveSpecialtyCategory?: (id: string) => void;
	readonly currentSpecialtySection: ClinicalSpecialtySection | undefined;
	readonly currentTooth: number | null;
	readonly onSelectPreset: (preset: ClinicalSoapPreset) => void;
	readonly showCategoryChips?: boolean;
}

export const ClinicalSpecialtySectionPanel: React.FC<ClinicalSpecialtySectionPanelProps> = ({
	activeSpecialtyCategory,
	setActiveSpecialtyCategory,
	currentSpecialtySection,
	currentTooth,
	onSelectPreset,
	showCategoryChips = false,
}) => {
	const visitToothRecordsByCode = useVisitStore((s) => s.visitToothRecordsByCode);
	const activeToothRecord = currentTooth ? visitToothRecordsByCode[String(currentTooth)] : undefined;

	return (
		<div className="min-w-0 space-y-2" data-testid="clinical-express-specialty-panel">
			{showCategoryChips && setActiveSpecialtyCategory && (
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<div className="flex items-center gap-1.5 flex-wrap min-w-0 py-0.5" data-testid="clinical-category-chips-bar">
						{CLINICAL_SPECIALTY_SECTIONS.map((sec) => {
							const IconComponent = sec.icon;
							const isActive = activeSpecialtyCategory === sec.id;
							return (
								<DenteButton
									key={sec.id}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setActiveSpecialtyCategory(sec.id)}
									data-testid={`btn-specialty-category-${sec.id}`}
									data-active={isActive}
									className={`font-bold ${
										isActive
											? "border-[var(--teal)] bg-[var(--teal-soft,rgba(13,148,136,0.14))] text-[var(--primary-text,var(--teal,#0f766e))]"
											: "hover:border-[var(--teal)]"
									}`}
								>
									<IconComponent className="w-3.5 h-3.5 shrink-0 text-[var(--teal)]" />
									<span className="whitespace-nowrap">{sec.label}</span>
								</DenteButton>
							);
						})}
					</div>
					<span className="text-[11px] font-mono text-[var(--muted)] hidden md:inline">
						Клинические стандарты лечения
					</span>
				</div>
			)}

			<div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2 min-w-0" data-testid="clinical-category-presets-grid">
				{currentSpecialtySection?.items?.map((item) => {
					const preset = CLINICAL_SOAP_PRESETS.find((p) => p.id === item.presetId);
					if (!preset) return null;

					const isApplied = Boolean(
						activeToothRecord?.appliedPresetId
							? activeToothRecord.appliedPresetId === preset.id
							: activeToothRecord?.diagnosisIcd10 === preset.icd10 && preset.id === "caries_medium",
					);

					return (
						<ClinicalSpecialtyCardItem
							key={`spec-${item.presetId}`}
							item={item}
							preset={preset}
							isApplied={isApplied}
							onSelectPreset={onSelectPreset}
						/>
					);
				})}
			</div>
		</div>
	);
};
