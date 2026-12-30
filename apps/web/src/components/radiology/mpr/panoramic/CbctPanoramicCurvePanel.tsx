/**
 * CbctPanoramicCurvePanel.tsx — Правая клиническая панель режима «Панорама» (Oraxis CT 0.4.9+).
 * 0 мёртвых кнопок/вкладок, честный Empty State дуги, read-only О/У через computeAdaptiveTissueLevels.
 */

import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, PanelRightClose, Sparkles } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSlider } from "../../../ui";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../dentalCurveEngine";
import { computeOraxisDensityPresets } from "../windowPanel/cbctDensityPresets";
import {
	computeCrossSectionArcPositionsMm,
	type PanoCrossSectionSeriesConfig,
} from "./cbctCrossSectionSeriesMath";
import { CbctPanoramicCurveSlicesTab } from "./CbctPanoramicCurveSlicesTab";
import {
	formatArchCurveSummaryRu,
	formatSignedMmRu,
	formatWindowLevelReadoutRu,
	getAdaptiveLevelsReadonly,
	getArchControlPointCount,
	hasValidArchCurve,
} from "./cbctPanoramicCurvePanelMath";

export { formatArchCurveSummaryRu, formatWindowLevelReadoutRu, getArchControlPointCount, hasValidArchCurve };

export type PanoramicPanelTab = "curve" | "slices" | "canals" | "implants";
export type PanoTiltMode = "teeth" | "vertical";

export interface CbctPanoramicCurvePanelProps {
	readonly volume?: CbctVoxelVolume | null | undefined;
	readonly archCurve?: DentalArchCurve | null | undefined;
	readonly onAutoDetectArch?: (() => void) | undefined;
	readonly onDrawArch?: (() => void) | undefined;
	readonly isDrawingArch?: boolean | undefined;
	readonly onClearArch?: (() => void) | undefined;
	readonly panoTiltMode?: PanoTiltMode | undefined;
	readonly onChangePanoTiltMode?: ((mode: PanoTiltMode) => void) | undefined;
	readonly panoThicknessMm?: number | undefined;
	readonly onChangePanoThicknessMm?: ((thicknessMm: number) => void) | undefined;
	readonly panoTroughPreset?: "1mm" | "6.5mm" | "12mm" | "variable" | "25mm" | undefined;
	readonly sharpnessAmount?: number | undefined;
	readonly onChangeSharpnessAmount?: ((amount: number) => void) | undefined;
	readonly isUnsharpActive?: boolean | undefined;
	readonly onToggleUnsharp?: (() => void) | undefined;
	readonly projectionModeSlot?: React.ReactNode | undefined;
	readonly panoHeightMm?: number | undefined;
	readonly onChangePanoHeightMm?: ((heightMm: number) => void) | undefined;
	readonly panoLayerOffsetMm?: number | undefined;
	readonly onChangePanoLayerOffsetMm?: ((offsetMm: number) => void) | undefined;
	readonly windowWidth?: number | undefined;
	readonly windowLevel?: number | undefined;
	readonly onChangeWindowWidth?: ((w: number) => void) | undefined;
	readonly onChangeWindowLevel?: ((l: number) => void) | undefined;
	readonly crossSectionConfig: PanoCrossSectionSeriesConfig;
	readonly onChangeCrossSectionConfig: (next: PanoCrossSectionSeriesConfig) => void;
	readonly centerArcMm: number | null;
	readonly totalArcLengthMm: number | null;
	readonly nervePoints?: readonly Point3D[] | undefined;
	readonly displayNerveClearanceMm?: number | null | undefined;
	readonly onOpenEndoTab?: (() => void) | undefined;
	readonly displayBoneClass?: string | undefined;
	readonly displayMeanHU?: number | null | undefined;
	readonly displayTorque?: string | undefined;
	readonly onExportToPlan?: (() => void) | undefined;
	readonly onOpenImplantTab?: (() => void) | undefined;
	readonly onCollapse?: (() => void) | undefined;
	readonly initialTab?: PanoramicPanelTab | undefined;
	readonly initialWindowSectionOpen?: boolean | undefined;
	readonly className?: string | undefined;
}

const TILT_MODE_OPTIONS = [
	{ value: "teeth" as const, label: "По зубам", title: "Наклон слоя следует оси зубов вдоль дуги", testId: "cbct-pano-tilt-teeth" },
	{ value: "vertical" as const, label: "Отвесно", title: "Строго вертикальная поверхность без наклона по зубам", testId: "cbct-pano-tilt-vertical" },
] as const;

export const CbctPanoramicCurvePanel: React.FC<CbctPanoramicCurvePanelProps> = ({
	volume, archCurve, onAutoDetectArch, onDrawArch, isDrawingArch = false, onClearArch,
	panoTiltMode = "teeth", onChangePanoTiltMode, panoThicknessMm = 6.5, onChangePanoThicknessMm,
	panoTroughPreset, sharpnessAmount = 0, onChangeSharpnessAmount, isUnsharpActive = false, onToggleUnsharp,
	projectionModeSlot, panoHeightMm, onChangePanoHeightMm, panoLayerOffsetMm = 0, onChangePanoLayerOffsetMm,
	windowWidth, windowLevel, onChangeWindowWidth, onChangeWindowLevel,
	crossSectionConfig, onChangeCrossSectionConfig, centerArcMm, totalArcLengthMm,
	nervePoints, displayNerveClearanceMm, onOpenEndoTab,
	displayBoneClass, displayMeanHU, displayTorque, onExportToPlan, onOpenImplantTab,
	onCollapse, initialTab = "curve", initialWindowSectionOpen = false, className = "",
}) => {
	const [isArchSectionOpen, setIsArchSectionOpen] = useState(true);
	const [isWindowSectionOpen, setIsWindowSectionOpen] = useState(initialWindowSectionOpen);

	const hasMeasuredNerve =
		displayNerveClearanceMm !== undefined && displayNerveClearanceMm !== null && Number.isFinite(displayNerveClearanceMm);
	const hasCanalTab = Boolean(onOpenEndoTab || (nervePoints && nervePoints.length > 0) || hasMeasuredNerve);
	const hasMeasuredBone = Boolean(displayBoneClass && displayBoneClass !== "—" && displayBoneClass !== "unmeasured");
	const hasImplantTab = Boolean(onOpenImplantTab || onExportToPlan || hasMeasuredBone);

	const availableTabs = useMemo(() => {
		const list: Array<{ readonly value: PanoramicPanelTab; readonly label: string; readonly testId: string }> = [
			{ value: "curve", label: "Кривая", testId: "cbct-pano-tab-curve" },
			{ value: "slices", label: "Срезы", testId: "cbct-pano-tab-slices" },
		];
		if (hasCanalTab) list.push({ value: "canals", label: "Каналы", testId: "cbct-pano-tab-canals" });
		if (hasImplantTab) list.push({ value: "implants", label: "Имплантаты", testId: "cbct-pano-tab-implants" });
		return list;
	}, [hasCanalTab, hasImplantTab]);

	const [rawActiveTab, setRawActiveTab] = useState<PanoramicPanelTab>(initialTab);
	const activeTab: PanoramicPanelTab = availableTabs.some((t) => t.value === rawActiveTab) ? rawActiveTab : "curve";

	const adaptiveLevels = useMemo(() => getAdaptiveLevelsReadonly(volume), [volume]);
	const adaptiveViewPreset = useMemo(() => {
		if (!adaptiveLevels) return null;
		return computeOraxisDensityPresets(adaptiveLevels).find((p) => p.id === "view" && p.isAdaptive) ?? null;
	}, [adaptiveLevels]);

	const archSummaryText = useMemo(() => formatArchCurveSummaryRu(archCurve), [archCurve]);
	const abstainReasons = archCurve?.archAbstainReasonsRu ?? [];
	const showSmallFovNotice = Boolean(archCurve?.isSmallFov);
	const hasArchActions = Boolean(onAutoDetectArch || onDrawArch || onClearArch);

	const arcPositionsMm = useMemo(() => {
		if (centerArcMm === null || totalArcLengthMm === null || !Number.isFinite(centerArcMm) || !Number.isFinite(totalArcLengthMm) || totalArcLengthMm <= 0) {
			return [];
		}
		return computeCrossSectionArcPositionsMm(centerArcMm, totalArcLengthMm, crossSectionConfig);
	}, [centerArcMm, totalArcLengthMm, crossSectionConfig]);

	const hasAnyCurveControl = Boolean(
		onChangePanoTiltMode || onChangePanoThicknessMm || onChangeSharpnessAmount || onToggleUnsharp ||
			projectionModeSlot || (onChangePanoHeightMm && panoHeightMm !== undefined) || onChangePanoLayerOffsetMm,
	);

	return (
		<aside
			className={["flex flex-col min-h-0 min-w-0 w-full bg-[var(--paper-strong)] border border-[var(--line)] rounded-md text-[var(--ink)] select-none overflow-hidden", className].filter(Boolean).join(" ")}
			aria-label="Параметры панорамы"
			data-testid="cbct-panoramic-curve-panel"
		>
			<div className="shrink-0 h-9 px-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink)]">Панорама</span>
				{onCollapse && (
					<DenteButton
						type="button" variant="ghost" size="sm" onClick={onCollapse}
						aria-label="Свернуть панель панорамы" title="Свернуть панель панорамы"
						data-testid="cbct-pano-panel-collapse-btn"
						className="h-7 min-h-[28px] w-7 min-w-[28px] px-0 max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px]"
						leftIcon={<PanelRightClose className="w-3.5 h-3.5 shrink-0" />}
					/>
				)}
			</div>

			<div className="shrink-0 p-2 border-b border-[var(--line)]">
				{availableTabs.length <= 2 ? (
					<DenteSegmented<PanoramicPanelTab>
						size="sm" fullWidth ariaLabel="Разделы панели панорамы"
						value={activeTab} onChange={setRawActiveTab} options={availableTabs}
					/>
				) : (
					<div role="tablist" aria-label="Разделы панели панорамы" className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
						{availableTabs.map((tab) => {
							const isActive = tab.value === activeTab;
							return (
								<DenteButton
									key={tab.value} type="button" role="tab" variant="ghost" size="sm"
									aria-selected={isActive} data-testid={tab.testId} onClick={() => setRawActiveTab(tab.value)}
									className={`w-full h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] px-2 text-xs rounded-lg ${isActive ? "bg-[var(--paper)] text-[var(--ink)] font-semibold shadow-xs border border-[var(--line)]" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
								>
									{tab.label}
								</DenteButton>
							);
						})}
					</div>
				)}
			</div>

			<div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden divide-y divide-[var(--line)]">
				{activeTab === "curve" && (
					<>
						<section className="p-2.5 flex flex-col gap-2.5" data-testid="cbct-pano-arch-section">
							<DenteButton
								type="button" variant="ghost" size="sm" fullWidth
								onClick={() => setIsArchSectionOpen((prev) => !prev)} aria-expanded={isArchSectionOpen}
								data-testid="cbct-pano-arch-section-toggle"
								className="w-full justify-between h-7 min-h-[28px] max-md:min-h-[44px] px-0 hover:bg-transparent text-xs font-semibold text-[var(--ink)]"
								rightIcon={isArchSectionOpen ? <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
							>
								Кривая зубной дуги
							</DenteButton>

							{isArchSectionOpen && (
								<div className="flex flex-col gap-2.5 min-w-0">
									{hasArchActions && (
										<div className="flex flex-col gap-1.5" data-testid="cbct-pano-arch-actions">
											{onAutoDetectArch && (
												<DenteButton type="button" variant="primary" size="sm" fullWidth onClick={onAutoDetectArch} data-testid="cbct-pano-auto-arch-btn">
													Найти автоматически
												</DenteButton>
											)}
											{(onDrawArch || onClearArch) && (
												<div className="grid grid-cols-2 gap-1.5">
													{onDrawArch && (
														<DenteButton
															type="button" variant="secondary" size="sm" fullWidth aria-pressed={isDrawingArch}
															onClick={onDrawArch} data-testid="cbct-pano-draw-arch-btn"
															className={isDrawingArch ? "border-[var(--palette-teal-300)] text-[var(--palette-teal-200)] bg-[rgba(94,234,212,0.12)]" : ""}
														>
															Нарисовать
														</DenteButton>
													)}
													{onClearArch && (
														<DenteButton
															type="button" variant="ghost" size="sm" fullWidth onClick={onClearArch}
															className={!onDrawArch ? "col-span-2" : ""} data-testid="cbct-pano-clear-arch-btn"
														>
															Очистить
														</DenteButton>
													)}
												</div>
											)}
										</div>
									)}

									<div className="px-2 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-sans tabular-nums text-[var(--ink-2)]" data-testid="cbct-pano-arch-summary">
										{archSummaryText}
									</div>

									{(abstainReasons.length > 0 || showSmallFovNotice) && (
										<div className="px-2 py-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-[11px] leading-4 text-[var(--ink)] flex flex-col gap-1" role="status" data-testid="cbct-pano-arch-status-notice">
											{abstainReasons.map((reason, idx) => <span key={idx}>{reason}</span>)}
											{showSmallFovNotice && <span>Малое поле обзора — проверьте края дуги перед разметкой.</span>}
										</div>
									)}

									{hasAnyCurveControl && (
										<div className="flex flex-col gap-2.5 min-w-0">
											{onChangePanoTiltMode && (
												<div className="flex flex-col gap-1" data-testid="cbct-pano-tilt-control">
													<span className="text-xs font-medium text-[var(--ink-2)]">Наклон слоя</span>
													<DenteSegmented<PanoTiltMode>
														size="sm" fullWidth ariaLabel="Наклон слоя панорамы"
														value={panoTiltMode} onChange={onChangePanoTiltMode} options={TILT_MODE_OPTIONS}
													/>
												</div>
											)}
											{onChangePanoThicknessMm && (
												<DenteSlider
													label="Толщина слоя" min={1} max={25} step={0.5} value={panoThicknessMm}
													formatValue={(v) => `${v.toFixed(1).replace(".", ",")} мм`}
													hint={panoTroughPreset === "variable" ? "Слой подбирается по дуге" : undefined}
													onChange={onChangePanoThicknessMm} testId="cbct-pano-thickness-slider"
												/>
											)}
											{onChangeSharpnessAmount ? (
												<DenteSlider
													label="Чёткость" min={0} max={3} step={0.1} value={sharpnessAmount}
													formatValue={(v) => v.toFixed(2).replace(".", ",")}
													onChange={onChangeSharpnessAmount} testId="cbct-pano-sharpness-slider"
												/>
											) : onToggleUnsharp ? (
												<div className="flex items-center justify-between gap-2">
													<span className="text-xs font-medium text-[var(--ink-2)]">Чёткость</span>
													<DenteButton
														type="button" variant="secondary" size="sm" onClick={onToggleUnsharp}
														aria-pressed={isUnsharpActive} data-testid="cbct-pano-unsharp-toggle-btn"
														title={isUnsharpActive ? "Усиление резкости включено" : "Усилить резкость панорамного снимка"}
														className={isUnsharpActive ? "h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] px-2.5 text-xs bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.55)] font-semibold" : "h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] px-2.5 text-xs text-[var(--ink-muted)]"}
														leftIcon={<Sparkles className={`w-3.5 h-3.5 shrink-0 ${isUnsharpActive ? "text-[var(--palette-teal-200)]" : "text-[var(--ink-muted)]"}`} />}
													>
														Резкость
													</DenteButton>
												</div>
											) : null}
											{projectionModeSlot && (
												<div className="flex flex-col gap-1" data-testid="cbct-pano-layer-mode-control">
													<span className="text-xs font-medium text-[var(--ink-2)]">Слой</span>
													{projectionModeSlot}
												</div>
											)}
											{onChangePanoHeightMm && panoHeightMm !== undefined && (
												<DenteSlider
													label="Высота" min={40} max={160} step={1} value={panoHeightMm}
													formatValue={(v) => `${Math.round(v)} мм`}
													onChange={onChangePanoHeightMm} testId="cbct-pano-height-slider"
												/>
											)}
											{onChangePanoLayerOffsetMm && (
												<DenteSlider
													label="Сдвиг слоя" min={-10} max={10} step={0.5} value={panoLayerOffsetMm}
													formatValue={formatSignedMmRu}
													onChange={onChangePanoLayerOffsetMm} testId="cbct-pano-layer-offset-slider"
												/>
											)}
										</div>
									)}
								</div>
							)}
						</section>

						<section className="p-2.5 flex flex-col gap-2" data-testid="cbct-pano-wl-section">
							<DenteButton
								type="button" variant="ghost" size="sm" fullWidth
								onClick={() => setIsWindowSectionOpen((prev) => !prev)} aria-expanded={isWindowSectionOpen}
								data-testid="cbct-pano-wl-section-toggle"
								className="w-full justify-between h-7 min-h-[28px] max-md:min-h-[44px] px-0 hover:bg-transparent text-xs font-semibold text-[var(--ink)]"
								rightIcon={
									<span className="inline-flex items-center gap-1.5 shrink-0">
										<span className="font-mono tabular-nums text-[11px] font-medium text-[var(--ink-muted)]" data-testid="cbct-pano-wl-readout">
											{formatWindowLevelReadoutRu(windowWidth, windowLevel)}
										</span>
										{isWindowSectionOpen ? <ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
									</span>
								}
							>
								Окно и уровень
							</DenteButton>

							{isWindowSectionOpen && (
								<div className="flex flex-col gap-2 text-xs text-[var(--ink-2)]" data-testid="cbct-pano-wl-body">
									{adaptiveViewPreset ? (
										<>
											<div className="px-2 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-2" data-testid="cbct-pano-adaptive-wl-hint">
												<span className="text-[var(--ink-muted)]">По снимку</span>
												<span className="font-mono tabular-nums text-[var(--ink)] font-medium">
													{formatWindowLevelReadoutRu(adaptiveViewPreset.windowWidth, adaptiveViewPreset.windowLevel)}
												</span>
											</div>
											{onChangeWindowWidth && onChangeWindowLevel && (
												<DenteButton
													type="button" variant="secondary" size="sm" fullWidth
													onClick={() => {
														onChangeWindowWidth(adaptiveViewPreset.windowWidth);
														onChangeWindowLevel(adaptiveViewPreset.windowLevel);
													}}
													data-testid="cbct-pano-apply-adaptive-wl-btn"
												>
													Применить обзор
												</DenteButton>
											)}
										</>
									) : (
										<span className="text-[11px] text-[var(--ink-muted)]">
											Откройте полный объём КТ, чтобы рассчитать обзорное окно.
										</span>
									)}
								</div>
							)}
						</section>
					</>
				)}

				{activeTab === "slices" && (
					<CbctPanoramicCurveSlicesTab config={crossSectionConfig} onChangeConfig={onChangeCrossSectionConfig} arcPositionsMm={arcPositionsMm} />
				)}

				{activeTab === "canals" && hasCanalTab && (
					<section className="p-2.5 flex flex-col gap-2.5 text-xs" data-testid="cbct-pano-canals-panel">
						<div className="px-2 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-1">
							<span className="text-[var(--ink-muted)]">Нижнечелюстной канал</span>
							<span className="font-mono tabular-nums text-[var(--ink)] font-medium">
								{hasMeasuredNerve
									? `Отступ ${displayNerveClearanceMm.toFixed(1).replace(".", ",")} мм`
									: nervePoints && nervePoints.length > 0 ? `Точек разметки: ${nervePoints.length}` : "Канал не размечен"}
							</span>
						</div>
						{onOpenEndoTab && (
							<DenteButton type="button" variant="secondary" size="sm" fullWidth onClick={onOpenEndoTab} data-testid="cbct-pano-open-endo-btn">
								Открыть эндодонтию
							</DenteButton>
						)}
					</section>
				)}

				{activeTab === "implants" && hasImplantTab && (
					<section className="p-2.5 flex flex-col gap-2.5 text-xs" data-testid="cbct-pano-implants-panel">
						<div className="px-2 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-1">
							<div className="flex items-center justify-between gap-2">
								<span className="text-[var(--ink-muted)]">Класс кости</span>
								<span className="font-medium text-[var(--ink)]">{hasMeasuredBone ? displayBoneClass : "Не измерено"}</span>
							</div>
							{displayMeanHU !== undefined && displayMeanHU !== null && Number.isFinite(displayMeanHU) && (
								<div className="flex items-center justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Плотность</span>
									<span className="font-mono tabular-nums text-[var(--ink)]">{Math.round(displayMeanHU)} HU</span>
								</div>
							)}
							{displayTorque && displayTorque !== "—" && (
								<div className="flex items-center justify-between gap-2">
									<span className="text-[var(--ink-muted)]">Усилие</span>
									<span className="font-mono tabular-nums text-[var(--ink)]">{displayTorque}</span>
								</div>
							)}
						</div>
						{onOpenImplantTab && (
							<DenteButton type="button" variant="secondary" size="sm" fullWidth onClick={onOpenImplantTab} data-testid="cbct-pano-open-implant-btn">
								Открыть имплантацию
							</DenteButton>
						)}
						{onExportToPlan && (
							<DenteButton type="button" variant="secondary" size="sm" fullWidth onClick={onExportToPlan} data-testid="cbct-pano-export-plan-btn">
								Добавить в план
							</DenteButton>
						)}
					</section>
				)}
			</div>
		</aside>
	);
};
