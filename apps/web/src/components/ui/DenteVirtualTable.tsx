import React, { useMemo, useRef, useState } from "react";
import "./uiPrimitives.css";

export interface DenteVirtualColumn<T> {
	readonly key: string;
	readonly header: string;
	readonly headerTitle?: string | undefined;
	readonly widthClass?: string | undefined;
	readonly align?: "left" | "right" | "center" | undefined;
	readonly stickyRight?: boolean | undefined;
	readonly render: (row: T, index: number) => React.ReactNode;
}

export interface DenteVirtualTableProps<T> {
	readonly rows: readonly T[];
	readonly columns: readonly DenteVirtualColumn<T>[];
	readonly getRowKey: (row: T, index: number) => string;
	readonly rowHeightPx?: number | undefined;
	readonly containerHeightPx?: number | undefined;
	readonly overscan?: number | undefined;
	readonly onRowClick?: ((row: T, index: number) => void) | undefined;
	readonly renderMobileCard?: ((row: T, index: number) => React.ReactNode) | undefined;
	readonly footerCells?: readonly React.ReactNode[] | undefined;
	readonly mobileFooter?: React.ReactNode | undefined;
	readonly emptyState?: React.ReactNode | undefined;
	readonly ariaLabel?: string | undefined;
	readonly className?: string | undefined;
	readonly tableClassName?: string | undefined;
}

const MAX_RENDERED_WINDOW_ROWS = 28;

/**
 * Window-virtualized table (<= 35 DOM <tr> rows even for 10,000+ items) with automatic
 * mobile Apple HIG GroupedList polymorphism on <= 768px (max-md:).
 * Zero ResizeObserver thrashing on scroll; strictly prohibits Primary CTAs inside rows.
 */
export function DenteVirtualTable<T>({
	rows,
	columns,
	getRowKey,
	rowHeightPx = 48,
	containerHeightPx = 480,
	overscan = 4,
	onRowClick,
	renderMobileCard,
	footerCells,
	mobileFooter,
	emptyState,
	ariaLabel = "Таблица данных",
	className = "",
	tableClassName = "",
}: DenteVirtualTableProps<T>): React.ReactElement {
	const safeRowHeight = Math.max(36, Math.trunc(rowHeightPx));
	const safeViewportHeight = Math.max(200, Math.trunc(containerHeightPx));
	const safeOverscan = Math.min(6, Math.max(1, Math.trunc(overscan)));

	const [scrollTop, setScrollTop] = useState(0);
	const rafPendingRef = useRef<number | null>(null);

	const { startIndex, endIndex, topSpacerPx, bottomSpacerPx } = useMemo(() => {
		const total = rows.length;
		if (total === 0) {
			return { startIndex: 0, endIndex: 0, topSpacerPx: 0, bottomSpacerPx: 0 };
		}
		const visibleCount = Math.min(
			MAX_RENDERED_WINDOW_ROWS - safeOverscan * 2,
			Math.max(1, Math.ceil(safeViewportHeight / safeRowHeight)),
		);
		const firstVisible = Math.floor(scrollTop / safeRowHeight);
		const start = Math.max(0, firstVisible - safeOverscan);
		const end = Math.min(
			total,
			Math.min(start + MAX_RENDERED_WINDOW_ROWS, firstVisible + visibleCount + safeOverscan),
		);
		return {
			startIndex: start,
			endIndex: end,
			topSpacerPx: start * safeRowHeight,
			bottomSpacerPx: Math.max(0, (total - end) * safeRowHeight),
		};
	}, [rows.length, safeRowHeight, safeViewportHeight, safeOverscan, scrollTop]);

	const handleScroll: React.UIEventHandler<HTMLDivElement> = (event) => {
		const nextTop = event.currentTarget.scrollTop;
		if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
			setScrollTop(nextTop);
			return;
		}
		if (rafPendingRef.current !== null) return;
		rafPendingRef.current = window.requestAnimationFrame(() => {
			rafPendingRef.current = null;
			setScrollTop(nextTop);
		});
	};

	if (rows.length === 0 && emptyState) {
		return <div className={className}>{emptyState}</div>;
	}

	const visibleSlice = rows.slice(startIndex, endIndex);

	return (
		<div
			className={[
				"box-border rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] overflow-hidden min-w-0",
				className,
			]
				.filter(Boolean)
				.join(" ")}
		>
			<div
				onScroll={handleScroll}
				style={{ maxHeight: safeViewportHeight }}
				className="overflow-y-auto overflow-x-auto max-md:overflow-x-hidden overscroll-contain"
			>
				{/* Desktop Virtualized Table */}
				<table
					aria-label={ariaLabel}
					className={["dente-table w-full border-collapse text-left max-md:hidden", tableClassName].filter(Boolean).join(" ")}
				>
					<thead className="sticky top-0 z-10 bg-[var(--paper-soft)] border-b border-[var(--line)]">
						<tr>
							{columns.map((col) => (
								<th
									key={col.key}
									scope="col"
									title={col.headerTitle}
									className={[
										"px-3 py-2.5 text-xs font-semibold leading-4 text-[var(--ink-muted)] whitespace-nowrap",
										col.align === "right"
											? "text-right"
											: col.align === "center"
												? "text-center"
												: "text-left",
										col.widthClass || "",
										col.stickyRight
											? "sticky right-0 z-20 bg-[var(--paper-soft)] shadow-[-1px_0_0_var(--line)]"
											: "",
									]
										.filter(Boolean)
										.join(" ")}
								>
									{col.header}
								</th>
							))}
						</tr>
					</thead>
					<tbody className="divide-y divide-[var(--line)]">
						{topSpacerPx > 0 ? (
							<tr aria-hidden="true">
								<td colSpan={columns.length} style={{ height: topSpacerPx, padding: 0 }} />
							</tr>
						) : null}

						{visibleSlice.map((row, offset) => {
							const rowIndex = startIndex + offset;
							const key = getRowKey(row, rowIndex);
							return (
								<tr
									key={key}
									onClick={onRowClick ? () => onRowClick(row, rowIndex) : undefined}
									style={{ height: safeRowHeight }}
									className={[
										"group transition-colors hover:bg-[var(--paper-soft)]/70",
										onRowClick ? "cursor-pointer" : "",
									]
										.filter(Boolean)
										.join(" ")}
								>
									{columns.map((col) => (
										<td
											key={col.key}
											className={[
												"px-3 py-2 text-[13px] leading-[18px] text-[var(--ink)] align-middle",
												col.align === "right"
													? "text-right"
													: col.align === "center"
														? "text-center"
														: "text-left",
												col.widthClass || "",
												col.stickyRight
													? "sticky right-0 z-[1] bg-[var(--paper)] group-hover:bg-[var(--paper-soft)] shadow-[-1px_0_0_var(--line)]"
													: "",
											]
												.filter(Boolean)
												.join(" ")}
										>
											{col.render(row, rowIndex)}
										</td>
									))}
								</tr>
							);
						})}

						{bottomSpacerPx > 0 ? (
							<tr aria-hidden="true">
								<td colSpan={columns.length} style={{ height: bottomSpacerPx, padding: 0 }} />
							</tr>
						) : null}
					</tbody>
					{footerCells && footerCells.length > 0 ? (
						<tfoot className="sticky bottom-0 z-10 bg-[var(--paper-soft)] border-t border-[var(--line)]">
							<tr>
								{columns.map((col, idx) => (
									<td
										key={col.key}
										className={[
											"px-3 py-2.5 text-xs font-bold text-[var(--ink)] whitespace-nowrap",
											col.align === "right"
												? "text-right"
												: col.align === "center"
													? "text-center"
													: "text-left",
											col.widthClass || "",
											col.stickyRight
												? "sticky right-0 z-20 bg-[var(--paper-soft)] shadow-[-1px_0_0_var(--line)]"
												: "",
										]
											.filter(Boolean)
											.join(" ")}
									>
										{footerCells[idx] ?? null}
									</td>
								))}
							</tr>
						</tfoot>
					) : null}
				</table>

				{/* Mobile Apple HIG GroupedList Polymorphism (<= 768px) */}
				<div
					role="list"
					aria-label={ariaLabel}
					className="hidden max-md:flex flex-col divide-y divide-[var(--line)] min-w-0"
				>
					{topSpacerPx > 0 ? (
						<div aria-hidden="true" style={{ height: topSpacerPx }} />
					) : null}

					{visibleSlice.map((row, offset) => {
						const rowIndex = startIndex + offset;
						const key = getRowKey(row, rowIndex);

						const cardContent = renderMobileCard ? (
							renderMobileCard(row, rowIndex)
						) : (
							<div className="flex flex-col gap-1.5 min-w-0 w-full">
								{columns.map((col, colIdx) => (
									<div
										key={col.key}
										className="flex items-center justify-between gap-2 min-w-0"
									>
										{colIdx > 0 ? (
											<span className="text-xs text-[var(--ink-muted)] shrink-0">
												{col.header}
											</span>
										) : null}
										<span
											className={[
												"min-w-0 break-words",
												colIdx === 0
													? "text-sm font-semibold text-[var(--ink)]"
													: "text-xs text-[var(--ink-2)] text-right",
											].join(" ")}
										>
											{col.render(row, rowIndex)}
										</span>
									</div>
								))}
							</div>
						);

						if (onRowClick) {
							return (
								<div
									key={key}
									role="listitem"
									tabIndex={0}
									onClick={(event) => {
										const target = event.target;
										if (
											target instanceof Element &&
											target !== event.currentTarget &&
											target.closest("button, a, input, select, textarea, [role='checkbox'], [role='button']")
										) {
											return;
										}
										onRowClick(row, rowIndex);
									}}
									onKeyDown={(event) => {
										if (event.target !== event.currentTarget) return;
										if (event.key === "Enter" || event.key === " ") {
											event.preventDefault();
											onRowClick(row, rowIndex);
										}
									}}
									className="w-full min-h-[52px] px-4 py-3 text-left text-[var(--ink)] bg-transparent hover:bg-[var(--paper-soft)] cursor-pointer transition-colors min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]/40"
								>
									{cardContent}
								</div>
							);
						}

						return (
							<div
								key={key}
								role="listitem"
								className="w-full min-h-[52px] px-4 py-3 min-w-0"
							>
								{cardContent}
							</div>
						);
					})}

					{bottomSpacerPx > 0 ? (
						<div aria-hidden="true" style={{ height: bottomSpacerPx }} />
					) : null}

					{mobileFooter ? (
						<div className="w-full px-4 py-2.5 bg-[var(--paper-soft)]">{mobileFooter}</div>
					) : null}
				</div>
			</div>
		</div>
	);
}
