import React, { useId, useMemo } from "react";
import "./chartsTokens.css";

export interface DenteSparklinePoint {
	readonly label?: string | undefined;
	readonly value: number;
}

export interface DenteSparklineProps {
	readonly values: readonly (number | DenteSparklinePoint)[];
	readonly width?: number | undefined;
	readonly height?: number | undefined;
	readonly color?: string | undefined;
	readonly strokeWidth?: number | undefined;
	readonly showArea?: boolean | undefined;
	readonly showEndDot?: boolean | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
}

interface Point2D {
	readonly x: number;
	readonly y: number;
}

function buildSmoothSvgPath(points: readonly Point2D[]): string {
	if (points.length === 0) return "";
	const first = points[0];
	if (!first) return "";
	if (points.length === 1) return `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;

	let d = `M ${first.x.toFixed(2)} ${first.y.toFixed(2)}`;
	for (let i = 0; i < points.length - 1; i++) {
		const p0 = points[Math.max(0, i - 1)] ?? first;
		const p1 = points[i] ?? first;
		const p2 = points[i + 1] ?? p1;
		const p3 = points[Math.min(points.length - 1, i + 2)] ?? p2;

		const minSegY = Math.min(p1.y, p2.y);
		const maxSegY = Math.max(p1.y, p2.y);
		const cp1x = p1.x + (p2.x - p0.x) / 6;
		const cp1y = Math.min(maxSegY, Math.max(minSegY, p1.y + (p2.y - p0.y) / 6));
		const cp2x = p2.x - (p3.x - p1.x) / 6;
		const cp2y = Math.min(maxSegY, Math.max(minSegY, p2.y - (p3.y - p1.y) / 6));

		d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
	}
	return d;
}

/**
 * Zero-dependency inline SVG sparkline (< 4KB, 60 FPS on 4GB RAM / Celeron).
 * Isolates `<linearGradient>` via `useId()` (Mandate 8ar) and degrades gracefully on 0–1 point.
 */
export const DenteSparkline: React.FC<DenteSparklineProps> = ({
	values,
	width = 84,
	height = 28,
	color = "var(--chart-series-1)",
	strokeWidth = 1.75,
	showArea = true,
	showEndDot = true,
	ariaLabel = "Тренд показателя",
	className = "",
}) => {
	const uid = useId().replace(/:/g, "");
	const gradientId = `${uid}-spark-fill`;

	const numericValues = useMemo(
		() =>
			values
				.map((item) => (typeof item === "number" ? item : item.value))
				.filter((val) => Number.isFinite(val)),
		[values],
	);

	const safeW = Math.max(24, Math.round(width));
	const safeH = Math.max(16, Math.round(height));
	const padX = 3;
	const padY = 4;
	const innerW = safeW - padX * 2;
	const innerH = safeH - padY * 2;

	const coords = useMemo<readonly Point2D[]>(() => {
		if (numericValues.length === 0) return [];
		if (numericValues.length === 1) {
			return [{ x: safeW / 2, y: safeH / 2 }];
		}
		const minVal = Math.min(...numericValues);
		const maxVal = Math.max(...numericValues);
		const range = maxVal - minVal;

		return numericValues.map((val, idx) => {
			const x = padX + (idx / (numericValues.length - 1)) * innerW;
			const normalizedY = range === 0 ? 0.5 : (val - minVal) / range;
			const y = padY + (1 - normalizedY) * innerH;
			return { x, y };
		});
	}, [innerH, innerW, numericValues, safeH, safeW]);

	if (numericValues.length === 0) {
		return (
			<svg
				width={safeW}
				height={safeH}
				viewBox={`0 0 ${safeW} ${safeH}`}
				role="img"
				aria-label={`${ariaLabel}: нет данных`}
				className={`dente-chart-svg shrink-0 overflow-visible ${className}`}
			>
				<line
					x1={padX}
					y1={safeH / 2}
					x2={safeW - padX}
					y2={safeH / 2}
					stroke="var(--chart-axis)"
					strokeWidth={1}
					strokeDasharray="3 3"
					opacity={0.45}
				/>
			</svg>
		);
	}

	if (numericValues.length === 1) {
		const pt = coords[0] ?? { x: safeW / 2, y: safeH / 2 };
		return (
			<svg
				width={safeW}
				height={safeH}
				viewBox={`0 0 ${safeW} ${safeH}`}
				role="img"
				aria-label={ariaLabel}
				className={`dente-chart-svg shrink-0 overflow-visible ${className}`}
			>
				<line
					x1={padX}
					y1={pt.y}
					x2={safeW - padX}
					y2={pt.y}
					stroke="var(--chart-grid)"
					strokeWidth={1}
					strokeDasharray="3 3"
				/>
				<circle cx={pt.x} cy={pt.y} r={3} fill={color} />
			</svg>
		);
	}

	const linePath = buildSmoothSvgPath(coords);
	const firstPt = coords[0];
	const lastPt = coords[coords.length - 1];
	const areaPath =
		firstPt && lastPt
			? `${linePath} L ${lastPt.x.toFixed(2)} ${(safeH - padY).toFixed(2)} L ${firstPt.x.toFixed(2)} ${(safeH - padY).toFixed(2)} Z`
			: "";

	return (
		<svg
			width={safeW}
			height={safeH}
			viewBox={`0 0 ${safeW} ${safeH}`}
			role="img"
			aria-label={ariaLabel}
			className={`dente-chart-svg shrink-0 overflow-visible ${className}`}
		>
			{showArea ? (
				<defs>
					<linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
						<stop offset="0%" stopColor={color} stopOpacity={0.22} />
						<stop offset="100%" stopColor={color} stopOpacity={0} />
					</linearGradient>
				</defs>
			) : null}
			{showArea && areaPath ? (
				<path d={areaPath} fill={`url(#${gradientId})`} />
			) : null}
			<path
				d={linePath}
				fill="none"
				stroke={color}
				strokeWidth={strokeWidth}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
			{showEndDot && lastPt ? (
				<circle
					cx={lastPt.x}
					cy={lastPt.y}
					r={2.5}
					fill={color}
					stroke="var(--paper)"
					strokeWidth={1.25}
				/>
			) : null}
		</svg>
	);
};
