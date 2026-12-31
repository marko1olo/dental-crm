/**
 * CbctRightSidebar.tsx — Единая 310px правая консоль хирурга/эндодонтиста (Romexis/BlueSkyPlan, <= 3 блоков + 1 Primary CTA).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Printer, X } from "lucide-react";
import type { MultiImplantFixtureInput, PlannedImplant3D } from "@dental/shared/radiology";
import type { CbctInspectorSection, CbctRightSidebarProps } from "./sidebar/CbctSidebarTypes";
import { CbctSidebarRidgeCaliperPanel } from "./sidebar/CbctSidebarRidgeCaliperPanel";
import { CbctSidebarImplantSafetyPanel } from "./sidebar/CbctSidebarImplantSafetyPanel";
import { CbctInitialScoutPanel } from "./sidebar/CbctInitialScoutPanel";
import { CbctV33dDigitalLabPanel } from "./modules/v33d/CbctV33dDigitalLabPanel";
import { CbctV33dEndoSubpanel } from "./modules/v33d/CbctV33dSinusEndoSubpanel";
import { CbctLesionVolumeCard } from "./CbctLesionVolumeCard";
import type { LesionSegmentationResult } from "./cbctLesionVolume3D";
import { CbctMeasurementsPanel } from "./measurements/CbctMeasurementsPanel";
import { evaluateCbctVoxelSpacing } from "./cbctFovAwareness";
import { CbctNerveSidebarSection } from "./CbctNerveSidebarSection";
import { CbctFullArchToothMapPanel } from "./toothArch/CbctFullArchToothMapPanel";
import { traceMandibularCanalAutoPath } from "./cbctNerveAutoPath";
import { publishCbctCrosshairSnapshot } from "./cbctTools3DActions";
import { ImplantPoseControls } from "./workspaces/modules/implant/ImplantPoseControls";
import { IMPLANT_BRANDS } from "./workspaces/modules/implant/implantWorkspaceTypes";
import { auditSurgicalSleeveCollisions } from "../implantCorticalAndSleeveEngine";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DARKROOM_TOKEN_SCOPE } from "../../imaging/darkroomTokens";
import { DenteButton, DenteSegmented, DenteSelect } from "../../ui";
import "./sidebar/cbctSidebarMobileSheet.css";

export type { CbctInspectorSection, CbctRightSidebarProps } from "./sidebar/CbctSidebarTypes";

const FDI_ALL_TEETH = [
	18, 17, 16, 15, 14, 13, 12, 11,
	21, 22, 23, 24, 25, 26, 27, 28,
	48, 47, 46, 45, 44, 43, 42, 41,
	31, 32, 33, 34, 35, 36, 37, 38,
] as const;

const SIDEBAR_DIAMETERS = [3.3, 3.5, 4.0, 4.5, 5.0] as const;
const SIDEBAR_LENGTHS = [7.0, 8.5, 10.0, 11.5, 13.0] as const;

export const CbctRightSidebar: React.FC<CbctRightSidebarProps> = (props) => {
	const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
		typeof window !== "undefined" ? window.innerWidth < 768 : false,
	);
	const [isLabAccordionOpen, setIsLabAccordionOpen] = useState<boolean>(false);
	const [internalSection, setInternalSection] = useState<CbctInspectorSection>("plan");
	const [internalLesionResult, setInternalLesionResult] = useState<LesionSegmentationResult | null>(null);
	const [nerveAutoTraceNoticeRu, setNerveAutoTraceNoticeRu] = useState<string | null>(null);
	const nerveTraceAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const onResize = () => setIsMobileViewport(window.innerWidth < 768);
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const {
		isSidebarOpen,
		setIsSidebarOpen,
		studioMode,
		volume,
		activeCrossSection,
		studyId,
		patientId,
		archCurve,
		jawType,
		onSwitchJaw,
		onApplyArchCurve,
		crosshairMm,
		onChangeCrosshairMm,
		onStlOverlayReady,
		handleSelectTooth,
		activeCaliper,
		ridgeHeightMm,
		ridgeWidthMm,
		nerveAuditResult,
		displayBoneClass,
		displayMeanHU,
		displayTorque,
		displayNerveClearanceMm,
		displayDrillingProtocol,
		selectedBrand,
		setSelectedBrand,
		selectedDiameterMm,
		setSelectedDiameterMm,
		selectedLengthMm,
		setSelectedLengthMm,
		implantEntryXOffsetMm,
		setImplantEntryXOffsetMm,
		implantEntryDepthMm = 2.0,
		setImplantEntryDepthMm,
		implantAngulationDeg,
		onChangeImplantAngulationDeg,
		setImplantAngulationDeg,
		onResetPose,
		interpolatedNerve3DCount = 0,
		implantAxisProControls,
		nervePoints,
		setNervePoints,
		nerveTotalLengthMm,
		selectedNerveNodeIdx,
		setSelectedNerveNodeIdx,
		activeNerveSide,
		onSwitchNerveSide,
		handleExportToEmr,
		handleExportPdfReport,
		handleExportToPlan,
		handleExportToFinance,
		inspectorSection: controlledSection,
		onChangeInspectorSection,
		measurementEntries = [],
		currentMeasurementPlane,
		selectedMeasurementId,
		lesionResult: controlledLesionResult,
		onChangeLesionResult,
		onJumpToMeasurement,
		onToggleMeasurementVisibility,
		onChangeMeasurementToothFdi,
		onDeleteMeasurement,
		linksPanelSlot,
		dataPanelSlot,
	} = props;

	const activeSection: CbctInspectorSection = controlledSection ?? internalSection;
	const handleSectionChange = useCallback(
		(next: CbctInspectorSection) => {
			if (onChangeInspectorSection) onChangeInspectorSection(next);
			if (controlledSection === undefined) setInternalSection(next);
		},
		[controlledSection, onChangeInspectorSection],
	);

	const effectiveLesionResult = onChangeLesionResult ? (controlledLesionResult ?? null) : internalLesionResult;
	const handleLesionResultChange = useCallback(
		(next: LesionSegmentationResult | null) => {
			if (onChangeLesionResult) onChangeLesionResult(next);
			else setInternalLesionResult(next);
		},
		[onChangeLesionResult],
	);

	const crosshairBridgeKey = volume?.id ?? studyId ?? null;
	useEffect(() => {
		publishCbctCrosshairSnapshot(crosshairBridgeKey, crosshairMm ?? null);
		return () => {
			publishCbctCrosshairSnapshot(crosshairBridgeKey, null);
		};
	}, [crosshairBridgeKey, crosshairMm]);

	const activeVolumeKey = volume?.id ?? "";
	const prevSidebarScopeRef = useRef<string>(`${patientId ?? ""}|${studyId ?? ""}|${activeVolumeKey}`);
	useEffect(() => {
		setNerveAutoTraceNoticeRu(null);
		const nextScope = `${patientId ?? ""}|${studyId ?? ""}|${activeVolumeKey}`;
		if (prevSidebarScopeRef.current !== nextScope) {
			prevSidebarScopeRef.current = nextScope;
			setInternalLesionResult(null);
			if (onChangeLesionResult) onChangeLesionResult(null);
		}
		return () => {
			if (nerveTraceAbortRef.current && !nerveTraceAbortRef.current.signal.aborted) {
				nerveTraceAbortRef.current.abort();
			}
			nerveTraceAbortRef.current = null;
		};
	}, [patientId, studyId, activeVolumeKey, onChangeLesionResult]);

	const handleAutoTraceNerveCanal = useCallback(() => {
		if (!volume || !volume.data || volume.isDisposed) {
			setNerveAutoTraceNoticeRu("Объём КТ ещё загружается или недоступен.");
			return;
		}
		if (nervePoints.length < 2) {
			setNerveAutoTraceNoticeRu("Сначала отметьте 2 точки: ментальное и нижнечелюстное отверстия.");
			return;
		}
		const startMm = nervePoints[0];
		const endMm = nervePoints[nervePoints.length - 1];
		if (!startMm || !endMm) {
			setNerveAutoTraceNoticeRu("Не хватает опорных точек для построения канала.");
			return;
		}
		if (nerveTraceAbortRef.current && !nerveTraceAbortRef.current.signal.aborted) {
			nerveTraceAbortRef.current.abort();
		}
		const controller = new AbortController();
		nerveTraceAbortRef.current = controller;

		const result = traceMandibularCanalAutoPath({
			volume,
			startMm,
			endMm,
			signal: controller.signal,
		});
		if (nerveTraceAbortRef.current === controller) {
			nerveTraceAbortRef.current = null;
		}
		if (!result.ok) {
			if (result.aborted) return;
			setNerveAutoTraceNoticeRu(result.reasonRu);
			return;
		}
		const lenRu = result.rawPathLengthMm.toFixed(1).replace(".", ",");
		const voxelReport = evaluateCbctVoxelSpacing(volume.spacingMm);
		const coarseNote = voxelReport.isCoarseVoxel ? " Крупный воксель — сверьте трассу на срезах." : "";
		const trimmedWarning = result.warningRu?.trim().replace(/\.$/, "");
		const noticeText = trimmedWarning
			? `${trimmedWarning} (${lenRu} мм).${coarseNote}`
			: result.lowConfidence || result.confidence < 0.65
				? `Трасса построена с низкой уверенностью (${lenRu} мм) — поправьте узлы вручную.${coarseNote}`
				: `Канал построен (${lenRu} мм). Проверьте узлы на срезах.${coarseNote}`;
		setNervePoints(result.pointsMm);
		setSelectedNerveNodeIdx(null);
		setNerveAutoTraceNoticeRu(noticeText);
	}, [volume, nervePoints, setNervePoints, setSelectedNerveNodeIdx]);

	const handleSwitchNerveSideWithClear = useMemo(
		() =>
			onSwitchNerveSide
				? (side: "right" | "left") => {
						setNerveAutoTraceNoticeRu(null);
						onSwitchNerveSide(side);
					}
				: undefined,
		[onSwitchNerveSide],
	);

	const hasVolumeReady = Boolean(volume && !volume.isDisposed);
	const syncedToothFdiStr = activeCrossSection?.nearestToothFdi?.trim() || "";
	const parsedSyncedToothFdi = syncedToothFdiStr ? Number.parseInt(syncedToothFdiStr, 10) : Number.NaN;
	const syncedToothFdiNum = Number.isFinite(parsedSyncedToothFdi) && parsedSyncedToothFdi > 0 ? parsedSyncedToothFdi : null;
	const boneSummaryLabel = hasVolumeReady && displayBoneClass && displayBoneClass !== "—" && displayBoneClass !== "unmeasured"
		? displayBoneClass
		: "Плотность не измерялась";
	const torqueShortLabel = hasVolumeReady ? (displayTorque.split(" (")[0]?.trim() || "") : "";
	const hasMeasuredTorque = Boolean(torqueShortLabel && torqueShortLabel !== "—" && torqueShortLabel !== "Не измерялось");
	const resolvedBoneClassForGuide: "D1" | "D2" | "D3" | "D4" | undefined =
		hasVolumeReady && (displayBoneClass === "D1" || displayBoneClass === "D2" || displayBoneClass === "D3" || displayBoneClass === "D4")
			? displayBoneClass
			: undefined;

	const plannedImplants = implantAxisProControls?.plannedImplants ?? [];
	const activeImplantId = implantAxisProControls?.activeImplantId ?? null;

	const minInterImplantMm = useMemo(() => {
		if (plannedImplants.length < 2) return null;
		let minDist: number | null = null;
		for (let i = 0; i < plannedImplants.length; i += 1) {
			const impA = plannedImplants[i];
			if (!impA) continue;
			for (let j = i + 1; j < plannedImplants.length; j += 1) {
				const impB = plannedImplants[j];
				if (!impB) continue;
				const a = impA.platformWorldMm;
				const b = impB.platformWorldMm;
				const dist = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
				if (minDist === null || dist < minDist) {
					minDist = dist;
				}
			}
		}
		return minDist;
	}, [plannedImplants]);

	const sleeveCollisionAudit = useMemo(
		() =>
			auditSurgicalSleeveCollisions(
				plannedImplants.map((imp) => ({
					id: imp.id,
					toothFdi: imp.toothFdi,
					diameterMm: imp.diameterMm,
					platformWorldMm: imp.platformWorldMm,
					axisUnit3D: imp.axisUnit3D,
				})),
				selectedBrand,
			),
		[plannedImplants, selectedBrand],
	);

	const replacePlannedImplantsRef = useRef(implantAxisProControls?.onReplacePlannedImplants);
	replacePlannedImplantsRef.current = implantAxisProControls?.onReplacePlannedImplants;
	const handleSelectToothRef = useRef(handleSelectTooth);
	handleSelectToothRef.current = handleSelectTooth;

	const handleSyncMultiImplants = useCallback(
		(fixtures: readonly MultiImplantFixtureInput[]) => {
			const replaceFn = replacePlannedImplantsRef.current;
			if (!replaceFn) return;
			const fallbackZ = jawType === "maxilla" ? 1 : -1;
			const converted: PlannedImplant3D[] = fixtures.map((fix) => {
				const dx = fix.apexMm[0] - fix.platformMm[0];
				const dy = fix.apexMm[1] - fix.platformMm[1];
				const dz = fix.apexMm[2] - fix.platformMm[2];
				const len = Math.hypot(dx, dy, dz);
				const axisUnit3D: [number, number, number] =
					Number.isFinite(len) && len >= 1e-6 ? [dx / len, dy / len, dz / len] : [0, 0, fallbackZ];
				return {
					id: fix.id,
					toothFdi: fix.toothFdi,
					specId: "universal",
					label: `#${fix.toothFdi} · Ø${fix.diameterMm.toFixed(1)}×${fix.lengthMm.toFixed(1)}`,
					diameterMm: fix.diameterMm,
					lengthMm: fix.lengthMm,
					platformWorldMm: [fix.platformMm[0], fix.platformMm[1], fix.platformMm[2]],
					axisUnit3D,
					buccoLingualDeg: 0,
					mesioDistalDeg: 0,
					prosthetic: {
						showVirtualCrown: true,
						crownHeightMm: 8.5,
						screwChannelExtensionMm: 16,
						abutmentAngleDeg: 0,
						abutmentAzimuthDeg: 0,
						collarHeightMm: 2.0,
					},
				};
			});
			replaceFn(converted);
			if (converted[0]?.toothFdi) {
				handleSelectToothRef.current(converted[0].toothFdi);
			}
		},
		[jawType],
	);

	if (!isSidebarOpen) {
		if (isMobileViewport) return null;
		return (
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => setIsSidebarOpen(true)}
				className="hidden md:flex w-7 min-w-[28px] h-auto px-0 rounded-none bg-[var(--paper-strong)] border-l border-[var(--line)] hover:bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] z-20"
				title="Открыть боковую панель"
			>
				<ChevronRight className="w-4 h-4 rotate-180" />
			</DenteButton>
		);
	}

	const matchedBrand = IMPLANT_BRANDS.find((b) => b.key === selectedBrand)?.key ?? IMPLANT_BRANDS[0]?.key ?? "osstem";
	const matchedDiam = SIDEBAR_DIAMETERS.find((d) => Math.abs(selectedDiameterMm - d) < 0.1) ?? 4.0;
	const matchedLen = SIDEBAR_LENGTHS.find((l) => Math.abs(selectedLengthMm - l) < 0.1) ?? 10.0;
	const isEndoMode = studioMode === "endo";
	const hasMeasuredNerve = interpolatedNerve3DCount >= 2 && displayNerveClearanceMm !== null;
	const primaryFinanceAction = handleExportToFinance ?? handleExportToPlan;
	const isMeasurementsTab = activeSection === "measurements";
	const isLinksTab = activeSection === "links";
	const isDataTab = activeSection === "data";
	const primaryDesktopCtaLabel = isEndoMode || isMeasurementsTab
		? "Сохранить в карту"
		: plannedImplants.length >= 2
			? `Добавить в смету (${plannedImplants.length})`
			: "Добавить в смету";

	const planBody = isEndoMode ? (
		<div className="flex flex-col gap-2.5" data-testid="cbct-sidebar-endo-body">
			<CbctV33dEndoSubpanel
				volume={volume}
				studyId={studyId}
				patientId={patientId}
				activeToothFdi={syncedToothFdiNum ?? 0}
				crosshairMm={crosshairMm ?? { x: 0, y: 0, z: 0 }}
				onJumpCrosshairMm={onChangeCrosshairMm}
				hideToothHeader={false}
				hidePrimaryButton={false}
			/>
			<CbctLesionVolumeCard
				volume={volume}
				crosshairMm={crosshairMm}
				patientId={patientId}
				result={effectiveLesionResult}
				onChangeResult={handleLesionResultChange}
			/>
		</div>
	) : (
		<div className="flex flex-col gap-2.5" data-testid="cbct-sidebar-implant-body">
			{/* Блок 1: Опоры + параметры имплантата (при открытой 3D-лаборатории сворачивается в 1 строку без скролл-обрезки) */}
			{isLabAccordionOpen ? (
				<div
					className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs"
					data-testid="cbct-sidebar-compact-implant-summary"
				>
					<span className="font-mono font-semibold text-[var(--ink)] truncate">
						{plannedImplants.length >= 2
							? `${syncedToothFdiNum !== null ? `#${syncedToothFdiNum}` : "Зуб не выбран"} · ${plannedImplants.length} оп.`
							: `${syncedToothFdiNum !== null ? `#${syncedToothFdiNum}` : "Зуб не выбран"} · Ø${matchedDiam.toFixed(1)}×${matchedLen.toFixed(1)}`}
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsLabAccordionOpen(false)}
						className="h-6 min-h-[24px] px-2 text-[11px] text-[var(--palette-teal-200)] shrink-0"
						data-testid="cbct-sidebar-expand-implant-btn"
					>
						<span>Параметры</span>
					</DenteButton>
				</div>
			) : (
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2.5 flex flex-col gap-2.5">
				<div className="flex flex-col gap-1.5" data-testid="cbct-sidebar-multi-implant-strip">
					<div className="flex flex-wrap items-center gap-1">
						{plannedImplants.length > 0 ? (
							plannedImplants.map((imp) => {
								const isActive = imp.id === activeImplantId || (!activeImplantId && imp.toothFdi === syncedToothFdiNum);
								return (
									<div
										key={imp.id}
										className={`inline-flex items-center rounded-md border text-[11px] transition-colors ${
											isActive
												? "bg-[rgba(94,234,212,0.16)] border-[var(--palette-teal-300)] text-[var(--ink)] font-semibold"
												: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
										}`}
									>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												implantAxisProControls?.onSelectPlannedImplant?.(imp.id);
												handleSelectTooth(imp.toothFdi);
											}}
											className="h-auto min-h-0 max-md:min-h-[36px] px-2 py-1 text-[11px] text-left rounded-none"
											data-testid={`cbct-implant-pill-${imp.toothFdi}`}
										>
											<span>#{imp.toothFdi}</span>
										</DenteButton>
										{plannedImplants.length > 1 && implantAxisProControls?.onRemovePlannedImplant && (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => implantAxisProControls.onRemovePlannedImplant?.(imp.id)}
												className="h-auto min-h-0 pr-1.5 pl-0.5 py-1 text-[var(--ink-muted)] hover:text-[var(--danger)] rounded-none"
												aria-label={`Удалить опору #${imp.toothFdi}`}
											>
												<X className="w-3 h-3" />
											</DenteButton>
										)}
									</div>
								);
							})
						) : (
							<span className="inline-flex items-center rounded-md border border-[var(--line)] bg-[var(--paper-soft)] px-2 py-1 text-[11px] font-medium text-[var(--ink-muted)]">
								{syncedToothFdiNum !== null ? `#${syncedToothFdiNum}` : "Зуб не выбран"}
							</span>
						)}

						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => implantAxisProControls?.onAddPlannedImplant?.()}
							className="h-auto min-h-0 max-md:min-h-[36px] rounded-md border border-dashed border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--palette-teal-300)] hover:text-[var(--ink)] px-2 py-1 text-[11px] text-[var(--ink-muted)]"
							data-testid="cbct-add-implant-btn"
						>
							<Plus className="w-3 h-3 shrink-0" />
							<span>Добавить</span>
						</DenteButton>
					</div>

					{plannedImplants.length >= 2 && (
						<div className="flex items-center justify-between gap-2 text-[11px]">
							<span
								className={
									minInterImplantMm !== null && minInterImplantMm < 3.0
										? "text-[var(--warning)] font-medium"
										: "text-[var(--ink-muted)]"
								}
							>
								{minInterImplantMm !== null && minInterImplantMm < 3.0
									? `Зазор между опорами: ${minInterImplantMm.toFixed(1)} мм (< 3.0 мм)`
									: `Опор: ${plannedImplants.length} · шаг ≥ ${minInterImplantMm?.toFixed(1) ?? "—"} мм`}
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => implantAxisProControls?.onAlignImplantsParallel?.()}
								className="h-auto min-h-0 px-1.5 py-0.5 text-[11px] text-[var(--palette-teal-200)] hover:underline font-medium shrink-0"
								data-testid="cbct-align-parallel-btn"
							>
								<span>Параллельно</span>
							</DenteButton>
						</div>
					)}

					{sleeveCollisionAudit.hasCollision && sleeveCollisionAudit.collisions[0] && (
						<div
							className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2 py-1 text-[11px] text-[var(--warn-fg)] leading-snug"
							data-testid="cbct-sleeve-collision-warning"
							role="status"
						>
							{sleeveCollisionAudit.collisions[0].measurementNoteRu}
						</div>
					)}
				</div>

				<div className="grid grid-cols-[88px_minmax(0,1fr)] gap-2">
					<DenteSelect
						label="Зуб"
						testId="cbct-sidebar-tooth-select"
						value={syncedToothFdiNum !== null ? String(syncedToothFdiNum) : ""}
						placeholder="Не выбран"
						onChange={(val) => {
							const parsed = Number.parseInt(val, 10);
							if (Number.isFinite(parsed)) handleSelectTooth(parsed);
						}}
						className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2 [&>button]:text-xs"
						options={FDI_ALL_TEETH.map((fdi) => ({
							value: String(fdi),
							label: `#${fdi}`,
						}))}
					/>
					<DenteSelect
						label="Система"
						testId="cbct-sidebar-implant-brand-select"
						value={matchedBrand}
						onChange={(val) => {
							const found = IMPLANT_BRANDS.find((b) => b.key === val);
							if (found) setSelectedBrand(found.key);
						}}
						className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2 [&>button]:text-xs"
						options={IMPLANT_BRANDS.map((b) => ({
							value: b.key,
							label: b.label,
						}))}
					/>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<DenteSelect
						label="Диаметр Ø"
						testId="cbct-sidebar-implant-diam-select"
						value={String(matchedDiam)}
						onChange={(val) => {
							const parsed = Number.parseFloat(val);
							if (Number.isFinite(parsed)) setSelectedDiameterMm(parsed);
						}}
						className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2 [&>button]:text-xs [&>button]:font-mono"
						options={SIDEBAR_DIAMETERS.map((d) => ({
							value: String(d),
							label: `Ø ${d.toFixed(1)} мм`,
						}))}
					/>
					<DenteSelect
						label="Длина L"
						testId="cbct-sidebar-implant-len-select"
						value={String(matchedLen)}
						onChange={(val) => {
							const parsed = Number.parseFloat(val);
							if (Number.isFinite(parsed)) setSelectedLengthMm(parsed);
						}}
						className="[&>button]:h-8 [&>button]:min-h-[32px] [&>button]:px-2 [&>button]:text-xs [&>button]:font-mono"
						options={SIDEBAR_LENGTHS.map((l) => ({
							value: String(l),
							label: `L ${l.toFixed(1)} мм`,
						}))}
					/>
				</div>

				<div
					className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs"
					data-testid="cbct-sidebar-clinical-summary"
				>
					<span className="font-mono text-[var(--ink)] whitespace-nowrap">
						{hasMeasuredTorque ? `${boneSummaryLabel} · ${torqueShortLabel}` : boneSummaryLabel}
					</span>
					{hasMeasuredNerve ? (
						<span
							className={`font-mono font-semibold shrink-0 ${
								nerveAuditResult.isDangerous
									? "text-[var(--danger)]"
									: nerveAuditResult.isWarning
										? "text-[var(--warning)]"
										: "text-[var(--success)]"
							}`}
						>
							<span>{`Нерв ${displayNerveClearanceMm.toFixed(1)} мм`}</span>
						</span>
					) : (
						<span className="text-[var(--ink-muted)] shrink-0">Канал не размечен</span>
					)}
				</div>
			</div>
			)}

			{/* Блок 2: Точная настройка (по умолчанию свёрнут) */}
			<details
				className="group rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
				data-testid="cbct-sidebar-fine-tune-accordion"
			>
				<summary className="flex items-center justify-between px-2.5 py-2 max-md:min-h-[44px] cursor-pointer select-none bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] list-none">
					<span>Точная настройка</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
				</summary>
				<div className="p-2 flex flex-col gap-2.5 border-t border-[var(--line)]">
					<ImplantPoseControls
						currentXOffsetMm={implantEntryXOffsetMm}
						currentDepthMm={implantEntryDepthMm}
						currentAngulationDeg={implantAngulationDeg}
						handleUpdateXOffset={setImplantEntryXOffsetMm}
						handleUpdateDepth={setImplantEntryDepthMm}
						handleUpdateAngulation={(deg) => (onChangeImplantAngulationDeg ?? setImplantAngulationDeg)(deg)}
						handleResetPose={() => onResetPose?.()}
						mesioDistalDeg={implantAxisProControls?.mesioDistalDeg}
						onChangeMesioDistalDeg={implantAxisProControls?.onChangeMesioDistalDeg}
						abutmentAngleDeg={implantAxisProControls?.abutmentAngleDeg}
						onChangeAbutmentAngleDeg={implantAxisProControls?.onChangeAbutmentAngleDeg}
						showVirtualCrown={implantAxisProControls?.showVirtualCrown}
						onToggleVirtualCrown={implantAxisProControls?.onToggleVirtualCrown}
						implantViewFocusMode={implantAxisProControls?.implantViewFocusMode}
						onToggleImplantCentricLock={implantAxisProControls?.onToggleImplantCentricLock}
						radialSpinDeg={implantAxisProControls?.radialSpinDeg}
						onChangeRadialSpinDeg={implantAxisProControls?.onChangeRadialSpinDeg}
						plannedImplants={implantAxisProControls?.plannedImplants}
						activeImplantId={implantAxisProControls?.activeImplantId}
						onAddPlannedImplant={implantAxisProControls?.onAddPlannedImplant}
						onSelectPlannedImplant={implantAxisProControls?.onSelectPlannedImplant}
						onAlignImplantsParallel={implantAxisProControls?.onAlignImplantsParallel}
						canUndo={implantAxisProControls?.canUndo}
						canRedo={implantAxisProControls?.canRedo}
						onUndo={implantAxisProControls?.onUndo}
						onRedo={implantAxisProControls?.onRedo}
						safetyHalo={implantAxisProControls?.safetyHalo}
						positionCriticReport={implantAxisProControls?.positionCriticReport}
						onRunPositionCritic={implantAxisProControls?.onRunPositionCritic}
						onApplyGhostCorrection={implantAxisProControls?.onApplyGhostCorrection}
					/>

					<CbctSidebarImplantSafetyPanel
						nerveAuditResult={nerveAuditResult}
						displayBoneClass={displayBoneClass}
						displayMeanHU={displayMeanHU}
						displayTorque={displayTorque}
						displayDrillingProtocol={displayDrillingProtocol}
					/>

					<CbctNerveSidebarSection
						activeSide={activeNerveSide}
						onSwitchSide={handleSwitchNerveSideWithClear}
						nervePoints={nervePoints}
						setNervePoints={setNervePoints}
						nerveTotalLengthMm={nerveTotalLengthMm}
						selectedNerveNodeIdx={selectedNerveNodeIdx}
						setSelectedNerveNodeIdx={setSelectedNerveNodeIdx}
						onAutoTraceCanal={handleAutoTraceNerveCanal}
						autoTraceNoticeRu={nerveAutoTraceNoticeRu}
						onShowToast={(msg) => setNerveAutoTraceNoticeRu(msg)}
					/>

					<CbctSidebarRidgeCaliperPanel
						activeCaliper={activeCaliper}
						ridgeHeightMm={ridgeHeightMm}
						ridgeWidthMm={ridgeWidthMm}
					/>

					<CbctInitialScoutPanel
						volume={volume}
						studyId={studyId}
						patientId={patientId}
						archCurve={archCurve}
						jawType={jawType}
						activeToothFdi={syncedToothFdiStr || undefined}
						onApplyArchCurve={onApplyArchCurve}
						onSelectTooth={handleSelectTooth}
						isPrimaryAction={false}
					/>
				</div>
			</details>

			{/* Блок 3: 3D-лаборатория (по умолчанию свёрнут, без вкладки Эндо) */}
			<details
				open={isLabAccordionOpen}
				className="group rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
				data-testid="cbct-v33d-lab-accordion"
				onToggle={(e) => {
					setIsLabAccordionOpen(e.currentTarget.open);
				}}
			>
				<summary className="flex items-center justify-between px-2.5 py-2 max-md:min-h-[44px] cursor-pointer select-none bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] list-none">
					<span>3D-лаборатория: Скан / All-on-4 / Пазуха / Шаблон</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
				</summary>
				<div className="p-2 border-t border-[var(--line)]">
					<CbctV33dDigitalLabPanel
						volume={volume}
						studyId={studyId}
						patientId={patientId}
						jawType={jawType ?? "mandible"}
						activeToothFdi={syncedToothFdiNum ?? 0}
						crosshairMm={crosshairMm ?? { x: 0, y: 0, z: 0 }}
						boneClass={resolvedBoneClassForGuide}
						selectedBrand={selectedBrand}
						selectedDiameterMm={selectedDiameterMm}
						selectedLengthMm={selectedLengthMm}
						onJumpCrosshairMm={onChangeCrosshairMm}
						onStlOverlayReady={onStlOverlayReady}
						isMobileSheet={false}
						hideOuterAccordion={true}
						excludeEndoTab={true}
						defaultTab="stl"
						archCurve={archCurve}
						onSwitchJaw={onSwitchJaw}
						onSelectTooth={handleSelectTooth}
						onSyncMultiImplants={handleSyncMultiImplants}
					/>
				</div>
			</details>

			{/* Блок 4: Карта зубов дуги (по умолчанию свёрнут, 0px шума в обычном режиме) */}
			<details
				className="group rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
				data-testid="cbct-full-arch-tooth-map-accordion"
			>
				<summary className="flex items-center justify-between px-2.5 py-2 max-md:min-h-[44px] cursor-pointer select-none bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] list-none">
					<span>Карта зубов дуги</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
				</summary>
				<div className="p-2 border-t border-[var(--line)]">
					<CbctFullArchToothMapPanel
						volume={volume}
						archCurve={archCurve ?? null}
						jawType={jawType ?? "mandible"}
						onJumpToTooth={(pt, fdi) => {
							onChangeCrosshairMm?.(pt);
							handleSelectTooth(fdi);
						}}
					/>
				</div>
			</details>
		</div>
	);

	const inspectorSwitcher = (
		<DenteSegmented<CbctInspectorSection>
			size="sm"
			fullWidth={true}
			ariaLabel="Разделы инспектора"
			value={activeSection}
			onChange={handleSectionChange}
			options={[
				{
					value: "plan",
					label: "План",
					testId: "cbct-inspector-tab-plan",
				},
				{
					value: "measurements",
					label: "Замеры",
					...(measurementEntries.length > 0 ? { count: measurementEntries.length } : {}),
					testId: "cbct-inspector-tab-measurements",
				},
				{
					value: "links",
					label: "Связи",
					testId: "cbct-inspector-tab-links",
				},
				{
					value: "data",
					label: "Данные",
					testId: "cbct-inspector-tab-data",
				},
			]}
		/>
	);

	const sidebarBody = (
		<div className="flex flex-col gap-3" data-testid="cbct-inspector-content">
			{isMeasurementsTab ? (
				<CbctMeasurementsPanel
					entries={measurementEntries}
					volume={volume}
					crosshairMm={crosshairMm}
					patientId={patientId}
					currentPlane={currentMeasurementPlane}
					activeToothFdi={syncedToothFdiNum}
					selectedEntryId={selectedMeasurementId}
					lesionResult={effectiveLesionResult}
					onChangeLesionResult={handleLesionResultChange}
					onJumpToMeasurement={onJumpToMeasurement}
					onToggleVisibility={onToggleMeasurementVisibility}
					onChangeToothFdi={onChangeMeasurementToothFdi}
					onDeleteMeasurement={onDeleteMeasurement}
					onSaveToEmr={handleExportToEmr}
					onPrintProtocolA4={handleExportPdfReport}
					hideFooterActions={true}
				/>
			) : isLinksTab ? (
				linksPanelSlot ?? (
					<div
						className="rounded-xl bg-[var(--paper-soft)]/60 px-4 py-6 text-xs text-[var(--ink-muted)] leading-relaxed text-center"
						data-testid="cbct-inspector-links-empty"
					>
						Связанных записей пока нет. Здесь появятся визит, план лечения и наряды, когда они будут привязаны к исследованию.
					</div>
				)
			) : isDataTab ? (
				dataPanelSlot ?? (
					<div
						className="rounded-xl bg-[var(--paper-soft)]/60 px-4 py-6 text-xs text-[var(--ink-muted)] leading-relaxed text-center"
						data-testid="cbct-inspector-data-empty"
					>
						Паспорт исследования пока не загружен. Откройте файл томографии, чтобы увидеть размеры поля и шаг среза.
					</div>
				)
			) : (
				planBody
			)}
		</div>
	);

	const sidebarTitle = isMeasurementsTab
		? "Измерения"
		: isLinksTab
			? "Связи"
			: isDataTab
				? "Данные"
				: isEndoMode
					? "Эндодонтия"
					: "План имплантации";

	if (isMobileViewport) {
		return (
			<div
				data-radiology-darkroom="true"
				data-theme="dark"
				style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			>
				<MobileBottomSheet
					isOpen={isSidebarOpen}
					onClose={() => setIsSidebarOpen(false)}
					title={
						activeSection === "plan" && isEndoMode && syncedToothFdiNum !== null
							? `Эндодонтия · Зуб #${syncedToothFdiNum}`
							: sidebarTitle
					}
					testId="cbct-mobile-analysis-sheet"
					footer={
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={isEndoMode || isMeasurementsTab ? handleExportToEmr : primaryFinanceAction}
							className="w-full min-h-[48px] bg-[var(--primary)] text-[var(--primary-fg)] rounded-xl font-semibold shadow-md"
							data-testid="cbct-mobile-sheet-sticky-cta"
						>
							<span>{primaryDesktopCtaLabel}</span>
						</DenteButton>
					}
				>
					<div className="mb-3">{inspectorSwitcher}</div>
					{sidebarBody}
				</MobileBottomSheet>
			</div>
		);
	}

	return (
		<aside
			className="hidden md:flex w-[310px] bg-[var(--paper-strong)] border-l border-[var(--line)] flex-col select-none flex-shrink-0 z-20 overflow-hidden"
			data-testid="cbct-right-sidebar"
		>
			<div className="flex items-center justify-between px-3 py-2 border-b border-[var(--line)] shrink-0">
				<h3 className="text-xs font-semibold text-[var(--ink)]">
					{sidebarTitle}
				</h3>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsSidebarOpen(false)}
					className="h-auto p-1 rounded text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
					title="Свернуть панель"
				>
					<ChevronRight className="w-4 h-4" />
				</DenteButton>
			</div>

			<div className="px-3 pt-2.5 pb-1 shrink-0">
				{inspectorSwitcher}
			</div>

			<div
				className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3"
				data-testid="cbct-right-sidebar-scroll"
			>
				{sidebarBody}
			</div>

			<div
				className="px-2.5 py-2.5 border-t border-[var(--line)] bg-[var(--paper-strong)] flex items-center gap-1.5 shrink-0"
				data-testid="cbct-right-sidebar-footer"
			>
				{isMeasurementsTab ? (
					<>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={handleExportToEmr}
							className="flex-1 h-9"
							data-testid="cbct-sidebar-primary-emr-cta"
						>
							<span>Сохранить в карту</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleExportPdfReport}
							className="h-9 px-2.5 gap-1.5 shrink-0"
							data-testid="cbct-sidebar-secondary-a4-btn"
							leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" />}
						>
							<span>Отчёт А4</span>
						</DenteButton>
					</>
				) : isEndoMode ? (
					<>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={handleExportToEmr}
							className="flex-1 h-9"
							data-testid="cbct-sidebar-primary-emr-cta"
						>
							<span>Сохранить в карту</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleExportPdfReport}
							className="h-9 px-2 shrink-0"
							title="Отчёт А4"
							aria-label="Отчёт А4"
							data-testid="cbct-sidebar-ghost-a4-btn"
						>
							<Printer className="w-4 h-4 shrink-0" />
						</DenteButton>
					</>
				) : (
					<>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={primaryFinanceAction}
							className="flex-1 h-9 px-2.5"
							data-testid="cbct-sidebar-primary-finance-cta"
						>
							<span>{primaryDesktopCtaLabel}</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleExportToEmr}
							className="h-9 px-2.5 shrink-0"
							data-testid="cbct-sidebar-secondary-emr-btn"
						>
							<span>В медкарту</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleExportPdfReport}
							className="h-9 px-2 shrink-0"
							title="Отчёт А4"
							aria-label="Отчёт А4"
							data-testid="cbct-sidebar-ghost-a4-btn"
						>
							<Printer className="w-4 h-4 shrink-0" />
						</DenteButton>
					</>
				)}
			</div>
		</aside>
	);
};
