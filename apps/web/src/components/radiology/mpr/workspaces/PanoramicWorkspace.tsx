import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Spline, Sparkles } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect, type DenteSegmentedOption } from "../../../ui";
import type { WorkspaceCommonProps } from "./workspaceTypes";
import { PanoramicCrossSectionGrid } from "./PanoramicCrossSectionGrid";
import { CbctPanoramicFdiRibbon } from "../CbctPanoramicFdiRibbon";
import { CbctCrossSectionSeriesToolbar } from "../panoramic/CbctCrossSectionSeriesToolbar";
import {
	DEFAULT_PANO_CROSS_SECTION_CONFIG,
	type PanoCrossSectionSeriesConfig,
} from "../panoramic/cbctCrossSectionSeriesMath";

export type PanoProjectionUiMode = "film_opg" | "slice" | "mip";

export const PANO_PROJECTION_MODE_OPTIONS: readonly DenteSegmentedOption<PanoProjectionUiMode>[] = [
	{
		value: "film_opg",
		label: "Обзор",
		title: "Диагностический обзор с видимостью очагов и кист",
		testId: "cbct-pano-mode-ray-sum",
	},
	{
		value: "slice",
		label: "Срез",
		title: "Тонкий кривой срез без наложения для оценки каналов и мелких очагов",
		testId: "cbct-pano-mode-slice",
	},
	{
		value: "mip",
		label: "Контур",
		title: "Плотный обзор костей, металла и ретенированных зубов. Не подходит для поиска скрытых кист",
		testId: "cbct-pano-mode-mip",
	},
];

export function normalizePanoProjectionUiMode(rawMode?: string | null | undefined): PanoProjectionUiMode {
	if (rawMode === "slice" || rawMode === "single") return "slice";
	if (rawMode === "mip") return "mip";
	// "ray_sum", "raysum", "film_opg", "film", "average", "blend", or unset -> "Обзор" (film_opg)
	return "film_opg";
}

export interface CbctPanoProjectionModeSwitchProps {
	readonly panoProjectionMode?: string | undefined;
	readonly onChangePanoProjectionMode: (mode: PanoProjectionUiMode) => void;
}

export const CbctPanoProjectionModeSwitch: React.FC<CbctPanoProjectionModeSwitchProps> = ({
	panoProjectionMode,
	onChangePanoProjectionMode,
}) => (
	<div className="shrink-0 max-w-full" data-testid="cbct-pano-projection-mode-switch">
		<DenteSegmented<PanoProjectionUiMode>
			size="sm"
			ariaLabel="Режим панорамного снимка"
			value={normalizePanoProjectionUiMode(panoProjectionMode)}
			onChange={onChangePanoProjectionMode}
			options={PANO_PROJECTION_MODE_OPTIONS}
		/>
	</div>
);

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
	panoThicknessMm = 12.0,
	onChangePanoThicknessMm,
	panoProjectionMode = "film_opg",
	onChangePanoProjectionMode,
	onSelectClinicalPreset,
	activePresetId,
	archControlMode = "magnetic_5",
	onToggleArchControlMode,
	onAlignOcclusalHorizon,
	panoTroughPreset = "12mm",
	onSelectPanoTroughPreset,
}) => {
	const [crossSectionConfig, setCrossSectionConfig] = useState<PanoCrossSectionSeriesConfig>(() => ({
		...DEFAULT_PANO_CROSS_SECTION_CONFIG,
		crossStepMm: Number.isFinite(crossSectionStepMm) && crossSectionStepMm > 0
			? crossSectionStepMm
			: DEFAULT_PANO_CROSS_SECTION_CONFIG.crossStepMm,
	}));

	useEffect(() => {
		if (!Number.isFinite(crossSectionStepMm) || crossSectionStepMm <= 0) return;
		setCrossSectionConfig((prev) =>
			Math.abs(prev.crossStepMm - crossSectionStepMm) < 1e-4
				? prev
				: { ...prev, crossStepMm: crossSectionStepMm },
		);
	}, [crossSectionStepMm]);

	const handleCrossSectionConfigChange = useCallback(
		(next: PanoCrossSectionSeriesConfig) => {
			setCrossSectionConfig(next);
			if (Math.abs(next.crossStepMm - crossSectionStepMm) >= 1e-4) {
				onChangeCrossSectionStepMm?.(next.crossStepMm);
			}
		},
		[crossSectionStepMm, onChangeCrossSectionStepMm],
	);

	const handleGridStepChange = useCallback(
		(step: number) => {
			if (!Number.isFinite(step) || step <= 0) return;
			setCrossSectionConfig((prev) => ({ ...prev, crossStepMm: step }));
			onChangeCrossSectionStepMm?.(step);
		},
		[onChangeCrossSectionStepMm],
	);

	const totalArcLengthMm = useMemo(() => {
		const raw = archCurve?.totalArcLengthMm;
		return raw !== undefined && Number.isFinite(raw) && raw > 0 ? raw : 100;
	}, [archCurve]);

	const effectiveCenterArcMm = useMemo(() => {
		if (crossSectionConfig.arcPositionMm !== null && Number.isFinite(crossSectionConfig.arcPositionMm)) {
			return crossSectionConfig.arcPositionMm;
		}
		if (activeCrossSection && Number.isFinite(activeCrossSection.distanceAlongArchMm)) {
			return activeCrossSection.distanceAlongArchMm;
		}
		const activeSlice = crossSections[activeCrossSectionIdx];
		if (activeSlice && Number.isFinite(activeSlice.distanceAlongArchMm)) {
			return activeSlice.distanceAlongArchMm;
		}
		return totalArcLengthMm * 0.5;
	}, [crossSectionConfig.arcPositionMm, activeCrossSection, crossSections, activeCrossSectionIdx, totalArcLengthMm]);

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
			className="flex-1 flex flex-col min-h-0 min-w-0 w-full h-full gap-1 p-0.5 bg-[var(--paper-soft)] overflow-x-hidden max-lg:overflow-y-auto"
			data-testid="cbct-workspace-panoramic-root"
		>
			{/* Compact Single-Row Panoramic Strip: Jaw + FDI Ribbon + Trough Select + Sharpness */}
			<div
				className="shrink-0 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-1.5 px-2 py-1 rounded-md border border-[var(--line)] bg-[var(--paper-strong)] text-xs text-[var(--ink-muted)] select-none z-20"
				data-testid="cbct-panoramic-controls-header"
			>
				<div className="flex items-center justify-between xl:justify-start gap-2 shrink-0">
					<div className="flex items-center gap-1.5" data-testid="cbct-pano-quiet-hud-chip">
						<Spline className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
						<span className="font-semibold text-[var(--ink)] text-[11px] whitespace-nowrap">Панорама ОПТГ</span>
						{!onSelectPanoTroughPreset && (
							<span className="font-mono text-[var(--ink-muted)] text-[11px] whitespace-nowrap">
								{(panoThicknessMm ?? 12.0).toFixed(1)} мм
							</span>
						)}
					</div>

					{onSwitchJaw && (
						<div
							className="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] gap-0.5 text-[11px] shrink-0"
							role="group"
							aria-label="Выбор челюсти"
						>
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => onSwitchJaw("maxilla")}
								className={`h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
									jawType === "maxilla"
										? "bg-[var(--paper)] text-[var(--primary)] font-semibold shadow-xs border border-[var(--line)]"
										: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								data-testid="cbct-jaw-switch-maxilla-btn"
								title="Верхняя челюсть (ВЧ)"
							>
								ВЧ
							</DenteButton>
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => onSwitchJaw("mandible")}
								className={`h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] max-md:min-w-[44px] px-2.5 py-0.5 rounded-md text-[11px] font-medium ${
									jawType === "mandible"
										? "bg-[var(--paper)] text-[var(--primary)] font-semibold shadow-xs border border-[var(--line)]"
										: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
								}`}
								data-testid="cbct-jaw-switch-mandible-btn"
								title="Нижняя челюсть (НЧ)"
							>
								НЧ
							</DenteButton>
						</div>
					)}
				</div>

				<CbctPanoramicFdiRibbon
					activeToothFdi={activeCrossSection?.nearestToothFdi}
					onSelectTooth={(fdi) => handleSelectTooth?.(fdi)}
					onSwitchJaw={onSwitchJaw}
					jawType={jawType}
					hideJawSwitcher={Boolean(onSwitchJaw)}
					archCurve={archCurve}
					className="flex-1 min-w-0"
				/>

				<div className="flex flex-wrap xl:flex-nowrap items-center justify-end gap-1.5 min-w-0 max-w-full shrink-0">
					{onChangePanoProjectionMode && (
						<CbctPanoProjectionModeSwitch
							panoProjectionMode={panoProjectionMode}
							onChangePanoProjectionMode={onChangePanoProjectionMode}
						/>
					)}

					{onSelectPanoTroughPreset && (
						<div className="w-[164px] shrink-0" data-testid="cbct-pano-trough-presets">
							<DenteSelect
								ariaLabel="Толщина фокального слоя ОПТГ"
								testId="cbct-pano-trough-select"
								value={panoTroughPreset}
								onChange={(next) => {
									if (next === "1mm" || next === "12mm" || next === "variable" || next === "25mm") {
										onSelectPanoTroughPreset(next);
									}
								}}
								className="[&>button]:h-7 [&>button]:min-h-[28px] max-md:[&>button]:h-11 max-md:[&>button]:min-h-[44px] [&>button]:px-2 [&>button]:text-[11px]"
								options={[
									{ value: "1mm", label: "Тонкий 1 мм" },
									{ value: "12mm", label: "Слой 12 мм" },
									{ value: "variable", label: "Обе дуги 9–20 мм" },
									{ value: "25mm", label: "Широкий 25 мм" },
								]}
							/>
						</div>
					)}

					{onToggleUnsharp && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onToggleUnsharp}
							aria-pressed={isUnsharpActive}
							className={`h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] px-2 rounded-md text-[11px] font-medium gap-1 border whitespace-nowrap ${
								isUnsharpActive
									? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/50 font-semibold"
									: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)] hover:text-[var(--ink)]"
							}`}
							data-testid="cbct-pano-unsharp-toggle-btn"
							title={isUnsharpActive ? "Усиление резкости включено" : "Усилить резкость панорамного снимка"}
							leftIcon={<Sparkles className={`w-3 h-3 shrink-0 ${isUnsharpActive ? "text-[var(--primary)]" : "text-[var(--ink-muted)]"}`} />}
						>
							<span>Резкость</span>
						</DenteButton>
					)}
				</div>
			</div>

			<CbctCrossSectionSeriesToolbar
				config={crossSectionConfig}
				onChangeConfig={handleCrossSectionConfigChange}
				centerArcMm={effectiveCenterArcMm}
				totalArcLengthMm={totalArcLengthMm}
			/>

			{/* Top Row: Balanced OPG (7/12) + Axial Slice (5/12) on desktop; Mobile switches by active tab */}
			<div className="flex-1 min-h-0 max-lg:flex-none max-lg:h-[210px] grid grid-cols-1 lg:grid-cols-12 gap-1 min-w-0">
				<div
					className={`lg:col-span-7 flex-col min-h-0 min-w-0 w-full h-full relative rounded-md overflow-hidden border border-[var(--line)] bg-black shadow-sm ${
						mobileActiveTab === "panoramic" ? "flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-panoramic-dominant-container"
				>
					{renderers.renderPanoramic("w-full h-full")}
					{volume && !volume.isProgressivePreview && !activeCrossSection && (
						<div className="absolute inset-0 flex items-center justify-center bg-black/75 text-zinc-200 text-xs pointer-events-none z-20">
							<span>Формирование панорамного снимка...</span>
						</div>
					)}
				</div>

				<div
					className={`lg:col-span-5 flex-col min-h-0 min-w-0 w-full h-full relative rounded-md overflow-hidden border border-[var(--line)] bg-black ${
						mobileActiveTab === "axial" ? "flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-panoramic-axial-quadrant"
				>
					{renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
				</div>
			</div>

			{/* Bottom Row: Full-Width Multi-Slice Alveolar Ridge Cross-Sections */}
			<div
				className={`flex-[0.82] max-lg:flex-1 max-lg:min-h-[260px] lg:min-h-0 flex-col min-w-0 w-full relative rounded-md overflow-hidden border border-[var(--line)] bg-[var(--paper)] ${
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
					crossSectionStepMm={crossSectionConfig.crossStepMm}
					onChangeCrossSectionStepMm={handleGridStepChange}
					windowWidth={windowWidth}
					windowLevel={windowLevel}
					jawType={jawType}
					stripLayout="single_row_desktop"
				/>
			</div>
		</div>
	);
};
