/**
 * DENTE Dental CRM — Gate 0 Anatomical Tooth Single Cell
 * Renders Wheeler 2.5D tooth with selection ring & status badge.
 * Mandate 8b <= 120 lines.
 */

import React, { useCallback, useMemo } from "react";
import {
	getSupernumeraryDefaultInfo,
	isMaxillaryTooth,
	isPatientLeftSide,
	isSupernumeraryToothNumber,
	type OdontogramPerspective,
} from "@dental/shared";
import type { ToothData } from "../ToothChart";
import { AnatomicalTooth } from "../gate0/AnatomicalTooth";
import { toothDataToGate0Flags } from "../gate0/gate0ToothAdapter";
import { DenteButton } from "../../ui";
import {
	Raster3dToothLayer,
	Vector25dParityOverlay,
	type OdontogramRenderMode,
} from "../gate0/hybrid3d";

export interface AnatomicalGate0CellProps {
	readonly toothNumber: number;
	readonly toothData?: ToothData | undefined;
	readonly isSelected: boolean;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly renderMode?: OdontogramRenderMode | undefined;
	readonly showGingivalMargin?: boolean | undefined;
	readonly onClick?: ((e: React.MouseEvent<HTMLElement>, toothNumber: number) => void) | undefined;
	readonly hasLeftBridgeNeighbor?: boolean | undefined;
	readonly hasRightBridgeNeighbor?: boolean | undefined;
	readonly isCompactViewport?: boolean | undefined;
	readonly pairedToothNumber?: number | undefined;
	readonly pairedToothData?: ToothData | undefined;
	readonly isPairedSelected?: boolean | undefined;
	readonly perspective?: OdontogramPerspective | undefined;
	readonly mode?: "clinical" | "interactive" | "history" | "patient_portal" | "compact_preview" | undefined;
	readonly isDimmed?: boolean | undefined;
}

function getBaseDesktopToothWidthPx(toothNumber: number): number {
	const pos = isSupernumeraryToothNumber(toothNumber)
		? getSupernumeraryDefaultInfo(toothNumber).positionDigit
		: toothNumber % 10;
	const isUpper = isMaxillaryTooth(toothNumber);
	if (pos === 1 || pos === 2) {
		if (isUpper) {
			return pos === 1 ? 42 : 38;
		}
		return 32;
	}
	if (pos === 3) {
		return 40;
	}
	if (pos === 4 || pos === 5) {
		return 46;
	}
	return 60;
}

function getWheelerToothWidthClass(toothNumber: number): string {
	const pos = isSupernumeraryToothNumber(toothNumber)
		? getSupernumeraryDefaultInfo(toothNumber).positionDigit
		: toothNumber % 10;
	const isUpper = isMaxillaryTooth(toothNumber);
	if (pos === 1 || pos === 2) {
		if (isUpper) {
			return pos === 1 ? "w-[46px] sm:w-[42px]" : "w-[40px] sm:w-[38px]";
		}
		return "w-[42px] sm:w-[32px]";
	}
	if (pos === 3) {
		return isUpper ? "w-[44px] sm:w-[40px]" : "w-[42px] sm:w-[40px]";
	}
	if (pos === 4 || pos === 5) {
		return "w-[50px] sm:w-[46px]";
	}
	return "w-[56px] sm:w-[60px]";
}

export function areAnatomicalGate0CellPropsEqual(
	prev: Readonly<AnatomicalGate0CellProps>,
	next: Readonly<AnatomicalGate0CellProps>,
): boolean {
	if (prev.toothNumber !== next.toothNumber) return false;
	if (prev.isSelected !== next.isSelected) return false;
	if (prev.isDark !== next.isDark) return false;
	if (prev.zoom !== next.zoom) return false;
	if (prev.renderMode !== next.renderMode) return false;
	if (prev.showGingivalMargin !== next.showGingivalMargin) return false;
	if (prev.hasLeftBridgeNeighbor !== next.hasLeftBridgeNeighbor) return false;
	if (prev.hasRightBridgeNeighbor !== next.hasRightBridgeNeighbor) return false;
	if (prev.isCompactViewport !== next.isCompactViewport) return false;
	if (prev.pairedToothNumber !== next.pairedToothNumber) return false;
	if (prev.isPairedSelected !== next.isPairedSelected) return false;
	if (prev.perspective !== next.perspective) return false;
	if (prev.mode !== next.mode) return false;
	if (prev.isDimmed !== next.isDimmed) return false;
	if (prev.onClick !== next.onClick) return false;

	if (prev.pairedToothData !== next.pairedToothData) {
		if (!prev.pairedToothData || !next.pairedToothData) return false;
		if (prev.pairedToothData.state !== next.pairedToothData.state) return false;
		if (prev.pairedToothData.clinicalData !== next.pairedToothData.clinicalData) return false;
		if (prev.pairedToothData.concurrentLayers !== next.pairedToothData.concurrentLayers) return false;
	}

	if (prev.toothData === next.toothData) return true;
	if (!prev.toothData || !next.toothData) return false;

	if (prev.toothData.state !== next.toothData.state) return false;
	if (prev.toothData.material !== next.toothData.material) return false;
	if (prev.toothData.mobility !== next.toothData.mobility) return false;
	if (prev.toothData.hasPost !== next.toothData.hasPost) return false;
	if (prev.toothData.postType !== next.toothData.postType) return false;
	if (prev.toothData.periapicalLesion !== next.toothData.periapicalLesion) return false;
	if (prev.toothData.rootResorptionStage !== next.toothData.rootResorptionStage) return false;
	if (prev.toothData.bridgeRole !== next.toothData.bridgeRole) return false;
	if (prev.toothData.gingivalRecession !== next.toothData.gingivalRecession) return false;
	if (prev.toothData.pocketDepth !== next.toothData.pocketDepth) return false;
	if (prev.toothData.pocketDepthMm !== next.toothData.pocketDepthMm) return false;
	if (prev.toothData.maxPocketDepth !== next.toothData.maxPocketDepth) return false;
	if (prev.toothData.furcation !== next.toothData.furcation) return false;
	if (prev.toothData.furcationGrade !== next.toothData.furcationGrade) return false;
	if (prev.toothData.canalObturation !== next.toothData.canalObturation) return false;
	if (prev.toothData.calculus !== next.toothData.calculus) return false;
	if (prev.toothData.hasSecondaryCaries !== next.toothData.hasSecondaryCaries) return false;
	if (prev.toothData.hasApicoectomy !== next.toothData.hasApicoectomy) return false;
	if (prev.toothData.bopSites !== next.toothData.bopSites) return false;
	if (prev.toothData.clinicalData !== next.toothData.clinicalData) return false;
	if (prev.toothData.concurrentLayers !== next.toothData.concurrentLayers) return false;

	const prevSurfaces = prev.toothData.surfaces ?? [];
	const nextSurfaces = next.toothData.surfaces ?? [];
	if (prevSurfaces.length !== nextSurfaces.length) return false;
	for (let i = 0; i < prevSurfaces.length; i++) {
		if (prevSurfaces[i] !== nextSurfaces[i]) return false;
	}

	return true;
}

export const AnatomicalGate0Cell: React.FC<AnatomicalGate0CellProps> = React.memo(({
	toothNumber,
	toothData,
	isSelected,
	isDark,
	zoom,
	renderMode = "raster3d",
	showGingivalMargin = true,
	onClick,
	hasLeftBridgeNeighbor,
	hasRightBridgeNeighbor,
	isCompactViewport,
	pairedToothNumber,
	pairedToothData,
	isPairedSelected = false,
	perspective = "doctor",
	mode,
	isDimmed = false,
}) => {
	const flags = useMemo(
		() => toothDataToGate0Flags(toothData ?? { toothNumber, state: "Healthy" }),
		[toothData, toothNumber],
	);
	const widthClass = getWheelerToothWidthClass(toothNumber);
	const isUpper = isMaxillaryTooth(toothNumber);
	const isSupernumerary = isSupernumeraryToothNumber(toothNumber);
	const effectiveFlipped = perspective === "patient" ? !isPatientLeftSide(toothNumber) : undefined;

	const vectorLayers = useMemo(() => {
		const rawState = String(toothData?.state ?? "").toLowerCase();
		if (rawState === "veneer" && !flags.statusBadge) {
			return { ...flags, statusBadge: "veneer" };
		}
		if (rawState === "planned_implant") {
			return {
				...flags,
				implant: false,
				roots: false,
				crown: false,
				statusBadge: flags.statusBadge ?? "implant",
			};
		}
		if (
			(toothData?.canalObturation || rawState === "resection" || rawState === "root_canal_treated") &&
			!flags.crown &&
			!flags.zirconiaCrown &&
			!flags.composite &&
			!flags.caries &&
			!flags.guttaPercha &&
			!flags.statusBadge
		) {
			return { ...flags, guttaPercha: true };
		}
		return flags;
	}, [flags, toothData]);

	const handleClick = useCallback(
		(e: React.MouseEvent<HTMLElement>) => {
			onClick?.(e, toothNumber);
		},
		[onClick, toothNumber],
	);

	const handlePairedClick = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			e.stopPropagation();
			if (pairedToothNumber !== undefined) {
				onClick?.(e, pairedToothNumber);
			}
		},
		[onClick, pairedToothNumber],
	);

	const pairedStateActive = Boolean(pairedToothData?.state && String(pairedToothData.state).toLowerCase() !== "healthy");
	const dualPairButton = pairedToothNumber !== undefined ? (
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			onClick={handlePairedClick}
			data-testid={`dual-pair-tooth-${pairedToothNumber}`}
			title={`Постоянный зачаток / зуб ${pairedToothNumber} (в паре с ${toothNumber})`}
			className={`relative z-10 !inline-flex !items-center !justify-center !gap-1 !min-h-[22px] !h-[22px] max-md:!min-h-[36px] max-md:!h-9 !px-1.5 !py-0 !rounded-md !text-[10px] !font-semibold !font-mono tabular-nums ${
				isPairedSelected
					? "!bg-[var(--teal-surface)] !text-[var(--accent-text,var(--primary))] !border-[var(--primary)] shadow-xs"
					: pairedStateActive
						? "!bg-[var(--paper)] !text-[var(--primary)] !border-[var(--primary)]/50 hover:!border-[var(--primary)]"
						: "!bg-[var(--paper-soft)] !text-[var(--ink-muted)] !border-[var(--line)] hover:!text-[var(--ink)]"
			}`}
		>
			<span className="inline-block align-middle w-1.5 h-1.5 rounded-full bg-current opacity-80 shrink-0" aria-hidden="true" />
			<span>{pairedToothNumber}</span>
		</DenteButton>
	) : null;

	const compactPreviewCellStyle =
		mode === "compact_preview" && !isCompactViewport && zoom < 0.4
			? {
					width: `${Math.max(
						22,
						Math.round(
							getBaseDesktopToothWidthPx(toothNumber) *
								Math.max(0.56, Math.min(1, zoom / 0.48)),
						),
					)}px`,
				}
			: undefined;

	return (
		<div
			data-testid={`anatomical-tooth-cell-${toothNumber}`}
			data-plan-tooth={mode === "patient_portal" ? `plan-tooth-${toothNumber}` : undefined}
			data-tooth-number={toothNumber}
			data-paired-tooth-number={pairedToothNumber ?? undefined}
			data-supernumerary={isSupernumerary ? "true" : undefined}
			data-render-mode={renderMode}
			onClick={handleClick}
			style={compactPreviewCellStyle}
			className={`group relative flex flex-col items-center justify-start px-0 py-1 max-md:py-0.5 rounded-lg transition-all duration-150 cursor-pointer select-none shrink-0 ${
				compactPreviewCellStyle ? "" : widthClass
			} ${
				mode === "compact_preview"
					? zoom <= 0.28
						? "min-h-[56px]"
						: zoom <= 0.34
							? "min-h-[68px]"
							: "min-h-[92px] sm:min-h-[96px]"
					: "min-h-[96px] sm:min-h-[164px]"
			} ${
				isDimmed ? "opacity-35" : ""
			} ${
				isSelected
					? "ring-2 ring-[var(--primary)] bg-[var(--primary)]/10 shadow-sm"
					: "hover:bg-[var(--paper-soft)] active:scale-95"
			}`}
		>
			{isUpper && dualPairButton && <div className="mb-0.5">{dualPairButton}</div>}
			{isSupernumerary && (
				<span
					className={`pointer-events-none absolute ${
						isUpper ? "bottom-0.5" : "top-0.5"
					} left-1/2 -translate-x-1/2 z-10 text-[9px] font-semibold leading-none px-1 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)]`}
					data-testid={`supernumerary-badge-${toothNumber}`}
				>
					Св.
				</span>
			)}
			<div className="pointer-events-none flex items-center justify-center overflow-visible relative">
				{renderMode === "raster3d" ? (
					<Raster3dToothLayer
						toothNumber={toothNumber}
						toothData={toothData}
						layers={flags}
						isDark={isDark}
						zoom={zoom}
						isFlipped={effectiveFlipped}
						showGingivalMargin={showGingivalMargin}
						badgeRadius={isCompactViewport ? 16.5 : mode === "compact_preview" && zoom <= 0.36 ? 15.5 : 13.5}
						badgeCy={isUpper ? 16 : 176}
						hasLeftBridgeNeighbor={hasLeftBridgeNeighbor}
						hasRightBridgeNeighbor={hasRightBridgeNeighbor}
						isCompactViewport={isCompactViewport}
					/>
				) : (
					<>
						<Vector25dParityOverlay
							toothNumber={toothNumber}
							toothData={toothData}
							layers={flags}
							isDark={isDark}
							zoom={zoom}
							hasLeftBridgeNeighbor={hasLeftBridgeNeighbor}
							hasRightBridgeNeighbor={hasRightBridgeNeighbor}
							layerRole="bridge"
						/>
						<div className="relative z-[2]">
							<AnatomicalTooth
								toothNumber={toothNumber}
								layers={vectorLayers}
								isDark={isDark}
								zoom={zoom}
								isFlipped={effectiveFlipped}
								badgeRadius={isCompactViewport ? 17.5 : mode === "compact_preview" && zoom <= 0.36 ? 15.5 : 13.5}
								badgeCy={isUpper ? 16 : 176}
							/>
						</div>
						<Vector25dParityOverlay
							toothNumber={toothNumber}
							toothData={toothData}
							layers={flags}
							isDark={isDark}
							zoom={zoom}
							hasLeftBridgeNeighbor={hasLeftBridgeNeighbor}
							hasRightBridgeNeighbor={hasRightBridgeNeighbor}
							layerRole="overlay"
						/>
					</>
				)}
			</div>
			{!isUpper && dualPairButton && <div className="mt-0.5">{dualPairButton}</div>}
		</div>
	);
}, areAnatomicalGate0CellPropsEqual);

AnatomicalGate0Cell.displayName = "AnatomicalGate0Cell";
