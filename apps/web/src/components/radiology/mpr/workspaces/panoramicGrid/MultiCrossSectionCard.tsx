import React, { useRef, useEffect } from "react";
import type { MultiCrossSectionItem } from "./multiCrossSectionExtractor";

export interface MultiCrossSectionCardProps {
	readonly item: MultiCrossSectionItem;
	readonly indexInGrid: number;
	readonly onClick: () => void;
}

export const MultiCrossSectionCard: React.FC<MultiCrossSectionCardProps> = ({
	item,
	indexInGrid,
	onClick,
}) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const imageDataRef = useRef<ImageData | null>(null);
	const { slice, isCenter, labelMm } = item;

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

		// Millimeter scale ruler on right edge (1 mm / 5 mm ticks)
		const pxPerMm = 1.0 / (slice.pixelSpacingMm || 0.25);
		const totalMm = Math.floor(height / pxPerMm);
		ctx.save();
		ctx.strokeStyle = "rgba(226, 232, 240, 0.7)";
		ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
		ctx.lineWidth = 1.0;
		ctx.font = "8px monospace";
		ctx.textAlign = "right";
		ctx.textBaseline = "middle";
		for (let mm = 0; mm <= totalMm; mm += 1) {
			const y = Math.round(mm * pxPerMm) + 0.5;
			const isMajor = mm % 5 === 0;
			ctx.beginPath();
			ctx.moveTo(width - (isMajor ? 6 : 3), y);
			ctx.lineTo(width - 1, y);
			ctx.stroke();
			if (isMajor && mm > 0 && mm < totalMm - 1) {
				ctx.fillText(`${mm}`, width - 8, y);
			}
		}
		ctx.restore();
	}, [slice]);

	return (
		<div
			onClick={onClick}
			className={`flex flex-col min-h-0 min-w-0 rounded overflow-hidden border transition-all cursor-pointer relative bg-[var(--paper)] select-none ${
				isCenter
					? "border-[var(--primary)] shadow-xs ring-1 ring-[var(--primary)]/50"
					: "border-[var(--line)] hover:border-[var(--primary)]/50"
			}`}
			data-testid={`cbct-multi-cross-card-${indexInGrid}`}
			role="button"
			tabIndex={0}
			aria-pressed={isCenter}
			title={`Срез со смещением ${labelMm}. Клик для центрирования.`}
		>
			<div className="max-lg:h-[82px] max-lg:shrink-0 lg:flex-1 relative lg:min-h-0 w-full h-full flex items-center justify-center bg-black overflow-hidden">
				<canvas
					ref={canvasRef}
					className="w-full h-full max-w-full max-h-full object-contain pointer-events-none"
					data-testid={`cbct-multi-cross-canvas-${indexInGrid}`}
				/>
				<span className="absolute bottom-1 left-1 text-[11px] font-mono font-bold text-white bg-black/65 px-1 py-0.5 rounded leading-none pointer-events-none select-none">
					B
				</span>
				<span className="absolute bottom-1 right-1 text-[11px] font-mono font-bold text-white bg-black/65 px-1 py-0.5 rounded leading-none pointer-events-none select-none">
					L
				</span>
			</div>

			<div
				className={`h-5 px-1.5 flex items-center justify-between text-[11px] font-mono shrink-0 border-t ${
					isCenter
						? "bg-[var(--paper)] border-[var(--primary)] text-[var(--primary)] font-bold"
						: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"
				}`}
			>
				<span className="truncate">{labelMm}</span>
			</div>
		</div>
	);
};
