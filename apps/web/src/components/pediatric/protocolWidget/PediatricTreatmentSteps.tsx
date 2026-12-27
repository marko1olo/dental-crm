import React from "react";
import {
	PediatricSomaticAndLegalRep,
	type LegalRepresentativeData,
	type PediatricSomaticStatus,
} from "../PediatricSomaticAndLegalRep";
import { PediatricTreatmentPresetsGrid } from "./PediatricTreatmentPresetsGrid";
import { PediatricToothSurfacesCard } from "./PediatricToothSurfacesCard";
import { PediatricMaterialsCard } from "./PediatricMaterialsCard";
import type {
	PediatricProtocolDefinition,
	PediatricProtocolId,
} from "./types";

export interface PediatricTreatmentStepsProps {
	readonly presets?: readonly PediatricProtocolDefinition[] | undefined;
	readonly activePreset: PediatricProtocolDefinition;
	readonly activePresetId: PediatricProtocolId;
	readonly onSelectPreset: (preset: PediatricProtocolDefinition) => void;
	readonly isInvasiveProtocol: boolean;
	readonly representative: LegalRepresentativeData;
	readonly onConfirmConsent: () => void;
	readonly selectedSurfaces: readonly string[];
	readonly onToggleSurface: (surf: string) => void;
	readonly onApplySurfacePreset: (surfs: readonly string[]) => void;
	readonly selectedMaterial: string;
	readonly onSelectMaterial: (mat: string) => void;
	readonly representativeFullName?: string | undefined;
	readonly representativePhone?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly representativeRole?: string | undefined;
	readonly patientAgeYears: number;
	readonly onSomaticChange: (status: PediatricSomaticStatus, text: string) => void;
	readonly onRepresentativeChange: (rep: LegalRepresentativeData, text: string) => void;
}

export const PediatricTreatmentSteps: React.FC<PediatricTreatmentStepsProps> = ({
	presets,
	activePreset,
	activePresetId,
	onSelectPreset,
	isInvasiveProtocol,
	representative,
	onConfirmConsent,
	selectedSurfaces,
	onToggleSurface,
	onApplySurfacePreset,
	selectedMaterial,
	onSelectMaterial,
	representativeFullName,
	representativePhone,
	patientPhone,
	representativeRole,
	patientAgeYears,
	onSomaticChange,
	onRepresentativeChange,
}) => {
	return (
		<div className="space-y-4">
			<PediatricTreatmentPresetsGrid
				presets={presets}
				activePresetId={activePresetId}
				onSelectPreset={onSelectPreset}
				isInvasiveProtocol={isInvasiveProtocol}
				consentSigned={representative.consentSigned}
				onConfirmConsent={onConfirmConsent}
			/>

			<div>
				<PediatricSomaticAndLegalRep
					defaultRepresentativeFullName={representativeFullName}
					defaultRepresentativePhone={representativePhone || patientPhone}
					defaultRepresentativeRole={representativeRole}
					patientAge={patientAgeYears}
					onSomaticChange={onSomaticChange}
					onRepresentativeChange={onRepresentativeChange}
				/>
			</div>

			{activePreset.allowsSurfaces && (
				<PediatricToothSurfacesCard
					selectedSurfaces={selectedSurfaces}
					onToggleSurface={onToggleSurface}
					onApplySurfacePreset={onApplySurfacePreset}
				/>
			)}

			<PediatricMaterialsCard
				activePreset={activePreset}
				selectedMaterial={selectedMaterial}
				onSelectMaterial={onSelectMaterial}
			/>
		</div>
	);
};
