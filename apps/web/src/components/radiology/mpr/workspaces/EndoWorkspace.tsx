import React, { useState, useEffect, useRef, useMemo } from "react";
import { Box, Layers, Copy, Compass, Check, FilePlus } from "lucide-react";
import { DenteButton } from "../../../ui";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { EndoFileCanal } from "../../../icons/DentalIcons";
import type { WorkspaceCommonProps } from "./workspaceTypes";
import { EndoCompassPanel, type EndoCompassClinicalData } from "./EndoCompassPanel";
import { runEndoAnalysisForTooth, runEndoAnalysisForToothAsync } from "./endoCanalPipeline";
import {
	exportEndoToDiary,
	exportEndoToTreatmentPlan,
} from "../../endoClinicalIntegrationBridge";

export interface EndoWorkspaceProps extends WorkspaceCommonProps {
	readonly activeToothFdi?: string | number | undefined;
}

const UPPER_FDI_TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] as const;
const LOWER_FDI_TEETH = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] as const;
const ALL_FDI_TEETH = [...UPPER_FDI_TEETH, ...LOWER_FDI_TEETH] as const;

export const EndoWorkspace: React.FC<EndoWorkspaceProps> = ({
	volume,
	renderers,
	maximizedViewport,
	mobileActiveTab,
	activeToothFdi,
	archCurve,
	crosshairMm,
	onChangeCrosshairMm,
	onFocusEndoTooth,
	patientId,
	patientDisplayName,
	handleSelectTooth,
	handleExportToEmr,
	handleExportToPlan,
}) => {
	const availableArchFdis = useMemo(() => {
		const set = new Set<number>();
		for (const a of archCurve?.anchors ?? []) {
			const n = Number.parseInt(a.toothFdi, 10);
			if (!Number.isNaN(n)) set.add(n);
		}
		return set;
	}, [archCurve]);

	const [selectedTooth, setSelectedTooth] = useState<number>(() => {
		if (activeToothFdi !== undefined) {
			const parsed = Number.parseInt(String(activeToothFdi), 10);
			if (!Number.isNaN(parsed) && parsed > 0) return parsed;
		}
		const firstAnchor = archCurve?.anchors?.[Math.floor((archCurve.anchors.length || 1) / 2)]?.toothFdi;
		const parsedAnchor = firstAnchor ? Number.parseInt(firstAnchor, 10) : NaN;
		return !Number.isNaN(parsedAnchor) && parsedAnchor > 0 ? parsedAnchor : 11;
	});
	const [endoJawFilter, setEndoJawFilter] = useState<"lower" | "upper">(() =>
		selectedTooth >= 31 ? "lower" : "upper",
	);
	const [rootDepthMm, setRootDepthMm] = useState<number>(6.0);

	const prevPropToothRef = useRef<string | number | undefined>(activeToothFdi);
	useEffect(() => {
		if (activeToothFdi !== undefined && activeToothFdi !== prevPropToothRef.current) {
			prevPropToothRef.current = activeToothFdi;
			const parsed = Number.parseInt(String(activeToothFdi), 10);
			if (!Number.isNaN(parsed) && parsed > 0) {
				setSelectedTooth(parsed);
				setEndoJawFilter(parsed >= 31 ? "lower" : "upper");
			}
		}
	}, [activeToothFdi]);

	// 4th Quadrant display mode: 3D High-Res Voxel Cube vs Orthogonal Cross-Section
	const [fourthQuadrantMode, setFourthQuadrantMode] = useState<"volume3d" | "cross_section">("volume3d");

	// Endo Compass 3D Panel State: closed by default to guarantee clean unobstructed 4-quadrant diagnostic viewing
	const [isCompassOpen, setIsCompassOpen] = useState<boolean>(false);
	const [activeCanalId, setActiveCanalId] = useState<string>("");
	const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
	// Start in safe slice inspection mode without claiming premature fake computed channels
	const [compassData, setCompassData] = useState<EndoCompassClinicalData | null>(null);

	// Tooth or volume change returns to safe slice inspection mode (channels computed in isolated worker on demand)
	useEffect(() => {
		setCompassData(null);
		setIsAnalyzing(false);
	}, [selectedTooth, volume]);

	// 4-Way Interactive 2x2 Grid Resizer State (macOS / Studio density)
	const [splitX, setSplitX] = useState<number>(0.5);
	const [splitY, setSplitY] = useState<number>(0.5);
	const [isDraggingSplitter, setIsDraggingSplitter] = useState<"x" | "y" | "center" | null>(null);
	const quadGridRef = useRef<HTMLDivElement | null>(null);

	const [isCopied, setIsCopied] = useState<boolean>(false);
	const [isPlanAdded, setIsPlanAdded] = useState<boolean>(false);

	const handleExportEmrAction = () => {
		if (handleExportToEmr) {
			handleExportToEmr();
		}
		if (compassData) {
			exportEndoToDiary({
				clinicalData: compassData,
				toothFdi: selectedTooth,
				patientId,
				patientDisplayName,
			});
		}
		setIsCopied(true);
		setTimeout(() => setIsCopied(false), 2000);
	};

	const handleExportPlanAction = () => {
		if (handleExportToPlan) {
			handleExportToPlan();
		}
		if (compassData) {
			exportEndoToTreatmentPlan({
				clinicalData: compassData,
				toothFdi: selectedTooth,
				patientId,
				patientDisplayName,
			});
		}
		setIsPlanAdded(true);
		setTimeout(() => setIsPlanAdded(false), 2000);
	};

	const handleTriggerRerun = async () => {
		setIsAnalyzing(true);
		try {
			const res = await runEndoAnalysisForToothAsync(volume, selectedTooth, archCurve);
			if (res) {
				setCompassData(res.clinicalData);
				if (res.clinicalData.canals.length > 0) {
					setActiveCanalId(res.clinicalData.canals[0]!.id);
				}
			} else {
				const syncRes = runEndoAnalysisForTooth(volume, selectedTooth, archCurve);
				setCompassData(syncRes);
				if (syncRes && syncRes.canals.length > 0) {
					setActiveCanalId(syncRes.canals[0]!.id);
				}
			}
		} catch (err) {
			clientLogger.warn("[EndoWorkspace] Async analysis failed, using sync fallback", err, {
				module: "EndoWorkspace",
			});
			const syncRes = runEndoAnalysisForTooth(volume, selectedTooth, archCurve);
			setCompassData(syncRes);
			if (syncRes && syncRes.canals.length > 0) {
				setActiveCanalId(syncRes.canals[0]!.id);
			}
		} finally {
			setIsAnalyzing(false);
		}
	};

	useEffect(() => {
		if (!isDraggingSplitter) return;

		const handlePointerMove = (e: PointerEvent) => {
			if (!quadGridRef.current) return;
			const rect = quadGridRef.current.getBoundingClientRect();
			if (rect.width <= 0 || rect.height <= 0) return;

			if (isDraggingSplitter === "x" || isDraggingSplitter === "center") {
				const relX = (e.clientX - rect.left) / rect.width;
				setSplitX(Math.max(0.2, Math.min(0.8, relX)));
			}
			if (isDraggingSplitter === "y" || isDraggingSplitter === "center") {
				const relY = (e.clientY - rect.top) / rect.height;
				setSplitY(Math.max(0.2, Math.min(0.8, relY)));
			}
		};

		const handlePointerUp = () => {
			setIsDraggingSplitter(null);
		};

		window.addEventListener("pointermove", handlePointerMove);
		window.addEventListener("pointerup", handlePointerUp);
		window.addEventListener("pointercancel", handlePointerUp);
		window.addEventListener("blur", handlePointerUp);
		return () => {
			window.removeEventListener("pointermove", handlePointerMove);
			window.removeEventListener("pointerup", handlePointerUp);
			window.removeEventListener("pointercancel", handlePointerUp);
			window.removeEventListener("blur", handlePointerUp);
		};
	}, [isDraggingSplitter]);

	// Compute tight normalized UVW crop box around selected tooth for isolated 3D root inspection
	const toothCropBounds = useMemo(() => {
		if (!volume || volume.isDisposed) return undefined;
		const spX = volume.spacingMm.x || 0.25;
		const spY = volume.spacingMm.y || 0.25;
		const spZ = volume.spacingMm.z || 0.25;
		const anchor = archCurve?.anchors?.find((a) => a.toothFdi === String(selectedTooth));
		const wx = anchor?.positionMm.x ?? crosshairMm?.x ?? 0;
		const wy = anchor?.positionMm.y ?? crosshairMm?.y ?? 0;
		const wz = anchor?.zMm ?? archCurve?.centerZMm ?? crosshairMm?.z ?? 0;

		const u = Math.max(0.15, Math.min(0.85, (wx - volume.originMm.x) / spX / Math.max(1, volume.dimensions.width)));
		const v = Math.max(0.15, Math.min(0.85, (wy - volume.originMm.y) / spY / Math.max(1, volume.dimensions.height)));
		const w = Math.max(0.2, Math.min(0.8, (wz - volume.originMm.z) / spZ / Math.max(1, volume.dimensions.depth)));

		return {
			clipMin: [Math.max(0, u - 0.14), Math.max(0, v - 0.14), Math.max(0, w - 0.24)] as [number, number, number],
			clipMax: [Math.min(1, u + 0.14), Math.min(1, v + 0.14), Math.min(1, w + 0.24)] as [number, number, number],
		};
	}, [volume, archCurve, selectedTooth, crosshairMm]);

	const handleRootDepthChange = (depthMm: number) => {
		setRootDepthMm(depthMm);
		if (!onChangeCrosshairMm || !volume) return;
		const baseZ = archCurve?.anchors?.find((a) => a.toothFdi === String(selectedTooth))?.zMm ?? archCurve?.centerZMm ?? 0;
		const isUpperTooth = selectedTooth < 30;
		const offsetZ = isUpperTooth ? depthMm - 6.0 : 6.0 - depthMm;
		onChangeCrosshairMm({
			x: crosshairMm?.x ?? 0,
			y: crosshairMm?.y ?? 0,
			z: Number((baseZ + offsetZ).toFixed(2)),
		});
	};

	const visibleEndoTeeth = endoJawFilter === "lower" ? LOWER_FDI_TEETH : UPPER_FDI_TEETH;

	if (maximizedViewport) {
		return (
			<div className="flex-1 flex min-h-0 min-w-0 w-full h-full" data-testid="cbct-endo-maximized-grid">
				{maximizedViewport === "coronal" && renderers.renderCoronal("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "axial" && renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "sagittal" && renderers.renderSagittal("flex-1 flex flex-col w-full h-full")}
				{maximizedViewport === "panoramic" &&
					(fourthQuadrantMode === "volume3d"
						? renderers.renderVolume3D("flex-1 flex flex-col w-full h-full", {
								isEndoMode: true,
								initialPreset: "transparent_skull",
								hideImplants: true,
								...(toothCropBounds ? { initialClipping: toothCropBounds } : {}),
						  })
						: renderers.renderCrossSection("flex-1 flex flex-col w-full h-full", true))}
				{maximizedViewport === "cross_section" && renderers.renderCrossSection("flex-1 flex flex-col w-full h-full", true)}
			</div>
		);
	}

	return (
		<div
			className="flex-1 flex flex-col min-h-0 min-w-0 w-full h-full gap-1 p-0.5 bg-[var(--paper-soft)]"
			data-testid="cbct-workspace-endo-root"
		>
			{/* Top Toolstrip: Full Patient FDI Tooth Selector, Working Length Depth Slider & Actions */}
			<div className="flex flex-wrap items-center justify-between px-2.5 py-1.5 bg-[var(--paper)] border border-[var(--line)] rounded-lg shrink-0 gap-2 shadow-xs">
				<div className="flex max-md:flex-col max-md:items-stretch md:flex-row md:items-center gap-2 min-w-0 w-full md:w-auto">
					<div className="flex items-center justify-between gap-2 shrink-0">
						<div className="flex items-center gap-1.5 text-[var(--ink-muted)] font-medium text-xs shrink-0">
							<EndoFileCanal className="w-3.5 h-3.5 text-[var(--primary)]" />
							<span className="px-1.5 py-0.5 rounded bg-[var(--paper-soft)] text-[var(--ink)] font-mono text-[11px] border border-[var(--line)]">
								Зуб #{selectedTooth}
							</span>
						</div>

						{/* Jaw Filter Toggle (Upper 18-28 / Lower 48-38) */}
						<div className="flex items-center p-0.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] shrink-0">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setEndoJawFilter("upper")}
								className={`h-6 min-h-0 px-1.5 py-0.5 rounded text-[10px] ${endoJawFilter === "upper" ? "bg-[var(--paper)] text-[var(--primary)] font-semibold shadow-xs" : "text-[var(--ink-muted)]"}`}
							>
								В/Ч
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setEndoJawFilter("lower")}
								className={`h-6 min-h-0 px-1.5 py-0.5 rounded text-[10px] ${endoJawFilter === "lower" ? "bg-[var(--paper)] text-[var(--primary)] font-semibold shadow-xs" : "text-[var(--ink-muted)]"}`}
							>
								Н/Ч
							</DenteButton>
						</div>
					</div>

					{/* Full FDI Tooth Switcher (8+8 grid on mobile so nothing clips, inline strip on desktop) */}
					<div className="max-md:grid max-md:grid-cols-8 md:flex md:items-center gap-1 md:gap-0.5 md:overflow-x-auto no-scrollbar">
						{visibleEndoTeeth.map((tooth) => {
							const isSel = tooth === selectedTooth;
							const inArch = availableArchFdis.has(tooth);
							return (
								<DenteButton
									key={tooth}
									variant="ghost"
									size="sm"
									multiline
									onClick={() => {
										setSelectedTooth(tooth);
										onFocusEndoTooth?.(tooth);
										handleSelectTooth?.(tooth);
									}}
									style={{ paddingInline: 2 }}
									className={`h-6 max-md:h-8 max-md:min-h-[32px] max-md:text-[11px] min-w-[26px] min-h-0 py-0.5 rounded text-[11px] font-mono ${
										isSel
											? "bg-[var(--primary)]/15 text-[var(--primary)] font-semibold border border-[var(--primary)]/60 shadow-xs"
											: inArch
												? "bg-[var(--paper)] text-[var(--ink)] hover:border-[var(--primary)]/50 border border-[var(--line)]"
												: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)] border border-[var(--line)]/60"
									}`}
									title={`Фокус и 3× зум на зуб #${tooth}`}
									data-testid={`cbct-endo-tooth-btn-${tooth}`}
								>
									{tooth}
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* Working-Length Depth Slider + Compass + Export */}
				<div className="flex items-center gap-2 w-full sm:w-auto sm:shrink-0 flex-wrap">
					<label className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] text-[var(--ink-muted)] whitespace-nowrap">
						<span>Глубина по корню:</span>
						<input
							type="range"
							min={0}
							max={24}
							step={0.5}
							value={rootDepthMm}
							onChange={(e) => handleRootDepthChange(Number(e.target.value))}
							data-testid="cbct-endo-root-depth-slider"
							className="w-24 h-1.5 accent-[var(--primary)] cursor-pointer"
							aria-label="Рабочая длина по корню (мм)"
						/>
						<span className="font-mono text-[11px] font-semibold text-[var(--ink)] tabular-nums w-12 text-right">
							{rootDepthMm.toFixed(1)} мм
						</span>
					</label>

					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setIsCompassOpen((prev) => !prev)}
						className={`h-7 min-h-0 px-2.5 py-0.5 rounded-md text-xs font-medium gap-1.5 border ${
							isCompassOpen
								? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/50 shadow-xs"
								: "bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--ink-muted)] hover:text-[var(--ink)] border-[var(--line)]"
						}`}
						title="Открыть/скрыть 3D-разметку корневых каналов"
						data-testid="cbct-endo-compass-toggle-btn"
						leftIcon={<Compass className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					>
						<span>Каналы</span>
						{compassData && (
							<span className="text-[10px] px-1 py-0.2 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--ink)] font-mono">
								{compassData.canals.length}
							</span>
						)}
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleExportPlanAction}
						className="h-7 min-h-0 px-2.5 py-0.5 rounded-md text-xs font-medium gap-1.5 bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)]"
						title="Добавить услуги эндодонтии в план лечения пациента"
						data-testid="cbct-endo-export-plan-btn"
						leftIcon={isPlanAdded ? <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" /> : <FilePlus className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					>
						<span>{isPlanAdded ? "В плане" : "+ В план"}</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleExportEmrAction}
						className="h-7 min-h-0 px-2.5 py-0.5 rounded text-xs font-medium gap-1.5 bg-[var(--paper-soft)] hover:bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)]"
						title="Перенести данные срезов эндодонтии в медицинскую карту приёма"
						data-testid="cbct-endo-copy-emr-btn"
						leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--success)] shrink-0" /> : <Copy className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />}
					>
						<span>{isCopied ? "Перенесено" : "В медкарту"}</span>
					</DenteButton>
				</div>
			</div>

			{/* Main 4-Quadrant Diagnostic Cockpit + Docked Non-Overlapping Compass Rail */}
			<div className="flex-1 flex min-h-0 min-w-0 w-full h-full gap-1.5 relative">
				<div
					ref={quadGridRef}
					style={
						{
							"--cbct-split-x": `${(splitX * 100).toFixed(2)}%`,
							"--cbct-split-y": `${(splitY * 100).toFixed(2)}%`,
						} as React.CSSProperties
					}
					className="cbct-split-quad-grid flex-1 flex flex-col min-h-0 min-w-0 w-full h-full relative"
					data-testid="cbct-endo-quad-grid"
				>

				{/* Top-Left: Paraxial Root Long-Axis View (renderers.renderCoronal) */}
				<div
					className={`flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-black ${
						mobileActiveTab === "coronal" || mobileActiveTab === "endo" ? "flex-1 flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-endo-paraxial-viewport"
				>
					<div className="absolute top-2 left-2 z-30 pointer-events-none bg-black/75 px-2 py-0.5 rounded border border-white/15 text-[10px] text-zinc-200 font-medium">
						Продольная ось корня • #{selectedTooth}
					</div>
					{renderers.renderCoronal("flex-1 flex flex-col w-full h-full")}
				</div>

				{/* Top-Right: Cross-Axial Root Canal View (renderers.renderAxial) */}
				<div
					className={`flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-black ${
						mobileActiveTab === "axial" ? "flex-1 flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-endo-crossaxial-viewport"
				>
					<div className="absolute top-2 left-2 z-30 pointer-events-none bg-black/75 px-2 py-0.5 rounded border border-white/15 text-[10px] text-zinc-200 font-medium">
						Поперечный по корням • {rootDepthMm.toFixed(1)} мм
					</div>
					{renderers.renderAxial("flex-1 flex flex-col w-full h-full")}
				</div>

				{/* Bottom-Left: Sagittal Root View (renderers.renderSagittal) */}
				<div
					className={`flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-black ${
						mobileActiveTab === "sagittal" ? "flex-1 flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-endo-sagittal-viewport"
				>
					<div className="absolute top-2 left-2 z-30 pointer-events-none bg-black/75 px-2 py-0.5 rounded border border-white/15 text-[10px] text-zinc-200 font-medium">
						Сагиттальный щёчно-язычный
					</div>
					{renderers.renderSagittal("flex-1 flex flex-col w-full h-full")}
				</div>

				{/* Bottom-Right: Cropped 3D Tooth Fragment or Orthogonal Cross-Section */}
				<div
					className={`flex flex-col min-h-0 min-w-0 w-full h-full relative rounded-lg overflow-hidden border border-[var(--line)] bg-black ${
						mobileActiveTab === "panoramic" || mobileActiveTab === "volume3d" ? "flex" : "hidden lg:flex"
					}`}
					data-testid="cbct-endo-3d-zoom-viewport"
				>
					{/* Mode Switcher: 3D Tooth Fragment vs Cross-Section */}
					<div className="absolute top-12 left-2 z-30 pointer-events-auto inline-flex items-center bg-[var(--paper-strong)]/95 backdrop-blur-md rounded-lg p-0.5 border border-[var(--line)] shadow-xs gap-0.5">
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setFourthQuadrantMode("volume3d")}
							className={`h-6 min-h-0 px-2 py-0.5 rounded-md text-[10px] font-medium gap-1 ${
								fourthQuadrantMode === "volume3d"
									? "bg-[var(--primary)]/15 text-[var(--primary)] border border-[var(--primary)]/40 shadow-xs"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
							}`}
							data-testid="cbct-endo-mode-volume3d"
							title="3D-фрагмент зуба"
							leftIcon={<Box className="w-3 h-3 shrink-0" />}
						>
							<span>3D Зуб #{selectedTooth}</span>
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setFourthQuadrantMode("cross_section")}
							className={`h-6 min-h-0 px-2 py-0.5 rounded-md text-[10px] font-medium gap-1 ${
								fourthQuadrantMode === "cross_section"
									? "bg-[var(--primary)]/15 text-[var(--primary)] border border-[var(--primary)]/40 shadow-xs"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
							}`}
							data-testid="cbct-endo-mode-crosssection"
							title="Ортогональный поперечный срез канала"
							leftIcon={<Layers className="w-3 h-3 shrink-0" />}
						>
							<span>Срез канала</span>
						</DenteButton>
					</div>

					{/* 4th Viewport Render Content */}
					{fourthQuadrantMode === "volume3d"
						? renderers.renderVolume3D("flex-1 flex flex-col w-full h-full", {
								isEndoMode: true,
								initialPreset: "transparent_skull",
								hideImplants: true,
								...(toothCropBounds ? { initialClipping: toothCropBounds } : {}),
						  })
						: renderers.renderCrossSection("flex-1 flex flex-col w-full h-full")}
				</div>

				{/* Desktop Interactive 4-Way Splitters */}
				{/* Vertical Splitter Bar */}
				<div
					onPointerDown={(e) => {
						e.preventDefault();
						setIsDraggingSplitter("x");
					}}
					style={{ left: `calc(${(splitX * 100).toFixed(2)}% - 3px)` }}
					className="hidden lg:block absolute top-0 bottom-0 w-1.5 cursor-col-resize z-30 group"
					title="Перетащите для изменения ширины окон (двойной клик — сброс 50%)"
					onDoubleClick={() => setSplitX(0.5)}
					data-testid="cbct-endo-vertical-splitter"
				>
					<div className="w-0.5 h-full mx-auto bg-[var(--line)] group-hover:bg-[var(--primary)] transition-colors" />
				</div>

				{/* Horizontal Splitter Bar */}
				<div
					onPointerDown={(e) => {
						e.preventDefault();
						setIsDraggingSplitter("y");
					}}
					style={{ top: `calc(${(splitY * 100).toFixed(2)}% - 3px)` }}
					className="hidden lg:block absolute left-0 right-0 h-1.5 cursor-row-resize z-30 group"
					title="Перетащите для изменения высоты окон (двойной клик — сброс 50%)"
					onDoubleClick={() => setSplitY(0.5)}
					data-testid="cbct-endo-horizontal-splitter"
				>
					<div className="h-0.5 w-full my-auto bg-[var(--line)] group-hover:bg-[var(--primary)] transition-colors" />
				</div>

				{/* Central 4-Way Crosshair Splitter Knob */}
				<div
					onPointerDown={(e) => {
						e.preventDefault();
						setIsDraggingSplitter("center");
					}}
					onDoubleClick={() => {
						setSplitX(0.5);
						setSplitY(0.5);
					}}
					style={{
						left: `calc(${(splitX * 100).toFixed(2)}% - 7px)`,
						top: `calc(${(splitY * 100).toFixed(2)}% - 7px)`,
					}}
					className="hidden lg:flex absolute w-3.5 h-3.5 rounded-full bg-[var(--paper-strong)] border border-[var(--line)] hover:border-[var(--primary)] items-center justify-center cursor-move z-40 shadow-md group transition-transform hover:scale-125"
					title="4-сторонний сплиттер: перетащите для изменения размеров окон (двойной клик — сброс 50/50)"
					data-testid="cbct-endo-grid-splitter-knob"
				>
					<div className="w-1 h-1 rounded-full bg-[var(--ink-muted)] group-hover:bg-[var(--primary)]" />
				</div>
				</div>

				{/* Docked Non-Overlapping Endo Compass 3D Panel */}
				{isCompassOpen && (
					<aside
						className="max-lg:absolute max-lg:inset-x-2 max-lg:bottom-2 lg:w-72 shrink-0 z-40 overflow-y-auto bg-[var(--paper)] border-l border-[var(--line)] p-2.5 flex flex-col gap-2.5 rounded-r-lg"
						data-testid="cbct-endo-floating-compass"
					>
						<EndoCompassPanel
							data={compassData}
							isAnalyzing={isAnalyzing}
							activeCanalId={activeCanalId}
							onSelectCanal={setActiveCanalId}
							onRunAnalysis={handleTriggerRerun}
							onExportToEmr={handleExportEmrAction}
							onExportToPlan={handleExportPlanAction}
							onClose={() => setIsCompassOpen(false)}
						/>
						<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-1.5 text-[11px] text-[var(--ink-muted)]">
							<div className="flex items-center justify-between">
								<span className="font-semibold text-[var(--ink)]">Протокол эндодонтии</span>
								<span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--primary)]">
									Зуб #{selectedTooth}
								</span>
							</div>
							<ul className="space-y-1 text-[10px] leading-snug">
								<li>1. Продольная ось — проверка изгиба и облитерации.</li>
								<li>2. Поперечный срез — подсчёт устьев и доп. каналов (MB2).</li>
								<li>3. Сагиттальный срез — периапикальная область и длина корня.</li>
							</ul>
						</div>
					</aside>
				)}
			</div>
		</div>
	);
};
