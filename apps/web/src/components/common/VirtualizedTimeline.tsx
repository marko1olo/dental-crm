/**
 * apps/web/src/components/common/VirtualizedTimeline.tsx
 *
 * Reusable dynamic-window virtualization wrapper for clinical timelines,
 * patient documents, and payment history lists.
 * Uses SSOT computeVirtualWindow (<= 28 rendered DOM nodes even at 10,000+ items)
 * with zero ResizeObserver thrashing on scroll.
 */

import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { computeVirtualWindow } from "../ui/virtualWindowMath";

export interface VirtualizedTimelineProps<T> {
	/** List of items to render */
	readonly items: readonly T[];
	/** Render function for each item */
	readonly renderItem: (
		item: T,
		index: number,
		meta: { isVirtualizing: boolean; index: number },
	) => React.ReactNode;
	/** Estimated height of one card in pixels (default: 80) */
	readonly estimateHeight?: number;
	/** Buffer of items above/below viewport (default: 2) */
	readonly overscan?: number;
	/** Unique key extractor */
	readonly getItemKey?: (item: T, index: number) => string | number;
	/** Threshold to activate windowing (default: 8 items) */
	readonly threshold?: number;
	/** Custom CSS class on outer container */
	readonly className?: string;
	/** Inline styles on outer container */
	readonly style?: React.CSSProperties;
	/** Optional custom fallback when items is empty */
	readonly emptyState?: React.ReactNode;
	/** Optional header rendered above items */
	readonly header?: React.ReactNode;
	/** Optional footer rendered below items */
	readonly footer?: React.ReactNode;
	/** Optional scroll container override (useful for nested scroll wrappers) */
	readonly getScrollElement?: (() => HTMLElement | null) | undefined;
	/** Fixed viewport height override (deterministic SSR/testing) */
	readonly viewportHeightOverride?: number;
	/** Initial scrollTop (deterministic SSR/testing) */
	readonly initialScrollTop?: number;
	/** Optional data-testid attribute */
	readonly dataTestId?: string;
}

function VirtualizedTimelineInner<T>({
	items,
	renderItem,
	estimateHeight = 80,
	overscan = 2,
	getItemKey,
	threshold = 8,
	className = "",
	style,
	emptyState,
	header,
	footer,
	getScrollElement,
	viewportHeightOverride,
	initialScrollTop = 0,
	dataTestId,
}: VirtualizedTimelineProps<T>): React.ReactElement {
	const count = items.length;
	const containerRef = useRef<HTMLDivElement | null>(null);
	const rafPendingRef = useRef<number | null>(null);
	const latestScrollTopRef = useRef<number>(initialScrollTop);
	const [scrollTop, setScrollTop] = useState<number>(initialScrollTop);
	const [measuredHeight, setMeasuredHeight] = useState<number>(
		viewportHeightOverride ?? 600,
	);

	useEffect(() => {
		if (viewportHeightOverride !== undefined) return;
		if (typeof window === "undefined") return;
		const scrollEl = getScrollElement ? getScrollElement() : containerRef.current;
		if (!scrollEl) return;

		const updateMetrics = () => {
			if (scrollEl === document.documentElement || scrollEl === document.body) {
				setScrollTop(window.scrollY || document.documentElement.scrollTop || 0);
				setMeasuredHeight(window.innerHeight || 600);
			} else {
				setScrollTop(scrollEl.scrollTop);
				if (scrollEl.clientHeight >= 160) {
					setMeasuredHeight(scrollEl.clientHeight);
				}
			}
		};

		updateMetrics();

		const onScroll = () => {
			const nextTop =
				scrollEl === document.documentElement || scrollEl === document.body
					? window.scrollY || document.documentElement.scrollTop || 0
					: scrollEl.scrollTop;
			latestScrollTopRef.current = nextTop;
			if (rafPendingRef.current !== null) return;
			rafPendingRef.current = window.requestAnimationFrame(() => {
				rafPendingRef.current = null;
				setScrollTop(latestScrollTopRef.current);
			});
		};

		const eventTarget: EventTarget =
			scrollEl === document.documentElement || scrollEl === document.body
				? window
				: scrollEl;
		eventTarget.addEventListener("scroll", onScroll, { passive: true });

		let resizeObserver: ResizeObserver | null = null;
		if (typeof ResizeObserver !== "undefined" && scrollEl instanceof HTMLElement) {
			resizeObserver = new ResizeObserver((entries) => {
				const nextHeight = entries[0]?.contentRect.height;
				if (typeof nextHeight === "number" && nextHeight >= 160) {
					setMeasuredHeight(Math.round(nextHeight));
				}
			});
			resizeObserver.observe(scrollEl);
		}

		return () => {
			eventTarget.removeEventListener("scroll", onScroll);
			resizeObserver?.disconnect();
			if (rafPendingRef.current !== null) {
				window.cancelAnimationFrame(rafPendingRef.current);
				rafPendingRef.current = null;
			}
		};
	}, [getScrollElement, viewportHeightOverride]);

	const effectiveViewportHeight = viewportHeightOverride ?? measuredHeight;

	const {
		startIndex,
		endIndex,
		topSpacerPx,
		bottomSpacerPx,
		totalHeightPx,
		isVirtualizing,
	} = useMemo(
		() =>
			computeVirtualWindow({
				total: count,
				scrollTop,
				itemHeightPx: estimateHeight,
				viewportHeightPx: effectiveViewportHeight,
				overscan,
				threshold,
			}),
		[count, scrollTop, estimateHeight, effectiveViewportHeight, overscan, threshold],
	);

	const visibleSlice = useMemo(
		() => items.slice(startIndex, endIndex),
		[items, startIndex, endIndex],
	);

	if (count === 0) {
		return (
			<div className={`virtualized-timeline-empty ${className}`} style={style} data-testid={dataTestId}>
				{header}
				{emptyState || (
					<div className="p-4 text-center text-xs text-[var(--muted)]">
						Список пуст
					</div>
				)}
				{footer}
			</div>
		);
	}

	return (
		<div
			ref={containerRef}
			className={`virtualized-timeline-container flex flex-col w-full ${className}`}
			style={{
				minHeight: isVirtualizing ? totalHeightPx : undefined,
				...style,
			}}
			data-testid={dataTestId}
			data-virtualizing={isVirtualizing ? "true" : "false"}
			data-virtual-count={count}
			data-rendered-count={visibleSlice.length}
		>
			{header}

			{isVirtualizing && topSpacerPx > 0 && (
				<div
					className="virtualized-timeline-spacer-top"
					style={{
						height: topSpacerPx,
						width: "100%",
						flexShrink: 0,
						pointerEvents: "none",
					}}
					aria-hidden="true"
					data-testid="virtualized-spacer-top"
				/>
			)}

			{visibleSlice.map((item, offset) => {
				const realIndex = startIndex + offset;
				const key = getItemKey ? getItemKey(item, realIndex) : realIndex;
				return (
					<div
						key={key}
						className="virtualized-timeline-item-wrapper w-full"
						data-virtual-index={realIndex}
						data-virtual-key={String(key)}
					>
						{renderItem(item, realIndex, {
							isVirtualizing,
							index: realIndex,
						})}
					</div>
				);
			})}

			{isVirtualizing && bottomSpacerPx > 0 && (
				<div
					className="virtualized-timeline-spacer-bottom"
					style={{
						height: bottomSpacerPx,
						width: "100%",
						flexShrink: 0,
						pointerEvents: "none",
					}}
					aria-hidden="true"
					data-testid="virtualized-spacer-bottom"
				/>
			)}

			{footer}
		</div>
	);
}

export const VirtualizedTimeline = memo(
	VirtualizedTimelineInner,
) as typeof VirtualizedTimelineInner;
