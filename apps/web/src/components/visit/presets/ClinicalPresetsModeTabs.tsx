import React from "react";
import { CLINICAL_SOAP_PRESETS } from "../clinicalSoapPresets";
import { DenteButton } from "../../ui";

export interface ClinicalPresetsModeTabsProps {
	readonly presetViewMode: "specialty" | "express" | "all";
	readonly onSelectMode: (mode: "specialty" | "express" | "all") => void;
}

export const ClinicalPresetsModeTabs: React.FC<ClinicalPresetsModeTabsProps> = ({
	presetViewMode,
	onSelectMode,
}) => {
	const tabClass = (mode: string) =>
		presetViewMode === mode
			? "border-[var(--teal)] bg-[var(--teal-soft,rgba(13,148,136,0.14))] text-[var(--teal-dark,var(--teal,#0f766e))]"
			: "hover:border-[var(--teal)]";

	return (
		<div
			className="hidden md:inline-flex items-center gap-1.5 py-0.5"
			role="tablist"
			aria-label="Режим отображения клинических протоколов"
			data-testid="presets-view-mode-segmented-bar"
		>
			<DenteButton
				type="button"
				role="tab"
				variant="secondary"
				size="sm"
				aria-selected={presetViewMode === "specialty"}
				onClick={() => onSelectMode("specialty")}
				className={tabClass("specialty")}
				data-active={presetViewMode === "specialty"}
				data-testid="btn-mode-specialty"
			>
				По специальностям
			</DenteButton>
			<DenteButton
				type="button"
				role="tab"
				variant="secondary"
				size="sm"
				aria-selected={presetViewMode === "express"}
				onClick={() => onSelectMode("express")}
				className={tabClass("express")}
				data-active={presetViewMode === "express"}
				data-testid="btn-mode-express"
			>
				Экспресс-сценарии
			</DenteButton>
			<DenteButton
				type="button"
				role="tab"
				variant="secondary"
				size="sm"
				aria-selected={presetViewMode === "all"}
				onClick={() => onSelectMode("all")}
				className={tabClass("all")}
				data-active={presetViewMode === "all"}
				data-testid="btn-mode-all"
			>
				Экспресс-шаблоны SOAP ({CLINICAL_SOAP_PRESETS.length})
			</DenteButton>
		</div>
	);
};
