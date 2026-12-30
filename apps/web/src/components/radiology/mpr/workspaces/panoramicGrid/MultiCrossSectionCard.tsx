import React, { useRef, useEffect } from "react";
import type { CrossSectionSliceData, DentalArchCurve } from "../../../dentalCurveEngine";
import type { MultiCrossSectionItem } from "./multiCrossSectionExtractor";

export interface CrossSectionScaleBar {
	readonly widthPx: number;
	readonly labelMm: number;
}

export interface CrossSectionOrientationLabels {
	readonly left: "Щ" | "Я";
	readonly right: "Щ" | "Я";
	readonly leftIsBuccal: boolean;
}

/**
 * Resolves buccal (Щ) vs lingual/palatal (Я) edge labels from the actual slice normal
 * relative to the arch interior centroid, preventing mirrored labels on reversed curves.
 */
export function resolveCrossSectionOrientationLabels(
	slice: Pick<CrossSectionSliceData, "centerPointMm" | "normalVector2D">,
	archCurve?: Pick<DentalArchCurve, "splinePointsMm"> | null | undefined,
): CrossSectionOrientationLabels {
	const pts = archCurve?.splinePointsMm;
	if (!pts || pts.length < 2) {
		return { left: "Щ", right: "Я", leftIsBuccal: true };
	}
	let sumX = 0;
	let sumY = 0;
	let count = 0;
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i];
		if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
		sumX += p.x;
		sumY += p.y;
		count++;
	}
	if (count < 2) {
		return { left: "Щ", right: "Я", leftIsBuccal: true };
	}
	const cx = sumX / count;
	const cy = sumY / count;
	const toInteriorX = cx - slice.centerPointMm.x;
	const toInteriorY = cy - slice.centerPointMm.y;
	const dot = toInteriorX * slice.normalVector2D.x + toInteriorY * slice.normalVector2D.y;
	if (Number.isFinite(dot) && dot < -1e-4) {
		return { left: "Я", right: "Щ", leftIsBuccal: false };
	}
	return { left: "Щ", right: "Я", leftIsBuccal: true };
}

/**
 * Computes the physical length in native slice pixels of the horizontal scale bar.
 * Returns null if spacing is missing or non-positive (never draws a fabricated bar).
 */
export function computeCrossSectionScaleBarPx(
	pixelSpacingMm: number | null | undefined,
	sliceWidthPx?: number | null | undefined,
	preferredMm = 20,
): CrossSectionScaleBar | null {
	if (
		pixelSpacingMm === undefined ||
		pixelSpacingMm === null ||
		!Number.isFinite(pixelSpacingMm) ||
		pixelSpacingMm <= 0 ||
		!Number.isFinite(preferredMm) ||
		preferredMm <= 0
	) {
		return null;
	}
	const maxDrawablePx =
		sliceWidthPx !== undefined &&
		sliceWidthPx !== null &&
		Number.isFinite(sliceWidthPx) &&
		sliceWidthPx > 8
			? sliceWidthPx - 8
			: Number.POSITIVE_INFINITY;
	const exactPreferredPx = Number((preferredMm / pixelSpacingMm).toFixed(2));
	if (exactPreferredPx >= 4 && exactPreferredPx <= maxDrawablePx) {
		return { widthPx: exactPreferredPx, labelMm: preferredMm };
	}
	if (maxDrawablePx === Number.POSITIVE_INFINITY) {
		return exactPreferredPx > 0 ? { widthPx: exactPreferredPx, labelMm: preferredMm } : null;
	}
	for (const mm of [10, 5]) {
		if (mm >= preferredMm) continue;
		const widthPx = Number((mm / pixelSpacingMm).toFixed(2));
		if (widthPx >= 4 && widthPx <= maxDrawablePx) {
			return { widthPx, labelMm: mm };
		}
	}
	return null;
}

export interface MultiCrossSectionCardProps {
	readonly item: MultiCrossSectionItem;
	readonly indexInGrid: number;
	readonly onClick: () => void;
	readonly archCurve?: Pick<DentalArchCurve, "splinePointsMm"> | null | undefined;
	readonly jawType?: "mandible" | "maxilla" | undefined;
}

export const MultiCrossSectionCard: React.FC<MultiCrossSectionCardProps> = ({
	item,
	indexInGrid,
	onClick,
	archCurve,
	jawType = "mandible",
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const imageDataRef = useRef<ImageData | null>(null);
	const { slice, isCenter, labelMm } = item;
	const scaleBar = computeCrossSectionScaleBarPx(slice.pixelSpacingMm, slice.widthPx, 20);
	const orientation = resolveCrossSectionOrientationLabels(slice, archCurve);
	const lingualTitle = jawType === "maxilla" ? "Нёбная сторона (внутренняя)" : "Язычная сторона (внутренняя)";
	const leftTitle = orientation.leftIsBuccal ? "Щёчная сторона (вестибулярно)" : lingualTitle;
	const rightTitle = orientation.leftIsBuccal ? lingualTitle : "Щёчная сторона (вестибулярно)";
	const leftTestId = orientation.leftIsBuccal ? `cbct-multi-cross-buccal-${indexInGrid}` : `cbct-multi-cross-lingual-${indexInGrid}`;
	const rightTestId = orientation.leftIsBuccal ? `cbct-multi-cross-lingual-${indexInGrid}` : `cbct-multi-cross-buccal-${indexInGrid}`;
	const viewW = Math.max(1, slice.widthPx || 1);
	const viewH = Math.max(1, slice.heightPx || 1);
	const barY = Math.max(4, viewH - 5);
	const barX2 = Math.max(4, viewW - 4);
	const barX1 = scaleBar ? Math.max(2, Number((barX2 - scaleBar.widthPx).toFixed(2))) : barX2;

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !slice.pixelData || slice.pixelData.length === 0) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		const width = slice.widthPx;
		const height = slice.heightPx;
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}

		let imgData = imageDataRef.current;
		if (!imgData || imgData.width !== width || imgData.height !== height) {
			imgData = ctx.createImageData(width, height);
			imageDataRef.current = imgData;
		}
		if (slice.pixelData.length !== imgData.data.length) return;
		imgData.data.set(slice.pixelData);
		ctx.putImageData(imgData, 0, 0);
	}, [slice]);

	return (
		<div
			onClick={onClick}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onClick();
				}
			}}
			className={`flex flex-col min-h-0 min-w-0 rounded overflow-hidden border transition-all cursor-pointer relative bg-[var(--paper)] select-none ${
				isCenter
					? "border-[var(--palette-teal-300)] shadow-xs ring-1 ring-[rgba(94,234,212,0.5)]"
					: "border-[var(--line)] hover:border-[rgba(94,234,212,0.55)]"
			}`}
			data-testid={`cbct-multi-cross-card-${indexInGrid}`}
			role="button"
			tabIndex={0}
			aria-pressed={isCenter}
			title={`Срез ${labelMm}. Нажмите, чтобы сделать активным`}
		>
			<div className="max-lg:h-[82px] max-lg:shrink-0 lg:flex-1 relative lg:min-h-0 w-full h-full flex items-center justify-center bg-black overflow-hidden">
				<canvas
					ref={canvasRef}
					className="w-full h-full max-w-full max-h-full object-contain pointer-events-none"
					data-testid={`cbct-multi-cross-canvas-${indexInGrid}`}
				/>
				{scaleBar && (
					<svg
						viewBox={`0 0 ${viewW} ${viewH}`}
						preserveAspectRatio="xMidYMid meet"
						aria-hidden="true"
						className="absolute inset-0 w-full h-full pointer-events-none"
						data-testid={`cbct-multi-cross-scale-bar-${indexInGrid}`}
						data-scale-mm={scaleBar.labelMm}
						data-scale-px={scaleBar.widthPx}
					>
						<line
							x1={barX1}
							y1={barY}
							x2={barX2}
							y2={barY}
							stroke="#e2e8f0"
							strokeWidth={1.5}
							strokeLinecap="square"
						/>
						<line x1={barX1} y1={barY - 2.5} x2={barX1} y2={barY + 1} stroke="#e2e8f0" strokeWidth={1.2} />
						<line x1={barX2} y1={barY - 2.5} x2={barX2} y2={barY + 1} stroke="#e2e8f0" strokeWidth={1.2} />
					</svg>
				)}
				<span
					className="absolute top-1 left-1 text-[11px] font-sans font-semibold text-white bg-black/65 px-1 py-0.5 rounded leading-none pointer-events-none select-none"
					title={leftTitle}
					aria-label={leftTitle}
					data-testid={leftTestId}
				>
					{orientation.left}
				</span>
				<span
					className="absolute top-1 right-1 text-[11px] font-sans font-semibold text-white bg-black/65 px-1 py-0.5 rounded leading-none pointer-events-none select-none"
					title={rightTitle}
					aria-label={rightTitle}
					data-testid={rightTestId}
				>
					{orientation.right}
				</span>
				{scaleBar && (
					<span
						className="absolute bottom-2 right-1.5 text-[11px] font-mono tabular-nums font-medium text-white bg-black/60 px-1 rounded leading-tight pointer-events-none select-none"
						data-testid={`cbct-multi-cross-scale-label-${indexInGrid}`}
					>
						{scaleBar.labelMm} мм
					</span>
				)}
			</div>

			<div
				className={`h-5 px-1.5 flex items-center justify-center text-[11px] font-mono tabular-nums shrink-0 border-t ${
					isCenter
						? "bg-[var(--paper)] border-[var(--palette-teal-300)] text-[var(--palette-teal-200)] font-bold"
						: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"
				}`}
			>
				<span className="truncate">{labelMm}</span>
			</div>
		</div>
	);
};
