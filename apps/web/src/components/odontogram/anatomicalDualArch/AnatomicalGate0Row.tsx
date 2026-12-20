/**
 * DENTE Dental CRM — Gate 0 Anatomical Arch Row (Maxilla / Mandible)
 * Renders left & right quadrants separated by Facial Midline Guide.
 * Mandate 8b <= 120 lines.
 */

import React from "react";
import type { OdontogramPerspective } from "@dental/shared";
import type { ToothData } from "../ToothChart";
import type { OdontogramRenderMode } from "../gate0/hybrid3d";
import { AnatomicalGate0Cell } from "./AnatomicalGate0Cell";
import { ArchGingivalMarginOverlay } from "./ArchGingivalMarginOverlay";
import { WHEELER_COMPACT_BREAKPOINT_PX } from "../gate0/hybrid3d/tooth3dAnchorManifest";

export interface AnatomicalGate0RowProps {
	readonly isUpper: boolean;
	readonly leftTeeth: readonly number[];
	readonly rightTeeth: readonly number[];
	readonly teethDataMap?: Map<number, ToothData> | undefined;
	readonly selectedTeeth?: readonly number[] | undefined;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly renderMode?: OdontogramRenderMode | undefined;
	readonly showGingivalMargin?: boolean | undefined;
	readonly onToothClick?: ((e: React.MouseEvent<HTMLElement>, num: number) => void) | undefined;
	readonly archTitle?: string | undefined;
	readonly dualPairs?: ReadonlyMap<number, number> | undefined;
	readonly perspective?: OdontogramPerspective | undefined;
	readonly mode?: "clinical" | "interactive" | "history" | "patient_portal" | "compact_preview" | undefined;
	readonly dimmedTeeth?: readonly number[] | undefined;
}

const EMPTY_MAP = new Map<number, ToothData>();
const EMPTY_SELECTED: readonly number[] = [];

function isBridgeTooth(td?: ToothData | undefined): boolean {
	if (!td) return false;
	const st = String(td.state ?? "").toLowerCase();
	const br = String(td.bridgeRole ?? "").toLowerCase();
	return (
		st === "bridge" ||
		st === "bridge_abutment" ||
		st === "мост" ||
		br.includes("pillar") ||
		br.includes("abutment") ||
		br.includes("pontic") ||
		br.includes("опор") ||
		br.includes("промеж")
	);
}

export const AnatomicalGate0Row: React.FC<AnatomicalGate0RowProps> = React.memo(({
	isUpper,
	leftTeeth,
	rightTeeth,
	teethDataMap = EMPTY_MAP,
	selectedTeeth = EMPTY_SELECTED,
	isDark,
	zoom,
	renderMode = "raster3d",
	showGingivalMargin = true,
	onToothClick,
	archTitle,
	dualPairs,
	perspective = "doctor",
	mode,
	dimmedTeeth = EMPTY_SELECTED,
}) => {
	const selectedSet = React.useMemo(() => new Set(selectedTeeth), [selectedTeeth]);
	const dimmedSet = React.useMemo(() => new Set(dimmedTeeth), [dimmedTeeth]);
	const archRowRef = React.useRef<HTMLDivElement | null>(null);
	const [isCompactViewport, setIsCompactViewport] = React.useState<boolean>(() =>
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia(`(max-width: ${WHEELER_COMPACT_BREAKPOINT_PX - 1}px)`).matches,
	);

	React.useEffect(() => {
		if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
		const mq = window.matchMedia(`(max-width: ${WHEELER_COMPACT_BREAKPOINT_PX - 1}px)`);
		const sync = () => setIsCompactViewport(mq.matches);
		sync();
		mq.addEventListener("change", sync);
		return () => mq.removeEventListener("change", sync);
	}, []);

	const useRowArchGingivalOverlay = showGingivalMargin;
	const fullArchOrder = React.useMemo(() => [...leftTeeth, ...rightTeeth], [leftTeeth, rightTeeth]);
	const archIndexByTooth = React.useMemo(() => {
		const map = new Map<number, number>();
		fullArchOrder.forEach((n, i) => map.set(n, i));
		return map;
	}, [fullArchOrder]);

	const renderQuadrant = (teeth: readonly number[], testId: string) => (
		<div className="flex items-start gap-0" data-testid={testId}>
			{teeth.map((num) => {
				const archIdx = archIndexByTooth.get(num) ?? -1;
				const leftNeighbor = archIdx > 0 ? fullArchOrder[archIdx - 1] : undefined;
				const rightNeighbor = archIdx >= 0 && archIdx + 1 < fullArchOrder.length ? fullArchOrder[archIdx + 1] : undefined;
				const pairedNum = dualPairs?.get(num);
				return (
					<AnatomicalGate0Cell
						key={num}
						toothNumber={num}
						toothData={teethDataMap.get(num)}
						isSelected={selectedSet.has(num)}
						isDark={isDark}
						zoom={zoom}
						renderMode={renderMode}
						showGingivalMargin={showGingivalMargin && !useRowArchGingivalOverlay}
						hasLeftBridgeNeighbor={leftNeighbor !== undefined ? isBridgeTooth(teethDataMap.get(leftNeighbor)) : false}
						hasRightBridgeNeighbor={rightNeighbor !== undefined ? isBridgeTooth(teethDataMap.get(rightNeighbor)) : false}
						isCompactViewport={isCompactViewport}
						pairedToothNumber={pairedNum}
						pairedToothData={pairedNum !== undefined ? teethDataMap.get(pairedNum) : undefined}
						isPairedSelected={pairedNum !== undefined ? selectedSet.has(pairedNum) : false}
						perspective={perspective}
						mode={mode}
						isDimmed={dimmedSet.has(num)}
						onClick={onToothClick}
					/>
				);
			})}
		</div>
	);

	return (
		<div
			className={`flex flex-col items-start md:items-center w-full ${isUpper ? "order-1" : "order-3"}`}
			style={{ order: isUpper ? 1 : 3 }}
			data-testid={isUpper ? "anatomical-arch-upper" : "anatomical-arch-lower"}
		>
			{archTitle && isUpper && (
				<div className="hidden md:block text-[11px] font-bold text-[var(--ink-muted)] tracking-wider mb-0.5">
					{archTitle}
				</div>
			)}
			<div className="flex items-start justify-start md:justify-center w-max min-w-full sm:w-full">
				<div ref={archRowRef} className="relative inline-flex items-start justify-center gap-0.5">
					{renderQuadrant(leftTeeth, isUpper ? "quadrant-1" : "quadrant-4")}
					<div
						className="flex flex-col items-center justify-center mx-1 sm:mx-1.5 self-stretch select-none"
						title="Сагиттальная линия (Facial Midline Guide)"
					>
						<div className="w-[1.5px] h-full min-h-[56px] md:min-h-[84px] bg-[var(--primary)]/30 rounded-full" />
					</div>
					{renderQuadrant(rightTeeth, isUpper ? "quadrant-2" : "quadrant-3")}
					{useRowArchGingivalOverlay && (
						<ArchGingivalMarginOverlay
							isUpper={isUpper}
							leftTeeth={leftTeeth}
							rightTeeth={rightTeeth}
							teethDataMap={teethDataMap}
							isDark={isDark}
							zoom={zoom}
							renderMode={renderMode}
							isCompactViewport={isCompactViewport}
							rowRef={archRowRef}
						/>
					)}
				</div>
			</div>
			{archTitle && !isUpper && (
				<div className="hidden md:block text-[11px] font-bold text-[var(--ink-muted)] tracking-wider mt-0.5">
					{archTitle}
				</div>
			)}
		</div>
	);
});

AnatomicalGate0Row.displayName = "AnatomicalGate0Row";
