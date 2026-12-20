/**
 * CbctRightSidebar.tsx — Единая 310px правая консоль хирурга/эндодонтиста (Romexis/BlueSkyPlan, <= 3 блоков + 1 Primary CTA).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Plus, Printer, X } from "lucide-react";
import type { MultiImplantFixtureInput, PlannedImplant3D } from "@dental/shared/radiology";
import type { CbctRightSidebarProps } from "./sidebar/CbctSidebarTypes";
import { CbctSidebarRidgeCaliperPanel } from "./sidebar/CbctSidebarRidgeCaliperPanel";
import { CbctSidebarImplantSafetyPanel } from "./sidebar/CbctSidebarImplantSafetyPanel";
import { CbctInitialScoutPanel } from "./sidebar/CbctInitialScoutPanel";
import { CbctV33dDigitalLabPanel } from "./modules/v33d/CbctV33dDigitalLabPanel";
import { CbctV33dEndoSubpanel } from "./modules/v33d/CbctV33dSinusEndoSubpanel";
import { CbctNerveSidebarSection } from "./CbctNerveSidebarSection";
import { ImplantPoseControls } from "./workspaces/modules/implant/ImplantPoseControls";
import { IMPLANT_BRANDS } from "./workspaces/modules/implant/implantWorkspaceTypes";
import { auditSurgicalSleeveCollisions } from "../implantCorticalAndSleeveEngine";
import { MobileBottomSheet } from "../../mobile/MobileBottomSheet";
import { DenteButton, DenteSelect } from "../../ui";
import "./sidebar/cbctSidebarMobileSheet.css";

export type { CbctRightSidebarProps } from "./sidebar/CbctSidebarTypes";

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
	} = props;

	const syncedToothFdiStr = activeCrossSection?.nearestToothFdi || (studioMode === "endo" ? "36" : "48");
	const syncedToothFdiNum = Number.parseInt(syncedToothFdiStr, 10) || (studioMode === "endo" ? 36 : 48);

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
	const primaryDesktopCtaLabel = isEndoMode
		? "Сохранить в карту"
		: plannedImplants.length >= 2
			? `Добавить в смету (${plannedImplants.length})`
			: "Добавить в смету";

	const sidebarBody = isEndoMode ? (
		<div className="flex flex-col gap-2.5" data-testid="cbct-sidebar-endo-body">
			<CbctV33dEndoSubpanel
				volume={volume}
				studyId={studyId}
				patientId={patientId}
				activeToothFdi={syncedToothFdiNum}
				crosshairMm={crosshairMm ?? { x: 0, y: 0, z: 0 }}
				onJumpCrosshairMm={onChangeCrosshairMm}
				hideToothHeader={false}
				hidePrimaryButton={false}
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
							? `#${syncedToothFdiNum} · ${plannedImplants.length} оп.`
							: `#${syncedToothFdiNum} · Ø${matchedDiam.toFixed(1)}×${matchedLen.toFixed(1)}`}
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setIsLabAccordionOpen(false)}
						className="h-6 min-h-[24px] px-2 text-[11px] text-[var(--primary)] shrink-0"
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
												? "bg-[var(--primary)]/15 border-[var(--primary)] text-[var(--ink)] font-semibold"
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
							<span className="inline-flex items-center rounded-md border border-[var(--primary)] bg-[var(--primary)]/15 px-2 py-1 text-[11px] font-semibold text-[var(--ink)]">
								#{syncedToothFdiNum}
							</span>
						)}

						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => implantAxisProControls?.onAddPlannedImplant?.()}
							className="h-auto min-h-0 max-md:min-h-[36px] rounded-md border border-dashed border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--primary)] hover:text-[var(--ink)] px-2 py-1 text-[11px] text-[var(--ink-muted)]"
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
								className="h-auto min-h-0 px-1.5 py-0.5 text-[11px] text-[var(--primary)] hover:underline font-medium shrink-0"
								data-testid="cbct-align-parallel-btn"
							>
								<span>Параллельно</span>
							</DenteButton>
						</div>
					)}

					{sleeveCollisionAudit.hasCollision && sleeveCollisionAudit.collisions[0] && (
						<div
							className="rounded-lg border border-amber-500/50 bg-amber-950/40 px-2 py-1 text-[11px] text-amber-200 leading-snug"
							data-testid="cbct-sleeve-collision-warning"
							role="status"
						>
							{sleeveCollisionAudit.collisions[0].measurementNoteRu}
						</div>
					)}
				</div>

				<div className="grid grid-cols-2 gap-2">
					<DenteSelect
						label="Зуб"
						testId="cbct-sidebar-tooth-select"
						value={String(syncedToothFdiNum)}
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
						{displayBoneClass} · {displayTorque.split(" (")[0]}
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
						onSwitchSide={onSwitchNerveSide}
						nervePoints={nervePoints}
						setNervePoints={setNervePoints}
						nerveTotalLengthMm={nerveTotalLengthMm}
						selectedNerveNodeIdx={selectedNerveNodeIdx}
						setSelectedNerveNodeIdx={setSelectedNerveNodeIdx}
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
						activeToothFdi={syncedToothFdiStr}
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
						activeToothFdi={syncedToothFdiNum}
						crosshairMm={crosshairMm ?? { x: 0, y: 0, z: 0 }}
						boneClass={
							displayBoneClass.startsWith("D1")
								? "D1"
								: displayBoneClass.startsWith("D3")
									? "D3"
									: displayBoneClass.startsWith("D4")
										? "D4"
										: "D2"
						}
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
		</div>
	);

	if (isMobileViewport) {
		return (
			<MobileBottomSheet
				isOpen={isSidebarOpen}
				onClose={() => setIsSidebarOpen(false)}
				title={isEndoMode ? `Эндодонтия · Зуб #${syncedToothFdiNum}` : "План имплантации"}
				testId="cbct-mobile-analysis-sheet"
				footer={
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={isEndoMode ? handleExportToEmr : primaryFinanceAction}
						className="w-full min-h-[48px] bg-[var(--primary)] text-white rounded-xl font-semibold shadow-md"
						data-testid="cbct-mobile-sheet-sticky-cta"
					>
						<span>{primaryDesktopCtaLabel}</span>
					</DenteButton>
				}
			>
				{sidebarBody}
			</MobileBottomSheet>
		);
	}

	return (
		<aside
			className="hidden md:flex w-[310px] bg-[var(--paper-strong)] border-l border-[var(--line)] flex-col select-none flex-shrink-0 z-20 overflow-hidden"
			data-testid="cbct-right-sidebar"
		>
			<div className="flex items-center justify-between px-3 py-2 border-b border-[var(--line)] shrink-0">
				<h3 className="text-xs font-semibold text-[var(--ink)]">
					{isEndoMode ? "Эндодонтия" : "План имплантации"}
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

			<div
				className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2.5"
				data-testid="cbct-right-sidebar-scroll"
			>
				{sidebarBody}
			</div>

			<div
				className="px-2.5 py-2.5 border-t border-[var(--line)] bg-[var(--paper-strong)] flex items-center gap-1.5 shrink-0"
				data-testid="cbct-right-sidebar-footer"
			>
				{isEndoMode ? (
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
							title="Отчет А4"
							aria-label="Отчет А4"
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
							title="Отчет А4"
							aria-label="Отчет А4"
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
