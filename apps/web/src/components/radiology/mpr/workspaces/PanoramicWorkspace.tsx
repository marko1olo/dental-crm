import React from "react";
import { Spline, Layers, Sparkles } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../../ui";
import type { WorkspaceCommonProps } from "./workspaceTypes";
import { PanoramicCrossSectionGrid } from "./PanoramicCrossSectionGrid";
import { CbctPanoramicFdiRibbon } from "../CbctPanoramicFdiRibbon";

export interface PanoramicWorkspaceProps extends WorkspaceCommonProps {
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly onSwitchJaw?: ((jaw: "mandible" | "maxilla") => void) | undefined;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly slabThicknessMm?: number | undefined;
	readonly onChangeSlabThicknessMm?: ((th: number) => void) | undefined;
	readonly slabMode?: string | undefined;
	readonly onChangeSlabMode?: ((mode: string) => void) | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly onChangePanoThicknessMm?: ((th: number) => void) | undefined;
	readonly panoProjectionMode?: string | undefined;
	readonly onChangePanoProjectionMode?: ((mode: string) => void) | undefined;
	readonly onSelectClinicalPreset?: ((presetId: string) => void) | undefined;
	readonly activePresetId?: string | undefined;
	readonly archControlMode?: "magnetic_5" | "full_16" | undefined;
	readonly onToggleArchControlMode?: (() => void) | undefined;
	readonly onAlignOcclusalHorizon?: (() => void) | undefined;
	readonly panoTroughPreset?: "1mm" | "12mm" | "variable" | "25mm" | undefined;
	readonly onSelectPanoTroughPreset?: ((preset: "1mm" | "12mm" | "variable" | "25mm") => void) | undefined;
}

export const PanoramicWorkspace: React.FC<PanoramicWorkspaceProps> = ({
	volume,
	renderers,
	maximizedViewport,
	mobileActiveTab,
	jawType = "mandible",
	onSwitchJaw,
	archCurve,
	activeCrossSection,
	activeCrossSectionIdx = 0,
	crossSections = [],
	onChangeCrossSectionIdx,
	crossSectionStepMm = 1.0,
	onChangeCrossSectionStepMm,
	handleSelectTooth,
	isUnsharpActive = false,
	onToggleUnsharp,
	windowWidth = 4025,
	onChangeWindowWidth,
	windowLevel = 525,
	onChangeWindowLevel,
	slabThicknessMm = 1.0,
	onChangeSlabThicknessMm,
	slabMode = "single",
	onChangeSlabMode,
	panoThicknessMm = 1.0,
	onChangePanoThicknessMm,
	panoProjectionMode = "average",
	onChangePanoProjectionMode,
	onSelectClinicalPreset,
	activePresetId,
	archControlMode = "magnetic_5",
	onToggleArchControlMode,
	onAlignOcclusalHorizon,
	panoTroughPreset = "12mm",
	onSelectPanoTroughPreset,
}) => {
	if (maximizedViewport) {
		return (
			<div className="flex-1 flex min-h-0 min-w-0 w-full h-full" data-testid="cbct-pano-maximized-grid">
				{maximizedViewport === "panoramic" && renderers.renderPanoramic("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "axial" && renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "cross_section" && (
					<PanoramicCrossSectionGrid
						volume={volume}
						archCurve={archCurve}
						activeCrossSection={activeCrossSection}
						activeCrossSectionIdx={activeCrossSectionIdx}
						crossSections={crossSections}
						onChangeCrossSectionIdx={onChangeCrossSectionIdx}
						crossSectionStepMm={crossSectionStepMm}
						onChangeCrossSectionStepMm={onChangeCrossSectionStepMm}
						windowWidth={windowWidth}
						windowLevel={windowLevel}
						jawType={jawType}
						className="flex-1 flex flex-col w-full h-full"
					/>
				)}
				{maximizedViewport === "coronal" && renderers.renderCoronal("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "sagittal" && renderers.renderSagittal("flex-1 flex flex-col w-full h-full")}
			</div>
		);
	}

	return (
		<div
			className="flex-1 flex flex-col min-h-0 min-w-0 w-full h-full gap-1 p-0.5 bg-[var(--paper-soft)] overflow-x-hidden"
			data-testid="cbct-workspace-panoramic-root"
		>
			{/* Unified Panoramic Top Strip: Control Bar + FDI Ribbon */}
			<div
				className="shrink-0 flex flex-col rounded-md overflow-hidden border border-[var(--line)] bg-[var(--paper)] shadow-xs"
				data-testid="cbct-panoramic-controls-header"
			>
				{/* Control Bar (Normal flow, zero overlap with canvas or FDI ribbon) */}
				<div className="shrink-0 min-h-8 px-2.5 py-1 bg-[var(--paper-strong)] border-b border-[var(--line)] flex flex-wrap md:flex-nowrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] select-none z-20">
					{/* Left: Quiet Clinical Info Chip */}
					<div
						className="flex items-center gap-1.5"
						data-testid="cbct-pano-quiet-hud-chip"
					>
						<Spline className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
						<span className="font-semibold text-[var(--text)] text-[11px] whitespace-nowrap">Панорама ОПТГ</span>
						<span className="text-[var(--line)] hidden sm:inline">•</span>
						<span className="font-mono text-[var(--text-muted)] text-[11px] whitespace-nowrap">
							{(panoThicknessMm ?? slabThicknessMm).toFixed(1)} мм
						</span>
						<span className="text-[var(--line)] hidden sm:inline">•</span>
						<span className="text-[var(--primary)] text-[10px] hidden sm:inline whitespace-nowrap">
							{panoProjectionMode === "single" ? "Тонкий срез" : panoProjectionMode === "average" ? "Мягкий срез" : "Суммарная проекция"}
						</span>
					</div>

					{/* Right: Focal Trough Presets + Horizon Align + Arch Anchors Toggle + Sharpness */}
					<div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
						{onSelectPanoTroughPreset && (
							<div className="hidden md:flex items-center" data-testid="cbct-pano-trough-presets">
								<DenteSegmented
									size="sm"
									ariaLabel="Толщина фокального слоя ОПТГ"
									value={panoTroughPreset}
									onChange={(next) => onSelectPanoTroughPreset(next)}
									options={[
										{ value: "1mm", label: "1 мм", testId: "cbct-trough-preset-1mm" },
										{ value: "12mm", label: "12 мм", testId: "cbct-trough-preset-12mm" },
										{ value: "variable", label: "9–20 мм", testId: "cbct-trough-preset-variable" },
										{ value: "25mm", label: "25 мм", testId: "cbct-trough-preset-25mm" },
									]}
								/>
							</div>
						)}

						{onAlignOcclusalHorizon && (
							<div className="max-sm:hidden inline-flex">
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={onAlignOcclusalHorizon}
									className="h-6 min-h-0 px-2 text-[10px] whitespace-nowrap"
									data-testid="cbct-pano-align-horizon-btn"
									title="Выровнять наклонённую окклюзионную плоскость"
								>
									Выровнять горизонт
								</DenteButton>
							</div>
						)}

						{onToggleArchControlMode && (
							<div className="max-lg:hidden inline-flex">
								<DenteButton
									variant={archControlMode === "full_16" ? "secondary" : "ghost"}
									size="sm"
									onClick={onToggleArchControlMode}
									className="h-6 min-h-0 px-2 text-[10px] whitespace-nowrap"
									data-testid="cbct-pano-toggle-16-anchors-btn"
								>
									{archControlMode === "full_16" ? "5 точек" : "Показать 16 ориентиров"}
								</DenteButton>
							</div>
						)}

						{onChangePanoThicknessMm && (
							<div className="flex items-center gap-1.5 bg-[var(--paper-soft)] border border-[var(--line)] rounded px-2 py-0.5 text-[11px]">
								<Layers className="w-3 h-3 text-[var(--primary)] shrink-0" />
								<span className="text-[var(--text-muted)] text-[10px]">Слой:</span>
								<input
									type="range"
									aria-label="Слой ОПТГ (1.0-16.0 мм)"
									min={1.0}
									max={16.0}
									step={0.5}
									value={panoThicknessMm ?? 1.0}
									onChange={(e) => onChangePanoThicknessMm(Number(e.target.value))}
									style={{ minHeight: 24, height: 24 }}
									className="w-14 sm:w-20 h-1.5 bg-[var(--line)] rounded-full appearance-none cursor-pointer accent-[var(--primary)]"
									data-testid="cbct-pano-slab-slider"
								/>
								<span className="font-mono text-[var(--primary)] font-medium text-[10px] min-w-[34px] text-right">
									{(panoThicknessMm ?? 1.0).toFixed(1)} мм
								</span>
							</div>
						)}

						{onToggleUnsharp && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={onToggleUnsharp}
								className={`h-6 min-h-0 px-2 rounded text-[10px] font-semibold gap-1 border whitespace-nowrap ${
									isUnsharpActive
										? "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/50"
										: "bg-[var(--paper-soft)] text-[var(--text-muted)] border-[var(--line)] hover:text-[var(--text)]"
								}`}
								data-testid="cbct-pano-unsharp-toggle-btn"
								title="Контурная резкость ОПТГ (Unsharp Masking)"
								leftIcon={<Sparkles className="w-3 h-3 text-amber-500 shrink-0" />}
							>
								<span className="hidden md:inline">Чёткость:{"\u00A0"}</span>
								<span className="font-mono text-[9px]">
									{isUnsharpActive ? "Контур" : "Стандарт"}
								</span>
							</DenteButton>
						)}
					</div>
				</div>

				{/* FDI Tooth Ribbon (Docked cleanly below HUD bar) */}
				<CbctPanoramicFdiRibbon
					activeToothFdi={activeCrossSection?.nearestToothFdi}
					onSelectTooth={(fdi) => handleSelectTooth?.(fdi)}
					onSwitchJaw={onSwitchJaw}
					archCurve={archCurve}
					className="shrink-0"
				/>
			</div>

			{/* Top Row: Balanced OPG (7/12) + Axial Slice (5/12) on desktop; Mobile switches by active tab */}
			<div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-1 min-w-0">
				<div
					className={`lg:col-span-7 flex-col min-h-0 min-w-0 w-full h-full rounded-md overflow-hidden border border-[var(--line)] bg-black shadow-sm ${
						mobileActiveTab === "panoramic" ? "flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-panoramic-dominant-container"
				>
					{renderers.renderPanoramic("w-full h-full")}
				</div>

				<div
					className={`lg:col-span-5 flex-col min-h-0 min-w-0 w-full h-full relative rounded-md overflow-hidden border border-[var(--line)] bg-black ${
						mobileActiveTab === "axial" ? "flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-panoramic-axial-quadrant"
				>
					{/* Top Overlay: Physical Jaw Switcher [ ВЧ | НЧ ] (desktop only; mobile uses top FDI ribbon) */}
					<div
						className="max-lg:hidden absolute top-9 left-2 z-30 pointer-events-auto inline-flex items-center bg-[var(--paper)]/95 border border-[var(--line)] rounded-lg p-0.5 shadow-md backdrop-blur-md gap-0.5 text-[11px]"
						role="group"
						aria-label="Выбор челюсти"
					>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onSwitchJaw?.("maxilla")}
							style={jawType === "maxilla" ? { backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)", color: "var(--primary)", borderColor: "var(--primary)" } : undefined}
							className={`h-6 min-h-0 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
								jawType === "maxilla"
									? "shadow-xs font-bold"
									: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
							}`}
							data-testid="cbct-jaw-switch-maxilla-btn"
							title="Верхняя челюсть (ВЧ): переключить дугу и Z-срез"
						>
							ВЧ
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => onSwitchJaw?.("mandible")}
							style={jawType === "mandible" ? { backgroundColor: "color-mix(in srgb, var(--primary) 16%, transparent)", color: "var(--primary)", borderColor: "var(--primary)" } : undefined}
							className={`h-6 min-h-0 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
								jawType === "mandible"
									? "shadow-xs font-bold"
									: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
							}`}
							data-testid="cbct-jaw-switch-mandible-btn"
							title="Нижняя челюсть (НЧ): переключить дугу и Z-срез"
						>
							НЧ
						</DenteButton>
					</div>

					{renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
				</div>
			</div>

			{/* Bottom Row: Full-Width Multi-Slice Alveolar Ridge Cross-Sections */}
			<div
				className={`flex-[0.82] min-h-[210px] lg:min-h-0 flex-col min-w-0 w-full relative rounded-md overflow-hidden border border-[var(--line)] bg-[var(--paper)] ${
					mobileActiveTab === "panoramic" ? "flex" : "hidden lg:flex"
				}`}
				data-testid="cbct-panoramic-cross-section-quadrant"
			>
				<PanoramicCrossSectionGrid
					volume={volume}
					archCurve={archCurve}
					activeCrossSection={activeCrossSection}
					activeCrossSectionIdx={activeCrossSectionIdx}
					crossSections={crossSections}
					onChangeCrossSectionIdx={onChangeCrossSectionIdx}
					crossSectionStepMm={crossSectionStepMm}
					onChangeCrossSectionStepMm={onChangeCrossSectionStepMm}
					windowWidth={windowWidth}
					windowLevel={windowLevel}
					jawType={jawType}
					stripLayout="single_row_desktop"
				/>
			</div>
		</div>
	);
};
