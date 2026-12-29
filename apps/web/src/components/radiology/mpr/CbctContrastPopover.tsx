import { Sliders } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import type { CbctInterpolationMethod } from "../cbctLutMath";
import { type CbctVoxelVolume, type SlabProjectionMode } from "../cbctMprMath";
import {
	computeAdaptiveTissueLevels,
	type AdaptiveTissueLevelsResult,
} from "./cbctHistogramLevels";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DenteButton, DenteCheckbox, DenteSegmented, DenteSlider } from "../../ui";
import {
	CbctViewportWindowOverrideBadge,
	CbctWindowHistogramControl,
	computeOraxisDensityPresets,
	resolveAdaptiveWindowBounds,
} from "./windowPanel";

export { CbctViewportWindowOverrideBadge } from "./windowPanel";

export interface CbctContrastPopoverProps {
	readonly isOpen?: boolean | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly mobileSheet?: boolean | undefined;
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly tissueLevels?: AdaptiveTissueLevelsResult | null | undefined;
	readonly histogramBins?: readonly number[] | null | undefined;
	readonly histogramRangeMin?: number | undefined;
	readonly histogramRangeMax?: number | undefined;
	readonly activePresetId?: string | undefined;
	readonly onSelectClinicalPreset?: ((presetId: string) => void) | undefined;
	readonly onSelectPreset?: ((presetId: string) => void) | undefined;
	readonly windowWidth: number;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly windowLevel: number;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly windowScope?: "all" | "active" | undefined;
	readonly onChangeWindowScope?: ((scope: "all" | "active") => void) | undefined;
	readonly activeViewportLabel?: string | undefined;
	readonly onResetViewportWindow?: (() => void) | undefined;
	readonly slabThicknessMm: number;
	readonly onChangeSlabThicknessMm?: ((th: number) => void) | undefined;
	readonly slabMode: SlabProjectionMode;
	readonly onChangeSlabMode?: ((mode: SlabProjectionMode) => void) | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly onChangePanoThicknessMm?: ((th: number) => void) | undefined;
	readonly panoTroughPreset?: "1mm" | "12mm" | "variable" | "25mm" | undefined;
	readonly onSelectPanoTroughPreset?: ((preset: "1mm" | "12mm" | "variable" | "25mm") => void) | undefined;
	readonly isUnsharpActive?: boolean | undefined;
	readonly onToggleUnsharp?: (() => void) | undefined;
	readonly gamma?: number | undefined;
	readonly onChangeGamma?: ((g: number) => void) | undefined;
	readonly denoiseAmount?: number | undefined;
	readonly onChangeDenoiseAmount?: ((amount: number) => void) | undefined;
	readonly sharpenAmount?: number | undefined;
	readonly onChangeSharpenAmount?: ((amount: number) => void) | undefined;
	readonly interpolationMethod?: CbctInterpolationMethod | undefined;
	readonly onChangeInterpolationMethod?: ((method: CbctInterpolationMethod) => void) | undefined;
	readonly invertColors?: boolean | undefined;
	readonly onToggleInvertColors?: (() => void) | undefined;
	readonly colorMap?: string | undefined;
	readonly onSelectColorMap?: ((mode: string) => void) | undefined;
	readonly metalArtifactReduction?: boolean | undefined;
	readonly onToggleMetalArtifactReduction?: ((next: boolean) => void) | undefined;
}

export function formatSlabModeLabel(mode: SlabProjectionMode): string {
	switch (mode) {
		case "single":
			return "Тонкий";
		case "average":
			return "Мягкий";
		case "sum":
			return "Сумма";
		case "minip":
			return "Воздушный";
		case "mip":
			return "MIP";
	}
}

const SLAB_MODE_OPTIONS: ReadonlyArray<{
	readonly id: SlabProjectionMode;
	readonly label: string;
	readonly title: string;
}> = [
	{
		id: "single",
		label: "Тонкий",
		title: "Одиночный тонкий чистый срез без наслоений",
	},
	{
		id: "average",
		label: "Интеграл",
		title: "Усреднение плотностей по толщине слоя",
	},
	{
		id: "mip",
		label: "MIP",
		title: "Максимальная интенсивность для костных ориентиров",
	},
	{
		id: "sum",
		label: "Сумма",
		title: "Рентгеновская суммация плотностей вдоль толстого слоя",
	},
];

const UI_LEVELS_MAX_SAMPLES = 65_536;

interface CachedLevelsEntry {
	readonly length: number;
	readonly signature: number;
	readonly levels: AdaptiveTissueLevelsResult;
}

const levelsByVolumeDataCache = new WeakMap<object, CachedLevelsEntry>();

function resolveAdaptiveLevelsCached(
	volume: CbctVoxelVolume | null | undefined,
	explicitLevels: AdaptiveTissueLevelsResult | null | undefined,
): AdaptiveTissueLevelsResult | null {
	if (explicitLevels) return explicitLevels;
	if (!volume?.data || volume.isDisposed || volume.data.length === 0) {
		return null;
	}
	const data = volume.data;
	const len = data.length;
	const first = data[0] ?? 0;
	const mid = data[len >> 1] ?? 0;
	const last = data[len - 1] ?? 0;
	const signature = first * 31 + mid * 17 + last;
	const cached = levelsByVolumeDataCache.get(data);
	if (cached && cached.length === len && cached.signature === signature) {
		return cached.levels;
	}
	const computed = computeAdaptiveTissueLevels(data, {
		dimensions: volume.dimensions,
		maxSamples: UI_LEVELS_MAX_SAMPLES,
	});
	levelsByVolumeDataCache.set(data, { length: len, signature, levels: computed });
	return computed;
}

export const CbctContrastPopover: React.FC<CbctContrastPopoverProps> = ({
	isOpen = true,
	onClose,
	mobileSheet = false,
	volume,
	tissueLevels,
	histogramBins,
	histogramRangeMin,
	histogramRangeMax,
	activePresetId,
	onSelectClinicalPreset,
	onSelectPreset,
	windowWidth,
	onChangeWindowWidth,
	windowLevel,
	onChangeWindowLevel,
	windowScope = "all",
	onChangeWindowScope,
	activeViewportLabel,
	onResetViewportWindow,
	slabThicknessMm,
	onChangeSlabThicknessMm,
	slabMode,
	onChangeSlabMode,
	panoThicknessMm = 12.0,
	onChangePanoThicknessMm,
	panoTroughPreset,
	onSelectPanoTroughPreset,
	isUnsharpActive,
	onToggleUnsharp,
	gamma = 1.0,
	onChangeGamma,
	denoiseAmount = 0,
	onChangeDenoiseAmount,
	sharpenAmount = 0,
	onChangeSharpenAmount,
	interpolationMethod,
	onChangeInterpolationMethod,
	invertColors = false,
	onToggleInvertColors,
	colorMap = "grayscale",
	onSelectColorMap,
	metalArtifactReduction = false,
	onToggleMetalArtifactReduction,
}) => {
	if (!isOpen) return null;

	const handleSelectPreset = onSelectPreset ?? onSelectClinicalPreset;
	const effectiveLevels = resolveAdaptiveLevelsCached(volume, tissueLevels);
	const densityPresets = computeOraxisDensityPresets(effectiveLevels);
	const sliderBounds = resolveAdaptiveWindowBounds(effectiveLevels, windowWidth, windowLevel);
	const isUnsignedRawScale = Boolean(effectiveLevels && effectiveLevels.min >= 0 && effectiveLevels.max > 500);
	const windowUnit = isUnsignedRawScale ? undefined : "HU";

	const handleOpenTuner = () => {
		const url = new URL(window.location.href);
		url.searchParams.set("cbct", "tuner");
		window.history.pushState({}, "", url.toString());
		useModalOrchestratorStore.getState().open({ kind: "cbct_direct" });
	};

	const isVariableTrough = panoTroughPreset === "variable";
	const handlePanoThicknessSliderChange = (nextMm: number) => {
		if (isVariableTrough) {
			const fixedPreset =
				Math.abs(nextMm - 1.0) <= 0.15
					? "1mm"
					: Math.abs(nextMm - 25.0) <= 0.5
						? "25mm"
						: "12mm";
			onSelectPanoTroughPreset?.(fixedPreset);
		}
		onChangePanoThicknessMm?.(nextMm);
	};

	const handleReset = () => {
		const viewPreset = densityPresets.find((p) => p.id === "view");
		handleSelectPreset?.(effectiveLevels ? "view" : "standard");
		onChangeWindowWidth?.(effectiveLevels && viewPreset ? viewPreset.windowWidth : 4025);
		onChangeWindowLevel?.(effectiveLevels && viewPreset ? viewPreset.windowLevel : 525);
		if (windowScope === "active") {
			onResetViewportWindow?.();
		}
		onChangeSlabThicknessMm?.(1.0);
		onChangeSlabMode?.("single");
		if (isVariableTrough) {
			onSelectPanoTroughPreset?.("12mm");
		}
		onChangePanoThicknessMm?.(12.0);
		onChangeGamma?.(1.0);
		onChangeDenoiseAmount?.(0);
		onChangeSharpenAmount?.(0);
		onToggleMetalArtifactReduction?.(false);
		if (invertColors) {
			onToggleInvertColors?.();
		}
		if (colorMap !== "grayscale") {
			onSelectColorMap?.("grayscale");
		}
	};

	const formatThicknessMm = (mm: number): string =>
		`${String(mm).replace(".", ",")} мм`;

	const scopeHintText =
		windowScope === "active"
			? activeViewportLabel
				? `«${activeViewportLabel}»: своё окно и уровень. Остальные окна не меняются.`
				: "Только текущее окно: своё окно и уровень. Остальные окна не меняются."
			: "Все окна · с Alt только одно окно";

	const isCubicInterpolation =
		interpolationMethod === "catmull_rom" || interpolationMethod === "b_spline";
	const isDensityColorActive = colorMap === "bone_density";

	const hasQualityControls = Boolean(
		onChangeSharpenAmount ||
			onChangeDenoiseAmount ||
			onChangeGamma ||
			onChangeInterpolationMethod ||
			onToggleInvertColors ||
			onSelectColorMap ||
			onToggleMetalArtifactReduction ||
			onToggleUnsharp,
	);

	const controlsBody = (
		<>
			{/* Блок 1: Окно (область действия + 8 адаптивных пресетов + живая гистограмма + Ширина/Уровень) */}
			<div className="flex flex-col gap-2.5">
				{onChangeWindowScope && (
					<div className="flex flex-col gap-1.5" data-testid="cbct-wl-scope-segmented">
						<DenteSegmented<"all" | "active">
							size="sm"
							fullWidth
							ariaLabel="Применение окна и уровня"
							value={windowScope}
							onChange={onChangeWindowScope}
							options={[
								{ value: "all", label: "Все окна", testId: "cbct-wl-scope-all" },
								{ value: "active", label: "Это окно", testId: "cbct-wl-scope-active" },
							]}
						/>
						<div className="flex items-center justify-between gap-2 min-h-[20px]">
							<span
								className="text-[11px] leading-4 text-[var(--ink-muted)]"
								data-testid="cbct-wl-scope-hint"
							>
								{scopeHintText}
							</span>
							{windowScope === "active" && onResetViewportWindow && (
								<CbctViewportWindowOverrideBadge
									viewportLabel={activeViewportLabel ?? "текущее окно"}
									onReset={onResetViewportWindow}
								/>
							)}
						</div>
					</div>
				)}

				<div className="flex flex-col gap-1.5">
					<span className="text-xs font-semibold text-[#cbd5e1]">
						Пресеты плотности
					</span>
					<div
						className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
						data-testid="cbct-density-presets-grid"
					>
						{densityPresets.map((pr) => {
							const isSelected =
								activePresetId === pr.id ||
								(activePresetId === undefined &&
									Math.abs(windowWidth - pr.windowWidth) <= 50 &&
									Math.abs(windowLevel - pr.windowLevel) <= 30);
							return (
								<DenteButton
									key={pr.id}
									type="button"
									variant="secondary"
									size="sm"
									aria-pressed={isSelected}
									onClick={() => {
										handleSelectPreset?.(pr.id);
										onChangeWindowWidth?.(pr.windowWidth);
										onChangeWindowLevel?.(pr.windowLevel);
										onChangeSlabThicknessMm?.(pr.slabThicknessMm);
										onChangeSlabMode?.(pr.slabMode);
										onChangePanoThicknessMm?.(pr.panoThicknessMm);
									}}
									className={`h-8 min-h-[32px] max-md:min-h-[44px] max-md:h-11 px-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap w-full ${
										isSelected
											? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] [&.dente-ui-btn]:text-[#f1f5f9] shadow-[inset_0_0_0_1px_rgba(20,184,166,0.4)] font-semibold"
											: "[&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#e2e8f0] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
									}`}
									title={pr.descriptionRu}
									data-testid={pr.testId}
								>
									<span>{pr.label}</span>
								</DenteButton>
							);
						})}
					</div>
				</div>

				<CbctWindowHistogramControl
					volume={volume}
					levels={effectiveLevels}
					bins={histogramBins}
					rangeMin={histogramRangeMin}
					rangeMax={histogramRangeMax}
					windowWidth={windowWidth}
					windowLevel={windowLevel}
					onChangeWindowWidth={onChangeWindowWidth}
					onChangeWindowLevel={onChangeWindowLevel}
				/>

				<DenteSlider
					label="Ширина"
					min={sliderBounds.wwMin}
					max={sliderBounds.wwMax}
					step={sliderBounds.wwStep}
					value={windowWidth}
					unit={windowUnit}
					onChange={(val) => onChangeWindowWidth?.(val)}
					showMinMax
					testId="cbct-header-slider-ww"
				/>

				<DenteSlider
					label="Уровень"
					min={sliderBounds.wlMin}
					max={sliderBounds.wlMax}
					step={sliderBounds.wlStep}
					value={windowLevel}
					unit={windowUnit}
					onChange={(val) => onChangeWindowLevel?.(val)}
					showMinMax
					testId="cbct-header-slider-wl"
				/>
			</div>

			{/* Блок 2: Качество изображения (строго без неактивных заглушек) */}
			{hasQualityControls && (
				<div
					className="flex flex-col gap-2 pt-2.5 border-t border-[var(--line)]"
					data-testid="cbct-image-quality-section"
				>
					<span className="text-xs font-semibold text-[#cbd5e1]">
						Качество изображения
					</span>
					{onChangeSharpenAmount && (
						<DenteSlider
							label="Резкость"
							min={0}
							max={1}
							step={0.05}
							value={sharpenAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeSharpenAmount}
							showMinMax
							testId="cbct-header-slider-sharpen"
						/>
					)}
					{onChangeDenoiseAmount && (
						<DenteSlider
							label="Шумоподавление"
							min={0}
							max={1}
							step={0.05}
							value={denoiseAmount}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={onChangeDenoiseAmount}
							showMinMax
							testId="cbct-header-slider-denoise"
						/>
					)}
					{onChangeGamma && (
						<DenteSlider
							label="Гамма"
							min={0.4}
							max={2.4}
							step={0.05}
							value={gamma}
							formatValue={(val) => val.toFixed(2).replace(".", ",")}
							onChange={onChangeGamma}
							showMinMax
							testId="cbct-header-slider-gamma"
						/>
					)}
					<div className="flex flex-col gap-1.5 pt-0.5">
						{onChangeInterpolationMethod && (
							<DenteCheckbox
								checked={isCubicInterpolation}
								onCheckedChange={(checked) =>
									onChangeInterpolationMethod(checked ? "catmull_rom" : "bilinear")
								}
								label="Кубическая интерполяция"
								data-testid="cbct-header-toggle-cubic-interp"
							/>
						)}
						{onToggleInvertColors && (
							<DenteCheckbox
								checked={Boolean(invertColors)}
								onCheckedChange={() => onToggleInvertColors()}
								label="Инверсия"
								data-testid="cbct-header-toggle-invert"
							/>
						)}
						{onSelectColorMap && (
							<DenteCheckbox
								checked={isDensityColorActive}
								onCheckedChange={(checked) =>
									onSelectColorMap(checked ? "bone_density" : "grayscale")
								}
								label="Цвет по плотности"
								data-testid="cbct-header-toggle-density-color"
							/>
						)}
						{onToggleMetalArtifactReduction && (
							<DenteCheckbox
								checked={Boolean(metalArtifactReduction)}
								onCheckedChange={onToggleMetalArtifactReduction}
								label="Меньше полос от металла"
								data-testid="cbct-header-toggle-metal-reduction"
							/>
						)}
						{!onChangeSharpenAmount && onToggleUnsharp && (
							<DenteCheckbox
								checked={Boolean(isUnsharpActive)}
								onCheckedChange={() => onToggleUnsharp()}
								label="Повысить резкость"
								data-testid="cbct-header-toggle-unsharp"
							/>
						)}
					</div>
				</div>
			)}

			{/* Блок 3: Толщина и режим среза */}
			{(onChangeSlabThicknessMm || onChangePanoThicknessMm || onChangeSlabMode) && (
				<div className="flex flex-col gap-2.5 pt-2.5 border-t border-[var(--line)]">
					{onChangeSlabThicknessMm && (
						<div className="flex flex-col gap-1.5">
							<div className="flex justify-between items-center text-xs font-semibold text-[#cbd5e1]">
								<span>Толщина среза</span>
								<span className="font-sans tabular-nums text-[#99f6e4] font-semibold">
									{formatThicknessMm(slabThicknessMm)}
								</span>
							</div>
							<div className="grid grid-cols-3 gap-1.5">
								{[0.5, 1.0, 2.0, 3.0, 5.0, 10.0].map((th) => {
									const isCur = Math.abs(slabThicknessMm - th) < 0.05;
									return (
										<DenteButton
											key={th}
											type="button"
											variant="secondary"
											size="sm"
											aria-pressed={isCur}
											onClick={() => onChangeSlabThicknessMm(th)}
											className={`h-8 min-h-[32px] max-md:h-11 max-md:min-h-[44px] py-0.5 px-2.5 rounded-xl text-center text-xs font-medium font-sans tabular-nums w-full whitespace-nowrap ${
												isCur
													? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] shadow-[inset_0_0_0_1px_rgba(20,184,166,0.4)] font-semibold"
													: "[&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
											}`}
											data-testid={`cbct-header-slab-thickness-${th}`}
											title={`Толщина среза ${formatThicknessMm(th)}`}
										>
											{formatThicknessMm(th)}
										</DenteButton>
									);
								})}
							</div>
						</div>
					)}

					{onChangePanoThicknessMm && (
						<DenteSlider
							label="Слой панорамы"
							min={1.0}
							max={25.0}
							step={0.5}
							value={panoThicknessMm ?? 12.0}
							unit="мм"
							formatValue={(val) => val.toFixed(1).replace(".", ",")}
							onChange={handlePanoThicknessSliderChange}
							hint={
								isVariableTrough
									? "Сейчас слой подбирается по дуге. Сдвиг задаст общую толщину вручную."
									: undefined
							}
							showMinMax
							testId="cbct-header-slider-pano-thickness"
							ariaLabel="Слой панорамы от 1,0 до 25,0 мм"
						/>
					)}

					{onChangeSlabMode && (
						<div className="flex flex-col gap-1.5">
							<span className="text-xs font-semibold text-[#cbd5e1]">
								Режим среза
							</span>
							<div className="grid grid-cols-2 gap-1.5">
								{SLAB_MODE_OPTIONS.map((m) => {
									const isCur = slabMode === m.id;
									return (
										<DenteButton
											key={m.id}
											type="button"
											variant="secondary"
											size="sm"
											aria-pressed={isCur}
											onClick={() => onChangeSlabMode(m.id)}
											className={`h-8 min-h-[32px] max-md:h-11 max-md:min-h-[44px] py-1 px-2.5 rounded-xl text-center text-xs font-medium w-full whitespace-nowrap ${
												isCur
													? "[&.dente-ui-btn]:bg-[rgba(13,148,136,0.28)] [&.dente-ui-btn]:text-[#f1f5f9] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[#14b8a6] shadow-[inset_0_0_0_1px_rgba(20,184,166,0.4)] font-semibold"
													: "[&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:text-[#e2e8f0] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
											}`}
											title={m.title}
											data-testid={`cbct-header-slab-mode-${m.id}`}
										>
											{m.label}
										</DenteButton>
									);
								})}
							</div>
						</div>
					)}
				</div>
			)}
		</>
	);

	if (mobileSheet && typeof document !== "undefined") {
		return createPortal(
			<div
				data-radiology-darkroom="true"
				data-theme="dark"
				style={{ colorScheme: "dark" }}
			>
				<MobileBottomSheet
					isOpen={isOpen}
					onClose={onClose ?? (() => {})}
					title="Окно и качество изображения"
					testId="cbct-contrast-sheet"
					footer={
						<div className="flex items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={handleReset}
								className="min-h-[44px] h-11 px-4 rounded-xl flex-1"
							>
								Сбросить
							</DenteButton>
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								onClick={() => onClose?.()}
								className="min-h-[44px] h-11 px-4 rounded-xl flex-1"
							>
								Готово
							</DenteButton>
						</div>
					}
				>
					<div
						className="flex flex-col gap-3.5 pb-5 text-[var(--ink)]"
						data-testid="cbct-contrast-controls-popover"
					>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							fullWidth
							onClick={handleOpenTuner}
							className="min-h-[44px] h-11 px-3 rounded-xl text-sm font-medium [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#e2e8f0] hover:[&.dente-ui-btn]:bg-[rgba(255,255,255,0.11)]"
							title="Открыть ручную настройку КЛКТ"
							data-testid="cbct-header-tuner-btn"
							leftIcon={<Sliders className="w-4 h-4 text-[#5eead4]" />}
						>
							Ручная настройка
						</DenteButton>
						{controlsBody}
					</div>
				</MobileBottomSheet>
			</div>,
			document.body,
		);
	}

	return (
		<div
			data-radiology-darkroom="true"
			data-theme="dark"
			style={{ colorScheme: "dark" }}
			className="absolute right-0 top-full mt-1.5 w-[calc(100vw-24px)] sm:w-[496px] max-w-[min(512px,calc(100vw-24px))] max-h-[calc(100vh-80px)] overflow-y-auto bg-[#0f1614] border border-[var(--line-strong)] rounded-xl shadow-2xl p-3 z-50 block space-y-2.5 text-[var(--ink)]"
			data-testid="cbct-contrast-controls-popover"
		>
			<div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--ink)] border-b border-[var(--line)] pb-1.5">
				<span className="flex items-center gap-1.5">
					<Sliders className="w-3.5 h-3.5 text-[#5eead4]" />
					Настройка яркости и контраста
				</span>
				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleOpenTuner}
						className="h-8 min-h-[32px] px-2.5 py-0.5 text-[11px] font-semibold [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#99f6e4]"
						title="Открыть ручную настройку КЛКТ"
						data-testid="cbct-header-tuner-btn"
					>
						Настройка
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReset}
						className="h-8 min-h-[32px] px-2.5 py-0.5 text-[11px] [&.dente-ui-btn]:bg-[rgba(255,255,255,0.06)] [&.dente-ui-btn]:border [&.dente-ui-btn]:border-[rgba(255,255,255,0.16)] [&.dente-ui-btn]:text-[#e2e8f0]"
						title="Сбросить настройки яркости и контраста к стандартным"
					>
						Сбросить
					</DenteButton>
				</div>
			</div>
			{controlsBody}
		</div>
	);
};
