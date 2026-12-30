import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PanelRightOpen, Sparkles, Spline } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect, type DenteSegmentedOption } from "../../../ui";
import type { Point3D } from "../../cbctMprMath";
import type { WorkspaceCommonProps } from "./workspaceTypes";
import { PanoramicCrossSectionGrid } from "./PanoramicCrossSectionGrid";
import { CbctPanoramicFdiRibbon } from "../CbctPanoramicFdiRibbon";
import {
	CbctPanoramicCurvePanel,
	type PanoTiltMode,
} from "../panoramic/CbctPanoramicCurvePanel";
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
			fullWidth
			ariaLabel="Режим панорамного снимка"
			value={normalizePanoProjectionUiMode(panoProjectionMode)}
			onChange={onChangePanoProjectionMode}
			options={PANO_PROJECTION_MODE_OPTIONS}
		/>
	</div>
);

export type PanoTroughPresetValue = "1mm" | "6.5mm" | "12mm" | "variable" | "25mm";

export const PANO_TROUGH_PRESET_OPTIONS: ReadonlyArray<{
	readonly value: PanoTroughPresetValue;
	readonly label: string;
}> = [
	{ value: "1mm", label: "Тонкий 1 мм" },
	{ value: "6.5mm", label: "Стандарт 6,5 мм" },
	{ value: "12mm", label: "Слой 12 мм" },
	{ value: "variable", label: "Обе дуги 9–20 мм" },
	{ value: "25mm", label: "Широкий 25 мм" },
];

export function isPanoTroughPresetValue(value: string): value is PanoTroughPresetValue {
	return (
		value === "1mm" ||
		value === "6.5mm" ||
		value === "12mm" ||
		value === "variable" ||
		value === "25mm"
	);
}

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
	readonly panoTroughPreset?: "1mm" | "6.5mm" | "12mm" | "variable" | "25mm" | undefined;
	readonly onSelectPanoTroughPreset?: ((preset: "1mm" | "6.5mm" | "12mm" | "variable" | "25mm") => void) | undefined;
	readonly onAutoDetectArch?: (() => void) | undefined;
	readonly onDrawArch?: (() => void) | undefined;
	readonly isDrawingArch?: boolean | undefined;
	readonly onClearArch?: (() => void) | undefined;
	readonly panoTiltMode?: PanoTiltMode | undefined;
	readonly onChangePanoTiltMode?: ((mode: PanoTiltMode) => void) | undefined;
	readonly sharpnessAmount?: number | undefined;
	readonly onChangeSharpnessAmount?: ((amount: number) => void) | undefined;
	readonly panoHeightMm?: number | undefined;
	readonly onChangePanoHeightMm?: ((heightMm: number) => void) | undefined;
	readonly panoLayerOffsetMm?: number | undefined;
	readonly onChangePanoLayerOffsetMm?: ((offsetMm: number) => void) | undefined;
	readonly nervePoints?: readonly Point3D[] | undefined;
	readonly onOpenEndoTab?: (() => void) | undefined;
	readonly onOpenImplantTab?: (() => void) | undefined;
	readonly initialCurvePanelOpen?: boolean | undefined;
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
	panoThicknessMm = 6.5,
	onChangePanoThicknessMm,
	panoProjectionMode = "film_opg",
	onChangePanoProjectionMode,
	panoTroughPreset = "6.5mm",
	onSelectPanoTroughPreset,
	onAutoDetectArch,
	onDrawArch,
	isDrawingArch = false,
	onClearArch,
	panoTiltMode = "teeth",
	onChangePanoTiltMode,
	sharpnessAmount = 0,
	onChangeSharpnessAmount,
	panoHeightMm,
	onChangePanoHeightMm,
	panoLayerOffsetMm = 0,
	onChangePanoLayerOffsetMm,
	nervePoints,
	displayNerveClearanceMm,
	onOpenEndoTab,
	displayBoneClass,
	displayMeanHU,
	displayTorque,
	handleExportToPlan,
	onOpenImplantTab,
	initialCurvePanelOpen = true,
}) => {
	const [isCurvePanelOpen, setIsCurvePanelOpen] = useState<boolean>(initialCurvePanelOpen);
	const [crossSectionConfig, setCrossSectionConfig] = useState<PanoCrossSectionSeriesConfig>(() => ({
		...DEFAULT_PANO_CROSS_SECTION_CONFIG,
		crossStepMm:
			Number.isFinite(crossSectionStepMm) && crossSectionStepMm > 0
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

	const handleGridCountChange = useCallback((count: number) => {
		if (!Number.isFinite(count) || count < 1) return;
		setCrossSectionConfig((prev) => ({ ...prev, crossCount: Math.floor(count) }));
	}, []);

	const totalArcLengthMm = useMemo(() => {
		const raw = archCurve?.totalArcLengthMm;
		return raw !== undefined && Number.isFinite(raw) && raw > 0 ? raw : null;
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
		return totalArcLengthMm !== null ? totalArcLengthMm * 0.5 : null;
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
						crossSectionStepMm={crossSectionConfig.crossStepMm}
						onChangeCrossSectionStepMm={handleGridStepChange}
						sliceCount={crossSectionConfig.crossCount}
						onChangeSliceCount={handleGridCountChange}
						sliceThicknessMm={crossSectionConfig.crossThickMm}
						sliceWidthMm={crossSectionConfig.crossWidthMm}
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

	const projectionModeSwitch = onChangePanoProjectionMode ? (
		<CbctPanoProjectionModeSwitch
			panoProjectionMode={panoProjectionMode}
			onChangePanoProjectionMode={onChangePanoProjectionMode}
		/>
	) : undefined;

	return (
		<div
			className="flex-1 flex flex-col min-h-0 min-w-0 w-full h-full gap-1 p-0.5 bg-[var(--paper-soft)] overflow-x-hidden max-lg:overflow-y-auto"
			data-testid="cbct-workspace-panoramic-root"
		>
			{/* Compact Single-Row Panoramic Strip: Jaw + FDI Ribbon + Trough Select + Panel Toggle */}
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
								{(panoThicknessMm ?? 6.5).toFixed(1).replace(".", ",")} мм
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
					{!isCurvePanelOpen && projectionModeSwitch}

					{onSelectPanoTroughPreset && (
						<div className="w-[164px] shrink-0" data-testid="cbct-pano-trough-presets">
							<DenteSelect
								ariaLabel="Толщина фокального слоя ОПТГ"
								testId="cbct-pano-trough-select"
								value={panoTroughPreset}
								onChange={(next) => {
									if (isPanoTroughPresetValue(next)) {
										onSelectPanoTroughPreset(next);
									}
								}}
								className="[&>button]:h-7 [&>button]:min-h-[28px] max-md:[&>button]:h-11 max-md:[&>button]:min-h-[44px] [&>button]:px-2 [&>button]:text-[11px]"
								options={PANO_TROUGH_PRESET_OPTIONS}
							/>
						</div>
					)}

					{!isCurvePanelOpen && onToggleUnsharp && !onChangeSharpnessAmount && (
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

					{!isCurvePanelOpen && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsCurvePanelOpen(true)}
							aria-label="Открыть панель панорамы"
							data-testid="cbct-pano-panel-open-btn"
							className="h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] px-2 rounded-md text-[11px] whitespace-nowrap"
							leftIcon={<PanelRightOpen className="w-3.5 h-3.5 shrink-0" />}
						>
							Параметры
						</DenteButton>
					)}
				</div>
			</div>

			{/* Main Content: Viewports on left + collapsible curve panel on right (270px on desktop) */}
			<div className="flex-1 flex flex-col lg:flex-row min-h-0 min-w-0 w-full gap-1">
				<div className="flex-1 flex flex-col min-h-0 min-w-0 gap-1">
					{/* Top Row: Balanced OPG (7/12) + Axial Slice (5/12) on desktop; Mobile switches by active tab */}
					<div className="flex-1 min-h-0 max-lg:flex-none max-lg:h-[210px] grid grid-cols-1 lg:grid-cols-12 gap-1 min-w-0">
						<div
							className={`lg:col-span-7 flex-col min-h-0 min-w-0 w-full h-full relative rounded-md overflow-hidden border border-[var(--line)] bg-black shadow-sm ${
								mobileActiveTab === "panoramic" ? "flex" : "hidden lg:flex"
							}`}
							data-testid="cbct-panoramic-dominant-container"
						>
							{renderers.renderPanoramic("w-full h-full")}
							{volume && !volume.isProgressivePreview && archCurve && archCurve.splinePointsMm.length >= 2 && !activeCrossSection && (
								<div className="absolute inset-0 flex items-center justify-center bg-black/75 text-zinc-200 text-xs pointer-events-none z-20">
									<span>Строим панорамный снимок</span>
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

					{/* Bottom Row: 5 Transverse Alveolar Ridge Cross-Sections (-2, -1, pos мм, +1, +2) */}
					<div
						className={`flex-[0.78] max-lg:flex-1 max-lg:min-h-[240px] lg:min-h-0 flex-col min-w-0 w-full relative rounded-md overflow-hidden border border-[var(--line)] bg-[var(--paper)] ${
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
							sliceCount={crossSectionConfig.crossCount}
							onChangeSliceCount={handleGridCountChange}
							sliceThicknessMm={crossSectionConfig.crossThickMm}
							sliceWidthMm={crossSectionConfig.crossWidthMm}
							windowWidth={windowWidth}
							windowLevel={windowLevel}
							jawType={jawType}
							stripLayout="single_row_desktop"
							hideToolbar={isCurvePanelOpen}
						/>
					</div>
				</div>

				{isCurvePanelOpen && (
					<div className="shrink-0 w-full lg:w-[270px] lg:h-full max-lg:max-h-[420px] flex flex-col min-h-0">
						<CbctPanoramicCurvePanel
							volume={volume}
							archCurve={archCurve}
							onAutoDetectArch={onAutoDetectArch}
							onDrawArch={onDrawArch}
							isDrawingArch={isDrawingArch}
							onClearArch={onClearArch}
							panoTiltMode={panoTiltMode}
							onChangePanoTiltMode={onChangePanoTiltMode}
							panoThicknessMm={panoThicknessMm}
							onChangePanoThicknessMm={onChangePanoThicknessMm}
							panoTroughPreset={panoTroughPreset}
							sharpnessAmount={sharpnessAmount}
							onChangeSharpnessAmount={onChangeSharpnessAmount}
							isUnsharpActive={isUnsharpActive}
							onToggleUnsharp={onToggleUnsharp}
							projectionModeSlot={projectionModeSwitch}
							panoHeightMm={panoHeightMm}
							onChangePanoHeightMm={onChangePanoHeightMm}
							panoLayerOffsetMm={panoLayerOffsetMm}
							onChangePanoLayerOffsetMm={onChangePanoLayerOffsetMm}
							windowWidth={windowWidth}
							windowLevel={windowLevel}
							onChangeWindowWidth={onChangeWindowWidth}
							onChangeWindowLevel={onChangeWindowLevel}
							crossSectionConfig={crossSectionConfig}
							onChangeCrossSectionConfig={handleCrossSectionConfigChange}
							centerArcMm={effectiveCenterArcMm}
							totalArcLengthMm={totalArcLengthMm}
							nervePoints={nervePoints}
							displayNerveClearanceMm={displayNerveClearanceMm}
							onOpenEndoTab={onOpenEndoTab}
							displayBoneClass={displayBoneClass}
							displayMeanHU={displayMeanHU}
							displayTorque={displayTorque}
							onExportToPlan={handleExportToPlan}
							onOpenImplantTab={onOpenImplantTab}
							onCollapse={() => setIsCurvePanelOpen(false)}
							className="flex-1 min-h-0"
						/>
					</div>
				)}
			</div>
		</div>
	);
};
