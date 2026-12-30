import React from "react";
import { CLINICAL_PURPOSES } from "../hotFolderTypes";
import { HotFolderFdiSelector } from "../HotFolderFdiSelector";
import type { HotFolderPatientMatcherProps } from "./types";
import { DenteButton, DenteSelect, DenteTextarea } from "../../ui";

export const HotFolderPatientMatcher: React.FC<HotFolderPatientMatcherProps> = ({
	selectedTeeth,
	clinicalPurpose,
	protocolNote,
	onToggleTooth,
	onSelectAllTeeth,
	onSelectUpperArch,
	onSelectLowerArch,
	onSelectFrontal,
	onSelectRightMolar,
	onSelectLeftMolar,
	onSelectTeethBatch,
	onClinicalPurposeChange,
	onProtocolNoteChange,
}) => {
	return (
		<div className="hfi-right-content">
			{/* Section: FDI Dental Formula */}
			<HotFolderFdiSelector
				selectedTeeth={selectedTeeth}
				onToggleTooth={onToggleTooth}
				onSelectAllTeeth={onSelectAllTeeth}
				onSelectUpperArch={onSelectUpperArch}
				onSelectLowerArch={onSelectLowerArch}
				onSelectFrontal={onSelectFrontal}
				onSelectRightMolar={onSelectRightMolar}
				onSelectLeftMolar={onSelectLeftMolar}
			/>

			{/* Section: Bitewing Quick Presets */}
			<div className="hfi-fdi-quick-presets">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTeethBatch(["17", "16", "15", "14", "47", "46", "45", "44"])}
					className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
					data-testid="hfi-bw-right-quick-btn"
				>
					Прикус R (14–47)
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => onSelectTeethBatch(["24", "25", "26", "27", "34", "35", "36", "37"])}
					className="hfi-fdi-quick-chip [&.dente-ui-btn]:h-7 [&.dente-ui-btn]:min-h-[28px] [&.dente-ui-btn]:px-2 [&.dente-ui-btn]:text-[11px]"
					data-testid="hfi-bw-left-quick-btn"
				>
					Прикус L (24–37)
				</DenteButton>
			</div>

			{/* Section: Clinical Purpose */}
			<div className="hfi-field-group">
				<DenteSelect
					label="Клиническая цель исследования"
					value={clinicalPurpose}
					options={CLINICAL_PURPOSES.map((cp) => ({
						value: cp.id,
						label: cp.label,
					}))}
					onChange={onClinicalPurposeChange}
					testId="hfi-clinical-purpose-select"
				/>
			</div>

			{/* Section: Protocol note */}
			<div className="hfi-protocol-box">
				<div className="flex items-center justify-between">
					<span className="hfi-field-label">Протокол описания для медицинской карты</span>
					<span className="text-[10px] text-[var(--palette-teal-300)] font-semibold whitespace-nowrap shrink-0">Авто-шаблон</span>
				</div>
				<DenteTextarea
					value={protocolNote}
					onChange={(e) => onProtocolNoteChange(e.target.value)}
					className="hfi-protocol-textarea text-xs"
					data-testid="hfi-protocol-textarea"
					rows={4}
					placeholder="Введите описание рентгенограммы..."
				/>
			</div>
		</div>
	);
};
