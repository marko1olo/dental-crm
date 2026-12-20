/**
 * DENTE Dental CRM — Seamless Dynamic Gingival Arch Margin Overlay (W57C / H-30)
 *
 * Renders a single continuous gingival curve across an entire jaw row
 * (left quadrant + interdental midline papilla + right quadrant) with pointer-events: none
 * and 0px seams between adjacent tooth cells.
 *
 * Viewport & render-mode invariance:
 * - Uses live DOM measurements (ResizeObserver + getBoundingClientRect) when mounted,
 *   paired with exact SSR/first-paint cell & midline widths from getCanonicalCellWidthPx /
 *   getCanonicalArchMidlineGapPx for desktop (>=640px) and mobile (<640px) -> 0 CLS and <=0.5px drift.
 * - In raster3d mode, projects each tooth's calibrated anchor.cej curve strictly by its
 *   height-scaled sprite box inside the cell lane, so narrow mobile crowns inside wide touch cells
 *   keep anatomically tight gingival scallops without wide air loops.
 * - In vector25d (and pediatric 51-85 fallback), aligns papilla & zenith to getVector25dCejSpec()
 *   accounting for maxillary translate(0, 32) and zoom scaling.
 */

import React, { useLayoutEffect, useEffect, useMemo, useState } from "react";
import { getSupernumeraryDefaultInfo, isSupernumeraryToothNumber } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import type { ToothData } from "../ToothChart";
import { scopeOdontogramId, useOdontogramIdPrefix } from "../gate0/OdontogramSharedDefsContext";
import {
	getCanonicalArchMidlineGapPx,
	getCanonicalCellWidthPx,
	getPxPerMm,
	getTooth3dAnchor,
	getVector25dCejSpec,
	RASTER_3D_VIEWBOX_HEIGHT,
	RASTER_3D_VIEWBOX_TOP,
	type OdontogramRenderMode,
} from "../gate0/hybrid3d/tooth3dAnchorManifest";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export interface MeasuredArchLayout {
	readonly totalWidth: number;
	readonly spansByTooth: ReadonlyMap<number, { readonly xStart: number; readonly xEnd: number }>;
}

export interface ArchGingivalMarginOverlayProps {
	readonly isUpper: boolean;
	readonly leftTeeth: readonly number[];
	readonly rightTeeth: readonly number[];
	readonly teethDataMap: Map<number, ToothData>;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly renderMode?: OdontogramRenderMode | undefined;
	readonly isCompactViewport?: boolean | undefined;
	readonly rowRef?: React.RefObject<HTMLDivElement | null> | undefined;
}

function readRecessionMm(toothData?: ToothData | undefined): number {
	if (!toothData) return 0;
	if (typeof toothData.gingivalRecession === "number" && Number.isFinite(toothData.gingivalRecession)) {
		return Math.max(0, Math.min(9, toothData.gingivalRecession));
	}
	if (isPlainRecord(toothData.clinicalData)) {
		const raw = toothData.clinicalData.recessionMm ?? toothData.clinicalData.gingivalRecession;
		if (typeof raw === "number" && Number.isFinite(raw)) {
			return Math.max(0, Math.min(9, raw));
		}
	}
	const stateLower = String(toothData.state ?? "").toLowerCase();
	if (stateLower === "recession") {
		return 1.6;
	}
	if (stateLower === "periodontitis_mild") return 0.5;
	if (stateLower === "periodontitis_moderate") return 0.9;
	if (stateLower === "periodontitis_severe") return 1.3;
	return 0;
}

interface GingivalCellGeometry {
	readonly toothNumber: number;
	readonly xStart: number;
	readonly xCenter: number;
	readonly xEnd: number;
	readonly papillaY: number;
	readonly zenithY: number;
	readonly isMissing: boolean;
	readonly isPontic: boolean;
	readonly isEdentulous: boolean;
	readonly isImplant: boolean;
	readonly recessionMm: number;
	readonly recessionShift: number;
	readonly basePapillaY: number;
	readonly baseArchDepth: number;
}

function toArchSvgY(spriteY: number): number {
	return ((spriteY - RASTER_3D_VIEWBOX_TOP) / RASTER_3D_VIEWBOX_HEIGHT) * 218;
}

function useMeasuredArchLayout(
	rowRef: React.RefObject<HTMLDivElement | null> | undefined,
	layoutSignature: string,
): MeasuredArchLayout | undefined {
	const [layout, setLayout] = useState<MeasuredArchLayout | undefined>(undefined);

	useIsomorphicLayoutEffect(() => {
		const rowEl = rowRef?.current;
		if (!rowEl) return;

		const measure = () => {
			if (typeof rowEl.getBoundingClientRect !== "function" || typeof rowEl.querySelectorAll !== "function") return;
			const rowRect = rowEl.getBoundingClientRect();
			if (rowRect.width <= 0) return;

			const cellNodes = rowEl.querySelectorAll<HTMLElement>('[data-testid^="anatomical-tooth-cell-"]');
			if (cellNodes.length === 0) return;

			const nextSpans = new Map<number, { readonly xStart: number; readonly xEnd: number }>();
			for (const node of cellNodes) {
				const numAttr = node.getAttribute("data-tooth-number");
				const fdi = Number(numAttr);
				if (!Number.isFinite(fdi)) continue;
				const rect = node.getBoundingClientRect();
				if (rect.width <= 0) continue;
				nextSpans.set(fdi, {
					xStart: rect.left - rowRect.left,
					xEnd: rect.right - rowRect.left,
				});
			}

			if (nextSpans.size === 0) return;

			setLayout((prev) => {
				if (prev && Math.abs(prev.totalWidth - rowRect.width) <= 0.2 && prev.spansByTooth.size === nextSpans.size) {
					let unchanged = true;
					for (const [fdi, span] of nextSpans) {
						const oldSpan = prev.spansByTooth.get(fdi);
						if (!oldSpan || Math.abs(oldSpan.xStart - span.xStart) > 0.2 || Math.abs(oldSpan.xEnd - span.xEnd) > 0.2) {
							unchanged = false;
							break;
						}
					}
					if (unchanged) return prev;
				}
				return { totalWidth: rowRect.width, spansByTooth: nextSpans };
			});
		};

		measure();
		const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
		observer?.observe(rowEl);
		window.addEventListener("resize", measure);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", measure);
		};
	}, [rowRef, layoutSignature]);

	return layout;
}

export function buildGingivalArchGeometry(params: {
	readonly isUpper: boolean;
	readonly leftTeeth: readonly number[];
	readonly rightTeeth: readonly number[];
	readonly teethDataMap: Map<number, ToothData>;
	readonly renderMode: OdontogramRenderMode;
	readonly zoom?: number | undefined;
	readonly isCompactViewport?: boolean | undefined;
	readonly measuredLayout?: MeasuredArchLayout | undefined;
}): {
	readonly totalWidth: number;
	readonly marginPath: string;
	readonly mistFillPath: string;
	readonly cells: readonly GingivalCellGeometry[];
} {
	const {
		isUpper,
		leftTeeth,
		rightTeeth,
		teethDataMap,
		renderMode,
		isCompactViewport = false,
		measuredLayout,
	} = params;
	const effectiveZoom = params.zoom ?? (isCompactViewport ? 0.48 : 0.76);
	const midlineGap = getCanonicalArchMidlineGapPx(isCompactViewport);
	const dirApical = isUpper ? -1 : 1;
	const allTeeth = [...leftTeeth, ...rightTeeth];
	const hasFullMeasuredSpans =
		Boolean(measuredLayout) &&
		allTeeth.length > 0 &&
		allTeeth.every((num) => measuredLayout?.spansByTooth.has(num));

	const cells: GingivalCellGeometry[] = [];
	let cursorX = 0;

	const appendTeeth = (teeth: readonly number[]) => {
		for (const num of teeth) {
			const measuredSpan = hasFullMeasuredSpans ? measuredLayout?.spansByTooth.get(num) : undefined;
			const span = measuredSpan
				? measuredSpan.xEnd - measuredSpan.xStart
				: getCanonicalCellWidthPx(num, isCompactViewport);
			const xStart = measuredSpan ? measuredSpan.xStart : cursorX;
			const xEnd = measuredSpan ? measuredSpan.xEnd : cursorX + span;

			const td = teethDataMap.get(num);
			const stateStr = String(td?.state ?? "Healthy");
			const stateLower = stateStr.toLowerCase();
			const bridgeRaw = typeof td?.bridgeRole === "string" ? td.bridgeRole.toLowerCase() : "";
			const isMissing = stateLower === "missing" || stateLower === "extracted" || stateLower === "о";
			const isPontic = bridgeRaw.includes("pontic") || bridgeRaw.includes("промеж") || (stateLower === "bridge" && !bridgeRaw);
			const isEdentulous = isMissing || isPontic;
			const isImplant = !isEdentulous && (stateLower === "implant" || stateLower === "и" || stateLower === "ик" || stateLower === "ив");
			const recessionMm = isEdentulous ? 0 : readRecessionMm(td);

			const resolvedAnchorNum = isSupernumeraryToothNumber(num)
				? getSupernumeraryDefaultInfo(num).defaultAdjacentFdi
				: num;
			const anchor = renderMode === "raster3d" ? getTooth3dAnchor(resolvedAnchorNum) : null;
			const vecCej = getVector25dCejSpec(resolvedAnchorNum);
			let basePapillaY = vecCej.papillaY;
			let baseArchDepth = Math.abs(vecCej.zenithY - vecCej.papillaY);
			let pxPerMmArch = 3.8;

			if (renderMode === "raster3d" && anchor) {
				const defaultPapillaSpriteY = isUpper ? 389.5 : 185.5;
				const edgeSpriteY = anchor.cej[0]?.[1] ?? defaultPapillaSpriteY;
				const zenithSpriteY = isUpper
					? Math.min(...anchor.cej.map(([, y]) => y))
					: Math.max(...anchor.cej.map(([, y]) => y));
				basePapillaY = toArchSvgY(edgeSpriteY);
				baseArchDepth = Math.abs(toArchSvgY(zenithSpriteY) - basePapillaY);
				pxPerMmArch = getPxPerMm(resolvedAnchorNum, anchor) * (218 / RASTER_3D_VIEWBOX_HEIGHT);
			}

			const recessionShift = Math.min(8.5, recessionMm * pxPerMmArch * 0.56);
			let zenithY: number;
			let papillaY = basePapillaY;

			if (isPontic) {
				papillaY = basePapillaY;
				zenithY = basePapillaY + dirApical * (baseArchDepth * (renderMode === "raster3d" ? 0.78 : 0.8));
			} else if (isMissing) {
				papillaY = basePapillaY + dirApical * 2.5;
				zenithY = basePapillaY + dirApical * 3.2;
			} else if (isImplant) {
				zenithY = basePapillaY + dirApical * (baseArchDepth * 0.68 + 1.5 + recessionShift);
			} else {
				zenithY = basePapillaY + dirApical * (baseArchDepth + recessionShift);
			}

			cells.push({
				toothNumber: num,
				xStart,
				xCenter: (xStart + xEnd) * 0.5,
				xEnd,
				papillaY,
				zenithY,
				isMissing,
				isPontic,
				isEdentulous,
				isImplant,
				recessionMm,
				recessionShift,
				basePapillaY,
				baseArchDepth,
			});
			cursorX = xEnd;
		}
	};

	appendTeeth(leftTeeth);
	if (leftTeeth.length > 0 && rightTeeth.length > 0 && !hasFullMeasuredSpans) {
		cursorX += midlineGap;
	}
	appendTeeth(rightTeeth);

	const totalWidth = Math.max(100, hasFullMeasuredSpans && measuredLayout ? measuredLayout.totalWidth : cursorX);
	const first = cells[0];
	const last = cells[cells.length - 1];
	if (!first || !last) {
		return { totalWidth, marginPath: "", mistFillPath: "", cells };
	}

	const f = (n: number) => n.toFixed(1);
	const segs: string[] = [];
	const startX = -4;
	const endX = totalWidth + 4;
	const edgeY = first.papillaY + dirApical * 2;
	const pxPerSpriteUnit = (218 * effectiveZoom) / RASTER_3D_VIEWBOX_HEIGHT;

	segs.push(`M ${f(startX)},${f(edgeY)}`);
	segs.push(`L ${f(first.xStart)},${f(first.papillaY)}`);

	const appendNeckScallop = (
		xStart: number,
		xEnd: number,
		neckLeftX: number,
		neckCenterX: number,
		neckRightX: number,
		leftExitY: number,
		rightJoinY: number,
		zenithY: number,
		isImplant: boolean,
	) => {
		const leftClamped = Math.max(xStart, Math.min(neckCenterX - 1, neckLeftX));
		const rightClamped = Math.min(xEnd, Math.max(neckCenterX + 1, neckRightX));
		const neckW = Math.max(4, rightClamped - leftClamped);
		const cpInset = isImplant ? neckW * 0.24 : neckW * 0.34;
		if (leftClamped > xStart + 0.4) {
			segs.push(`L ${f(leftClamped)},${f(leftExitY)}`);
		}
		segs.push(
			`C ${f(leftClamped + cpInset * 0.65)},${f(leftExitY)} ${f(neckCenterX - cpInset)},${f(zenithY)} ${f(neckCenterX)},${f(zenithY)}`,
		);
		segs.push(
			`C ${f(neckCenterX + cpInset)},${f(zenithY)} ${f(rightClamped - cpInset * 0.65)},${f(rightJoinY)} ${f(rightClamped)},${f(rightJoinY)}`,
		);
		if (rightClamped < xEnd - 0.4) {
			segs.push(`L ${f(xEnd)},${f(rightJoinY)}`);
		}
	};

	for (let i = 0; i < cells.length; i++) {
		const c = cells[i];
		if (!c) continue;
		const w = c.xEnd - c.xStart;
		const leftExitY = i > 0 ? ((cells[i - 1]?.papillaY ?? c.papillaY) + c.papillaY) * 0.5 : c.papillaY;
		const rightJoinY = i < cells.length - 1 ? ((cells[i + 1]?.papillaY ?? c.papillaY) + c.papillaY) * 0.5 : c.papillaY;

		if (i > 0) {
			const prev = cells[i - 1];
			if (prev && c.xStart - prev.xEnd > 2) {
				// Anatomical midline interdental papilla peaking coronally across sagittal divider
				const midX = (prev.xEnd + c.xStart) * 0.5;
				const midPapillaY = (prev.papillaY + c.papillaY) * 0.5 - dirApical * 5.2;
				segs.push(`Q ${f(midX)},${f(midPapillaY)} ${f(c.xStart)},${f(c.papillaY)}`);
			}
		}

		if (c.isMissing) {
			segs.push(
				`C ${f(c.xStart + w * 0.34)},${f(c.zenithY)} ${f(c.xEnd - w * 0.34)},${f(c.zenithY)} ${f(c.xEnd)},${f(rightJoinY)}`,
			);
			continue;
		}

		const anchor = renderMode === "raster3d" ? getTooth3dAnchor(c.toothNumber) : null;

		if (anchor) {
			const spriteLeftX = c.xStart + (w - anchor.w * pxPerSpriteUnit) * 0.5;
			if (c.isPontic || c.isImplant) {
				const crownLeftX = spriteLeftX + anchor.crownL * pxPerSpriteUnit;
				const crownRightX = spriteLeftX + anchor.crownR * pxPerSpriteUnit;
				const crownCenterX = spriteLeftX + (anchor.crownL + anchor.crownR) * 0.5 * pxPerSpriteUnit;
				appendNeckScallop(
					c.xStart,
					c.xEnd,
					crownLeftX,
					crownCenterX,
					crownRightX,
					leftExitY,
					rightJoinY,
					c.zenithY,
					c.isImplant,
				);
				continue;
			}

			// Project real 3D sprite anchor.cej points onto [xStart, xEnd] so scallop matches exact enamel neck width
			const edgeSpriteY = anchor.cej[0]?.[1] ?? (isUpper ? 389.5 : 185.5);
			const activePts = anchor.cej.filter(([, sy]) => Math.abs(sy - edgeSpriteY) > 0.4);
			const neckStartSx = activePts[0]?.[0] ?? anchor.crownL;
			const neckEndSx = activePts[activePts.length - 1]?.[0] ?? anchor.crownR;
			const neckSpanSx = Math.max(12, neckEndSx - neckStartSx);

			const insidePts: { readonly x: number; readonly y: number }[] = [];
			for (const [sx, sy] of anchor.cej) {
				const px = spriteLeftX + sx * pxPerSpriteUnit;
				if (px < c.xStart + 0.35 || px > c.xEnd - 0.35) continue;
				const norm = Math.max(0, Math.min(1, (sx - neckStartSx) / neckSpanSx));
				const weight = c.recessionShift > 0 ? Math.pow(Math.sin(norm * Math.PI), 1.1) : 0;
				const py = toArchSvgY(sy) + dirApical * c.recessionShift * weight;
				insidePts.push({ x: px, y: py });
			}

			if (insidePts.length >= 3) {
				const pFirst = insidePts[0];
				const pLast = insidePts[insidePts.length - 1];
				if (pFirst && pLast) {
					if (pFirst.x > c.xStart + 0.4) {
						segs.push(`L ${f(pFirst.x)},${f(pFirst.y)}`);
					}
					for (let k = 1; k < insidePts.length; k++) {
						const prevPt = insidePts[k - 1];
						const currPt = insidePts[k];
						if (!prevPt || !currPt) continue;
						const mx = (prevPt.x + currPt.x) * 0.5;
						const my = (prevPt.y + currPt.y) * 0.5;
						segs.push(`Q ${f(prevPt.x)},${f(prevPt.y)} ${f(mx)},${f(my)}`);
					}
					segs.push(`L ${f(pLast.x)},${f(pLast.y)}`);
					segs.push(`L ${f(c.xEnd)},${f(rightJoinY)}`);
					continue;
				}
			}
		}

		// Vector 2.5D & Pediatric fallback: project exact 100x218 CEJ neck bounds by zoom
		const vecCej = getVector25dCejSpec(c.toothNumber);
		const neckLeftX = c.xCenter - (50 - vecCej.neckLeftX) * effectiveZoom;
		const neckRightX = c.xCenter + (vecCej.neckRightX - 50) * effectiveZoom;
		appendNeckScallop(
			c.xStart,
			c.xEnd,
			neckLeftX,
			c.xCenter,
			neckRightX,
			leftExitY,
			rightJoinY,
			c.zenithY,
			c.isImplant,
		);
	}

	segs.push(`L ${f(endX)},${f(last.papillaY + dirApical * 2)}`);
	const marginPath = segs.join(" ");

	const avgPapillaY = cells.reduce((sum, cell) => sum + cell.papillaY, 0) / cells.length;
	const mistFarY = isUpper ? Math.max(24, avgPapillaY - 56) : Math.min(180, avgPapillaY + 56);
	const mistFillPath = `${marginPath} L ${f(endX)},${f(mistFarY)} L ${f(startX)},${f(mistFarY)} Z`;

	return { totalWidth, marginPath, mistFillPath, cells };
}

export const ArchGingivalMarginOverlay: React.FC<ArchGingivalMarginOverlayProps> = React.memo(({
	isUpper,
	leftTeeth,
	rightTeeth,
	teethDataMap,
	isDark,
	zoom,
	renderMode = "raster3d",
	isCompactViewport = false,
	rowRef,
}) => {
	const prefix = useOdontogramIdPrefix();
	const gradId = scopeOdontogramId(prefix, `gingival-mist-${isUpper ? "upper" : "lower"}`);
	const layoutSignature = `${leftTeeth.join(",")}|${rightTeeth.join(",")}|${zoom}|${renderMode}|${isCompactViewport ? 1 : 0}`;
	const measuredLayout = useMeasuredArchLayout(rowRef, layoutSignature);

	const { totalWidth, marginPath, mistFillPath, cells } = useMemo(
		() =>
			buildGingivalArchGeometry({
				isUpper,
				leftTeeth,
				rightTeeth,
				teethDataMap,
				renderMode,
				zoom,
				isCompactViewport,
				measuredLayout,
			}),
		[isUpper, leftTeeth, rightTeeth, teethDataMap, renderMode, zoom, isCompactViewport, measuredLayout],
	);

	if (!marginPath) return null;

	const recessionCount = cells.filter((c) => c.recessionMm > 0).length;
	const strokeColor = isDark ? "#F08C92" : "#D8686C";
	const strokeOpacity = isDark ? 0.86 : 0.78;
	const strokeWidth = isDark ? "1.55" : "1.35";
	const svgHeightPx = Math.round(218 * zoom * 100) / 100;

	return (
		<svg
			viewBox={`0 0 ${totalWidth.toFixed(1)} 218`}
			preserveAspectRatio="none"
			style={{ height: `${svgHeightPx}px` }}
			className="pointer-events-none absolute top-0.5 left-0 w-full z-10 overflow-visible"
			aria-hidden="true"
			data-testid={isUpper ? "arch-gingival-margin-upper" : "arch-gingival-margin-lower"}
			data-recession-teeth-count={recessionCount}
		>
			<defs>
				<linearGradient
					id={gradId}
					x1="0%"
					y1={isUpper ? "100%" : "0%"}
					x2="0%"
					y2={isUpper ? "0%" : "100%"}
				>
					<stop offset="0%" stopColor={strokeColor} stopOpacity={isDark ? "0.26" : "0.14"} />
					<stop offset="55%" stopColor={strokeColor} stopOpacity={isDark ? "0.14" : "0.07"} />
					<stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
				</linearGradient>
			</defs>

			{/* Soft translucent gingival mist toward root apices (roots & canals stay 100% visible) */}
			<path d={mistFillPath} fill={`url(#${gradId})`} />

			{/* Crisp continuous coral gingival margin curve (0px seams between teeth) */}
			<path
				d={marginPath}
				fill="none"
				stroke={strokeColor}
				strokeWidth={strokeWidth}
				strokeOpacity={strokeOpacity}
				strokeLinecap="round"
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
});

ArchGingivalMarginOverlay.displayName = "ArchGingivalMarginOverlay";
