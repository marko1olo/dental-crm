/**
 * virtualWindowMath.ts — SSOT windowing math for <DenteVirtualTable>, <DenteVirtualList>,
 * and <VirtualizedTimeline>. Guarantees <= 28 rendered DOM items even for 10,000+ rows
 * with zero ResizeObserver thrashing on scroll.
 */

export const MAX_RENDERED_WINDOW_ROWS = 28;

export interface VirtualWindowInput {
	readonly total: number;
	readonly scrollTop: number;
	readonly itemHeightPx: number;
	readonly viewportHeightPx: number;
	readonly overscan?: number | undefined;
	readonly threshold?: number | undefined;
}

export interface VirtualWindowResult {
	readonly startIndex: number;
	readonly endIndex: number;
	readonly topSpacerPx: number;
	readonly bottomSpacerPx: number;
	readonly totalHeightPx: number;
	readonly isVirtualizing: boolean;
}

export function computeVirtualWindow({
	total,
	scrollTop,
	itemHeightPx,
	viewportHeightPx,
	overscan = 3,
	threshold,
}: VirtualWindowInput): VirtualWindowResult {
	const safeItemHeight = Math.max(24, Math.trunc(itemHeightPx));
	const safeViewportHeight = Math.max(160, Math.trunc(viewportHeightPx));
	const safeOverscan = Math.min(6, Math.max(1, Math.trunc(overscan)));
	const safeScrollTop = Math.max(0, scrollTop);

	if (total <= 0) {
		return {
			startIndex: 0,
			endIndex: 0,
			topSpacerPx: 0,
			bottomSpacerPx: 0,
			totalHeightPx: 0,
			isVirtualizing: false,
		};
	}

	const totalHeightPx = total * safeItemHeight;
	if (
		threshold !== undefined &&
		total <= Math.max(0, Math.trunc(threshold)) &&
		total <= MAX_RENDERED_WINDOW_ROWS
	) {
		return {
			startIndex: 0,
			endIndex: total,
			topSpacerPx: 0,
			bottomSpacerPx: 0,
			totalHeightPx,
			isVirtualizing: false,
		};
	}

	const visibleCount = Math.min(
		MAX_RENDERED_WINDOW_ROWS - safeOverscan * 2,
		Math.max(1, Math.ceil(safeViewportHeight / safeItemHeight)),
	);
	const firstVisible = Math.floor(safeScrollTop / safeItemHeight);
	const startIndex = Math.max(0, firstVisible - safeOverscan);
	const endIndex = Math.min(
		total,
		Math.min(
			startIndex + MAX_RENDERED_WINDOW_ROWS,
			firstVisible + visibleCount + safeOverscan,
		),
	);

	return {
		startIndex,
		endIndex,
		topSpacerPx: startIndex * safeItemHeight,
		bottomSpacerPx: Math.max(0, (total - endIndex) * safeItemHeight),
		totalHeightPx,
		isVirtualizing: true,
	};
}
