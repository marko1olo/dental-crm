/**
 * DENTE Dental CRM — Seamless Dynamic Gingival Arch Margin Overlay (W57C / H-30)
 *
 * Renders a single continuous cubic Bezier gingival curve across an entire jaw row
 * (left quadrant + interdental midline papilla + right quadrant) with pointer-events: none
 * and 0px gaps between adjacent tooth cells.
 *
 * Clinical responsiveness:
 * - Follows natural parabolic CEJ scallop for each tooth class (incisors/canines/premolars/molars)
 * - Smoothly flattens across Missing/Extracted edentulous ridges
 * - Forms a tight transmucosal gingival cuff around Implants
 * - Apically shifts locally on periodontal gingival recession (recessionMm * 3.8 SVG units)
 * - Soft 9% translucent coral mist fading toward root apices so roots, canals, posts & cysts remain 100% visible.
 */

import React, { useMemo } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import type { ToothData } from "../ToothChart";
import { scopeOdontogramId, useOdontogramIdPrefix } from "../gate0/OdontogramSharedDefsContext";
import {
	getPxPerMm,
	getTooth3dAnchor,
	RASTER_3D_VIEWBOX_HEIGHT,
	RASTER_3D_VIEWBOX_TOP,
	type OdontogramRenderMode,
} from "../gate0/hybrid3d/tooth3dAnchorManifest";

export interface ArchGingivalMarginOverlayProps {
	readonly isUpper: boolean;
	readonly leftTeeth: readonly number[];
	readonly rightTeeth: readonly number[];
	readonly teethDataMap: Map<number, ToothData>;
	readonly isDark: boolean;
	readonly zoom: number;
	readonly renderMode?: OdontogramRenderMode | undefined;
}

/**
 * Desktop cell width (px) matching getWheelerToothWidthClass() in AnatomicalGate0Cell.tsx.
 * Because the SVG stretches to 100% of the arch row width via preserveAspectRatio="none",
 * proportional cell spans keep every scallop centered on its tooth across viewports with 0 gaps.
 */
function getToothSpanUnits(toothNumber: number): number {
	const pos = toothNumber % 10;
	const isUpper = toothNumber < 30 || (toothNumber >= 50 && toothNumber < 70);
	if (pos === 1 || pos === 2) {
		if (isUpper) return pos === 1 ? 42 : 38;
		return 32;
	}
	if (pos === 3) return 40;
	if (pos === 4 || pos === 5) return 46;
	return 60;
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
	readonly isEdentulous: boolean;
	readonly isImplant: boolean;
	readonly recessionMm: number;
}

function toArchSvgY(spriteY: number): number {
	return ((spriteY - RASTER_3D_VIEWBOX_TOP) / RASTER_3D_VIEWBOX_HEIGHT) * 218;
}

export function buildGingivalArchGeometry(params: {
	readonly isUpper: boolean;
	readonly leftTeeth: readonly number[];
	readonly rightTeeth: readonly number[];
	readonly teethDataMap: Map<number, ToothData>;
	readonly renderMode: OdontogramRenderMode;
}): {
	readonly totalWidth: number;
	readonly marginPath: string;
	readonly mistFillPath: string;
	readonly cells: readonly GingivalCellGeometry[];
} {
	const { isUpper, leftTeeth, rightTeeth, teethDataMap, renderMode } = params;
	const midlineGap = 16; // Matches mx-1.5 + 2px divider + gap-0.5
	const dirApical = isUpper ? -1 : 1;
	const cells: GingivalCellGeometry[] = [];
	let cursorX = 0;

	const appendTeeth = (teeth: readonly number[]) => {
		for (const num of teeth) {
			const span = getToothSpanUnits(num);
			const td = teethDataMap.get(num);
			const stateStr = String(td?.state ?? "Healthy");
			const stateLower = stateStr.toLowerCase();
			const bridgeRaw = typeof td?.bridgeRole === "string" ? td.bridgeRole.toLowerCase() : "";
			const isMissing = stateLower === "missing" || stateLower === "extracted" || stateLower === "о";
			const isPontic = bridgeRaw.includes("pontic") || bridgeRaw.includes("промеж") || (stateLower === "bridge" && !bridgeRaw);
			const isEdentulous = isMissing || isPontic;
			const isImplant = !isEdentulous && (stateLower === "implant" || stateLower === "и" || stateLower === "ик" || stateLower === "ив");
			const recessionMm = isEdentulous ? 0 : readRecessionMm(td);

			const anchor = getTooth3dAnchor(num);
			let basePapillaY = isUpper ? 132 : 74;
			let baseArchDepth = 9.5;
			let pxPerMmArch = 3.8;

			if (renderMode === "raster3d" && anchor) {
				const defaultPapillaSpriteY = isUpper ? 389.5 : 185.5;
				const edgeSpriteY = anchor.cej[0]?.[1] ?? defaultPapillaSpriteY;
				const zenithSpriteY = isUpper
					? Math.min(...anchor.cej.map(([, y]) => y))
					: Math.max(...anchor.cej.map(([, y]) => y));
				basePapillaY = toArchSvgY(edgeSpriteY);
				baseArchDepth = Math.abs(toArchSvgY(zenithSpriteY) - basePapillaY);
				pxPerMmArch = getPxPerMm(num, anchor) * (218 / RASTER_3D_VIEWBOX_HEIGHT);
			}

			const recessionShift = Math.min(8.5, recessionMm * pxPerMmArch * 0.56);
			let zenithY: number;
			let papillaY = basePapillaY;

			if (isPontic) {
				// Natural scalloped alveolar collar arching smoothly over the ovate pontic crown in both 3D & Vector
				if (renderMode === "raster3d") {
					papillaY = basePapillaY;
					zenithY = basePapillaY + dirApical * (baseArchDepth * 0.78);
				} else {
					papillaY = basePapillaY;
					zenithY = basePapillaY + dirApical * (baseArchDepth * 0.8);
				}
			} else if (isMissing) {
				// Smooth flattened edentulous alveolar ridge for extracted teeth
				papillaY = basePapillaY + dirApical * 2.5;
				zenithY = basePapillaY + dirApical * 3.2;
			} else if (isImplant) {
				// Peri-implant gingival cuff (slightly shallower scalloped collar)
				zenithY = basePapillaY + dirApical * (baseArchDepth * 0.68 + 1.5 + recessionShift);
			} else {
				zenithY = basePapillaY + dirApical * (baseArchDepth + recessionShift);
			}

			cells.push({
				toothNumber: num,
				xStart: cursorX,
				xCenter: cursorX + span * 0.5,
				xEnd: cursorX + span,
				papillaY,
				zenithY,
				isEdentulous,
				isImplant,
				recessionMm,
			});
			cursorX += span;
		}
	};

	appendTeeth(leftTeeth);
	if (leftTeeth.length > 0 && rightTeeth.length > 0) {
		cursorX += midlineGap;
	}
	appendTeeth(rightTeeth);

	const totalWidth = Math.max(100, cursorX);
	const first = cells[0];
	const last = cells[cells.length - 1];
	if (!first || !last) {
		return { totalWidth, marginPath: "", mistFillPath: "", cells };
	}

	const f = (n: number) => n.toFixed(1);
	// Continuous cubic Bezier curve running across every tooth & midline papilla (0px breaks)
	const segs: string[] = [];
	const startX = -4;
	const endX = totalWidth + 4;
	const edgeY = first.papillaY + dirApical * 2;
	segs.push(`M ${f(startX)},${f(edgeY)}`);
	segs.push(`L ${f(first.xStart)},${f(first.papillaY)}`);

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

		if (c.isEdentulous) {
			segs.push(
				`C ${f(c.xStart + w * 0.34)},${f(c.zenithY)} ${f(c.xEnd - w * 0.34)},${f(c.zenithY)} ${f(c.xEnd)},${f(rightJoinY)}`,
			);
		} else {
			// Two symmetric smooth parabolic cubic curves peaking gently at tooth zenith
			const cpInset = c.isImplant ? w * 0.24 : w * 0.34;
			segs.push(
				`C ${f(c.xStart + cpInset * 0.65)},${f(leftExitY)} ${f(c.xCenter - cpInset)},${f(c.zenithY)} ${f(c.xCenter)},${f(c.zenithY)}`,
			);
			segs.push(
				`C ${f(c.xCenter + cpInset)},${f(c.zenithY)} ${f(c.xEnd - cpInset * 0.65)},${f(rightJoinY)} ${f(c.xEnd)},${f(rightJoinY)}`,
			);
		}
	}

	segs.push(`L ${f(endX)},${f(last.papillaY + dirApical * 2)}`);
	const marginPath = segs.join(" ");

	// Mist fill extends softly toward the root side (apical band of ~54 SVG units, 9% coral gradient)
	const mistFarY = isUpper ? Math.max(30, first.papillaY - 56) : Math.min(164, first.papillaY + 56);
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
}) => {
	const prefix = useOdontogramIdPrefix();
	const gradId = scopeOdontogramId(prefix, `gingival-mist-${isUpper ? "upper" : "lower"}`);

	const { totalWidth, marginPath, mistFillPath, cells } = useMemo(
		() => buildGingivalArchGeometry({ isUpper, leftTeeth, rightTeeth, teethDataMap, renderMode }),
		[isUpper, leftTeeth, rightTeeth, teethDataMap, renderMode],
	);

	if (!marginPath) return null;

	const recessionCount = cells.filter((c) => c.recessionMm > 0).length;
	const strokeColor = isDark ? "#E87C82" : "#D8686C";
	const strokeOpacity = isDark ? 0.72 : 0.78;
	const svgHeightPx = Math.round(218 * zoom * 100) / 100;

	return (
		<svg
			viewBox={`0 0 ${totalWidth} 218`}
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
					<stop offset="0%" stopColor={strokeColor} stopOpacity="0.11" />
					<stop offset="55%" stopColor={strokeColor} stopOpacity="0.06" />
					<stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
				</linearGradient>
			</defs>

			{/* Soft 9% translucent gingival mist toward root apices (roots & canals stay 100% visible) */}
			<path d={mistFillPath} fill={`url(#${gradId})`} />

			{/* Crisp continuous 1.35px coral gingival margin curve (0px seams between teeth) */}
			<path
				d={marginPath}
				fill="none"
				stroke={strokeColor}
				strokeWidth="1.35"
				strokeOpacity={strokeOpacity}
				strokeLinecap="round"
				strokeLinejoin="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
});

ArchGingivalMarginOverlay.displayName = "ArchGingivalMarginOverlay";
