import React, { useEffect, useMemo, useRef, useState } from "react";
import { computeVirtualWindow } from "./virtualWindowMath";

export interface DenteVirtualListProps<T> {
	readonly items: readonly T[];
	readonly renderItem: (item: T, index: number, meta: { isVirtualizing: boolean }) => React.ReactNode;
	readonly getItemKey?: ((item: T, index: number) => string | number) | undefined;
	readonly itemHeightPx?: number | undefined;
	readonly containerHeightPx?: number | undefined;
	readonly overscan?: number | undefined;
	readonly threshold?: number | undefined;
	readonly initialScrollTop?: number | undefined;
	readonly as?: "div" | "ul" | undefined;
	readonly role?: string | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
	readonly listClassName?: string | undefined;
	readonly itemClassName?: string | undefined;
	readonly style?: React.CSSProperties | undefined;
	readonly emptyState?: React.ReactNode | undefined;
	readonly header?: React.ReactNode | undefined;
	readonly footer?: React.ReactNode | undefined;
	readonly dataTestId?: string | undefined;
}

/**
 * Window-virtualized generic list container (renders <= 28 DOM items even at 10,000+ rows).
 * Uses O(1) slice math + single RAF-throttled scroll listener with zero per-item ResizeObserver churn.
 */
export function DenteVirtualList<T>({
	items,
	renderItem,
	getItemKey,
	itemHeightPx = 80,
	containerHeightPx = 560,
	overscan = 3,
	threshold,
	initialScrollTop = 0,
	as = "div",
	role,
	ariaLabel,
	className = "",
	listClassName = "",
	itemClassName = "",
	style,
	emptyState,
	header,
	footer,
	dataTestId,
}: DenteVirtualListProps<T>): React.ReactElement {
	const safeViewportHeight = Math.max(160, Math.trunc(containerHeightPx));
	const containerRef = useRef<HTMLDivElement | null>(null);
	const rafPendingRef = useRef<number | null>(null);
	const latestScrollTopRef = useRef<number>(initialScrollTop);
	const [scrollTop, setScrollTop] = useState<number>(initialScrollTop);
	const [measuredHeight, setMeasuredHeight] = useState<number>(safeViewportHeight);

	useEffect(() => {
		const el = containerRef.current;
		if (!el || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver((entries) => {
			const nextHeight = entries[0]?.contentRect.height;
			if (typeof nextHeight === "number" && nextHeight >= 160) {
				setMeasuredHeight(Math.round(nextHeight));
			}
		});
		observer.observe(el);
		return () => {
			observer.disconnect();
		};
	}, []);

	useEffect(() => {
		return () => {
			if (rafPendingRef.current !== null && typeof window !== "undefined") {
				window.cancelAnimationFrame(rafPendingRef.current);
				rafPendingRef.current = null;
			}
		};
	}, []);

	const windowMetrics = useMemo(
		() =>
			computeVirtualWindow({
				total: items.length,
				scrollTop,
				itemHeightPx,
				viewportHeightPx: measuredHeight,
				overscan,
				threshold,
			}),
		[items.length, scrollTop, itemHeightPx, measuredHeight, overscan, threshold],
	);

	const visibleSlice = useMemo(
		() => items.slice(windowMetrics.startIndex, windowMetrics.endIndex),
		[items, windowMetrics.startIndex, windowMetrics.endIndex],
	);

	const handleScroll: React.UIEventHandler<HTMLDivElement> = (event) => {
		const nextTop = event.currentTarget.scrollTop;
		latestScrollTopRef.current = nextTop;
		if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
			setScrollTop(nextTop);
			return;
		}
		if (rafPendingRef.current !== null) return;
		rafPendingRef.current = window.requestAnimationFrame(() => {
			rafPendingRef.current = null;
			setScrollTop(latestScrollTopRef.current);
		});
	};

	if (items.length === 0 && emptyState) {
		return (
			<div
				ref={containerRef}
				className={className}
				style={style}
				data-testid={dataTestId}
				data-virtualizing="false"
				data-virtual-count="0"
			>
				{header}
				{emptyState}
				{footer}
			</div>
		);
	}

	const renderedChildren = visibleSlice.map((item, offset) => {
		const realIndex = windowMetrics.startIndex + offset;
		const itemKey = getItemKey ? getItemKey(item, realIndex) : realIndex;
		if (as === "ul") {
			return (
				<React.Fragment key={itemKey}>
					{renderItem(item, realIndex, { isVirtualizing: windowMetrics.isVirtualizing })}
				</React.Fragment>
			);
		}
		return (
			<div
				key={itemKey}
				className={itemClassName || undefined}
				data-virtual-index={realIndex}
				data-virtual-key={String(itemKey)}
			>
				{renderItem(item, realIndex, { isVirtualizing: windowMetrics.isVirtualizing })}
			</div>
		);
	});

	const ListTag = as === "ul" ? "ul" : "div";

	return (
		<div
			ref={containerRef}
			onScroll={handleScroll}
			style={{ maxHeight: safeViewportHeight, ...style }}
			className={["overflow-y-auto overscroll-contain", className].filter(Boolean).join(" ")}
			data-testid={dataTestId}
			data-virtualizing={windowMetrics.isVirtualizing ? "true" : "false"}
			data-virtual-count={items.length}
		>
			{header}
			{windowMetrics.topSpacerPx > 0 && (
				<div
					className="virtualized-timeline-spacer-top"
					style={{ height: windowMetrics.topSpacerPx }}
					aria-hidden="true"
				/>
			)}
			<ListTag
				role={role}
				aria-label={ariaLabel}
				className={listClassName || undefined}
			>
				{renderedChildren}
			</ListTag>
			{windowMetrics.bottomSpacerPx > 0 && (
				<div
					className="virtualized-timeline-spacer-bottom"
					style={{ height: windowMetrics.bottomSpacerPx }}
					aria-hidden="true"
				/>
			)}
			{footer}
		</div>
	);
}
