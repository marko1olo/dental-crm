import React from "react";
import { Check, CheckCircle2, ChevronDown, FileText, Layers, Sparkles, X, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteSegmented } from "../../ui/DenteSegmented.js";
import { RADIOLOGY_STANDARD_PROTOCOLS } from "../../radiology/radiologyProtocols.js";
import type { RadiologyQuickFilterState } from "../../radiology/RadiologyQuickFiltersPanel.js";
import { DARKROOM_TOKEN_SCOPE } from "../darkroomTokens.js";

export interface DicomViewerModalHeaderProps {
	readonly title: string;
	readonly toothFdiCode?: string | undefined;
	readonly patientName?: string | undefined;
	readonly studyDate?: string | undefined;
	readonly viewMode: "2d" | "3d_mpr" | "sectioning";
	readonly onSwitchViewMode: (mode: "2d" | "3d_mpr" | "sectioning") => void;
	readonly isNormaApplied: boolean;
	readonly onInsertNormaToEmk?: (() => void) | undefined;
	readonly onInsertNormaTo043?: (() => void) | undefined;
	readonly isProtocolsDropdownOpen: boolean;
	readonly setIsProtocolsDropdownOpen: (updater: (prev: boolean) => boolean) => void;
	readonly appliedProtocolId: string | null;
	readonly onApplyProtocol: (preset: (typeof RADIOLOGY_STANDARD_PROTOCOLS)[number]) => void;
	readonly protocolsDropdownRef: React.RefObject<HTMLDivElement | null>;
	readonly isAnalyzing: boolean;
	readonly aiReport: string | null;
	readonly onRunAiAnalysis: () => void;
	readonly hasAiFindings: boolean;
	readonly selectedFindingCodesCount: number;
	readonly onToggleFindingsDrawer: () => void;
	readonly quickFilterState: RadiologyQuickFilterState;
	readonly onQuickFilterChange: (next: Partial<RadiologyQuickFilterState>) => void;
	readonly onReset: () => void;
	readonly onClose: () => void;
}

export const DicomViewerModalHeader: React.FC<DicomViewerModalHeaderProps> = ({
	title, toothFdiCode, patientName, studyDate, viewMode, onSwitchViewMode,
	isNormaApplied, onInsertNormaToEmk, onInsertNormaTo043, isProtocolsDropdownOpen, setIsProtocolsDropdownOpen,
	appliedProtocolId, onApplyProtocol, protocolsDropdownRef, isAnalyzing, aiReport,
	onRunAiAnalysis, hasAiFindings, selectedFindingCodesCount, onToggleFindingsDrawer,
	onClose,
}) => {
	const handleNormaClick = onInsertNormaToEmk ?? onInsertNormaTo043 ?? (() => {});

	return (
		<div
			data-radiology-darkroom="true"
			style={DARKROOM_TOKEN_SCOPE}
			className="h-12 min-h-[48px] bg-[var(--palette-graphite-900)] border-b border-[var(--palette-graphite-750)] flex items-center justify-between px-3 gap-2 select-none flex-nowrap shrink-0 overflow-hidden text-[var(--palette-graphite-100)]"
		>
			<div className="flex items-center gap-2 min-w-0">
				<span className="bg-[var(--primary)] text-[var(--primary-fg)] font-bold text-[11px] px-2 py-0.5 rounded shrink-0">RVG / DICOM</span>
				<DenteSegmented
					size="sm"
					ariaLabel="Режим просмотра"
					value={viewMode === "3d_mpr" ? "3d_mpr" : "2d"}
					onChange={(val) => onSwitchViewMode(val === "3d_mpr" ? "3d_mpr" : "2d")}
					options={[
						{ value: "2d", label: "2D Срез" },
						{ value: "3d_mpr", label: "3D/MPR студия", icon: <Layers size={12} />, testId: "btn-dicom-switch-mpr" },
					]}
				/>
				<div className="hidden lg:flex flex-col ml-1 min-w-0 max-w-[320px]">
					<div className="text-[11px] font-bold text-[var(--palette-graphite-100)] truncate">{title} {toothFdiCode ? `· Зуб ${toothFdiCode}` : ""}</div>
					<div className="text-[10px] text-[var(--palette-graphite-300)] truncate">{patientName ? `${patientName} · ` : ""}{studyDate || "сегодня"}</div>
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-dicom-norma-043"
					onClick={handleNormaClick}
					className={isNormaApplied ? "border-[var(--primary)] bg-[var(--palette-teal-900)] text-[var(--palette-teal-300)]" : ""}
					leftIcon={isNormaApplied ? <CheckCircle2 size={13} /> : <Zap size={13} className="text-[var(--palette-teal-300)]" />}
				>
					{isNormaApplied ? "Норма внесена" : "Норма: патологии нет"}
				</DenteButton>

				<div className="relative" ref={protocolsDropdownRef}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="btn-dicom-protocols-menu"
						onClick={() => setIsProtocolsDropdownOpen((p) => !p)}
						leftIcon={<FileText size={13} className="text-[var(--palette-teal-300)]" />}
						rightIcon={<ChevronDown size={11} />}
					>
						Протоколы
					</DenteButton>
					{isProtocolsDropdownOpen && (
						<div className="absolute top-full right-0 mt-1 min-w-[240px] bg-[var(--palette-graphite-900)] border border-[var(--palette-graphite-750)] rounded-lg shadow-2xl z-[40] p-1 flex flex-col gap-0.5">
							{RADIOLOGY_STANDARD_PROTOCOLS.map((preset) => (
								<DenteButton
									key={preset.id}
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => onApplyProtocol(preset)}
									data-testid={`btn-dicom-protocol-${preset.id}`}
									className={`w-full !justify-start px-2 py-1.5 text-xs ${appliedProtocolId === preset.id ? "bg-[var(--palette-teal-900)] text-[var(--palette-teal-300)]" : "text-[var(--palette-graphite-100)]"}`}
									leftIcon={<Check size={12} className={appliedProtocolId === preset.id ? "opacity-100" : "opacity-0"} />}
								>
									{preset.titleRu}
								</DenteButton>
							))}
						</div>
					)}
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					data-testid="btn-dicom-run-ai"
					onClick={onRunAiAnalysis}
					loading={isAnalyzing}
					leftIcon={<Sparkles size={13} className="text-[var(--palette-teal-300)]" />}
				>
					{isAnalyzing ? "Анализируем" : aiReport ? "ИИ-повтор" : "ИИ-анализ"}
				</DenteButton>

				{hasAiFindings && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onToggleFindingsDrawer}
						leftIcon={<Sparkles size={12} className="text-[var(--palette-teal-300)]" />}
					>
						Находки ({selectedFindingCodesCount})
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Закрыть"
					title="Закрыть (Esc)"
					className="text-[var(--palette-graphite-300)] hover:text-[var(--palette-graphite-100)] ml-1"
					leftIcon={<X size={15} />}
				/>
			</div>
		</div>
	);
};
