/**
 * DenteKanbanBoard.tsx — Единая доска канбан-этапов для CRM (лиды, воронка планов лечения).
 * Поддерживает HTML5 + Pointer/Touch + Keyboard перетаскивание, суммы строго в копейках (DenteMoney)
 * и мобильное переключение этапов через DenteSegmented без горизонтального скролла.
 */

import React, { useMemo, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import { DenteBadge } from "./DenteBadge";
import { DenteMoney } from "./DenteMoney";
import { DenteSegmented } from "./DenteSegmented";

export interface DenteKanbanColumnDef<TStage extends string> {
	readonly id: TStage;
	readonly title: string;
	readonly shortTitle?: string | undefined;
	readonly hint?: string | undefined;
	readonly accentColor?: string | undefined;
	readonly slaBreachedCount?: number | undefined;
}

export interface DenteKanbanCardRenderHelpers<TStage extends string> {
	readonly isDragged: boolean;
	readonly isGrabbedByKeyboard: boolean;
	readonly moveToStage: (targetStage: TStage) => void;
}

export interface DenteKanbanColumnHeaderStats<TStage extends string> {
	readonly column: DenteKanbanColumnDef<TStage>;
	readonly count: number;
	readonly totalKopecks: number;
}

export interface DenteKanbanBoardProps<TStage extends string, TItem> {
	readonly columns: readonly DenteKanbanColumnDef<TStage>[];
	readonly itemsByStage: Readonly<Record<TStage, readonly TItem[]>>;
	readonly getItemId: (item: TItem) => string;
	readonly getItemAmountKopecks?: ((item: TItem) => number | undefined) | undefined;
	readonly renderCard: (
		item: TItem,
		stageId: TStage,
		helpers: DenteKanbanCardRenderHelpers<TStage>,
	) => React.ReactNode;
	readonly renderColumnHeader?: ((stats: DenteKanbanColumnHeaderStats<TStage>) => React.ReactNode) | undefined;
	readonly onMoveItem?: ((itemId: string, fromStage: TStage, targetStage: TStage) => Promise<void> | void) | undefined;
	readonly onDragOverColumn?: ((e: React.DragEvent, stageId: TStage) => void) | undefined;
	readonly onDropColumn?: ((e: React.DragEvent, stageId: TStage) => void) | undefined;
	readonly mobileStage?: TStage | undefined;
	readonly onMobileStageChange?: ((stageId: TStage) => void) | undefined;
	readonly draggedItemId?: string | null | undefined;
	readonly emptyColumnText?: string | undefined;
	readonly desktopMinColumnWidthPx?: number | undefined;
	readonly testId?: string | undefined;
	readonly className?: string | undefined;
}

interface PointerDragState<TStage extends string> {
	readonly itemId: string;
	readonly fromStage: TStage;
	readonly startX: number;
	readonly startY: number;
	readonly active: boolean;
}

export function DenteKanbanBoard<TStage extends string, TItem>({
	columns,
	itemsByStage,
	getItemId,
	getItemAmountKopecks,
	renderCard,
	renderColumnHeader,
	onMoveItem,
	onDragOverColumn,
	onDropColumn,
	mobileStage: controlledMobileStage,
	onMobileStageChange,
	draggedItemId,
	emptyColumnText = "Перетащите сюда карточку",
	desktopMinColumnWidthPx = 240,
	testId = "dente-kanban-board",
	className = "",
}: DenteKanbanBoardProps<TStage, TItem>): React.ReactElement {
	const [internalMobileStage, setInternalMobileStage] = useState<TStage>(
		() => columns[0]?.id as TStage,
	);
	const [dropTargetStage, setDropTargetStage] = useState<TStage | null>(null);
	const [keyboardGrabbed, setKeyboardGrabbed] = useState<{ itemId: string; stageId: TStage } | null>(null);
	const pointerDragRef = useRef<PointerDragState<TStage> | null>(null);

	const activeMobileStage = controlledMobileStage ?? internalMobileStage ?? columns[0]?.id;
	const handleMobileStageChange = (stageId: TStage) => {
		if (controlledMobileStage === undefined) {
			setInternalMobileStage(stageId);
		}
		onMobileStageChange?.(stageId);
	};

	const columnSummaries = useMemo(() => {
		return columns.map((col) => {
			const items = itemsByStage[col.id] ?? [];
			const totalKopecks = getItemAmountKopecks
				? items.reduce((sum, item) => sum + (getItemAmountKopecks(item) ?? 0), 0)
				: 0;
			return { col, items, totalKopecks };
		});
	}, [columns, itemsByStage, getItemAmountKopecks]);

	const stageIndexMap = useMemo(() => {
		const map = new Map<TStage, number>();
		columns.forEach((col, index) => map.set(col.id, index));
		return map;
	}, [columns]);

	const handlePointerDownCard = (e: React.PointerEvent<HTMLDivElement>, itemId: string, stageId: TStage) => {
		if (e.pointerType === "mouse" && e.button !== 0) return;
		if (e.target instanceof HTMLElement && e.target.closest("button, a, input, select, textarea")) {
			return;
		}
		pointerDragRef.current = {
			itemId,
			fromStage: stageId,
			startX: e.clientX,
			startY: e.clientY,
			active: false,
		};
	};

	const handlePointerMoveCard = (e: React.PointerEvent<HTMLDivElement>) => {
		const drag = pointerDragRef.current;
		if (!drag) return;
		const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
		if (dist < 14) return;
		if (!drag.active) {
			pointerDragRef.current = { ...drag, active: true };
		}
		if (typeof document !== "undefined") {
			const el = document.elementFromPoint(e.clientX, e.clientY);
			const colEl = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-kanban-stage]") : null;
			const targetAttr = colEl?.dataset.kanbanStage;
			const matched = columns.find((c) => c.id === targetAttr);
			setDropTargetStage(matched ? matched.id : null);
		}
	};

	const handlePointerUpCard = (e: React.PointerEvent<HTMLDivElement>) => {
		const drag = pointerDragRef.current;
		pointerDragRef.current = null;
		setDropTargetStage(null);
		if (!drag || !drag.active || !onMoveItem || typeof document === "undefined") return;
		const el = document.elementFromPoint(e.clientX, e.clientY);
		const colEl = el instanceof HTMLElement ? el.closest<HTMLElement>("[data-kanban-stage]") : null;
		const targetAttr = colEl?.dataset.kanbanStage;
		const matched = columns.find((c) => c.id === targetAttr);
		if (matched && matched.id !== drag.fromStage) {
			void onMoveItem(drag.itemId, drag.fromStage, matched.id);
		}
	};

	const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, itemId: string, stageId: TStage) => {
		if (e.target !== e.currentTarget) return;
		if ((e.key === " " || e.key === "Enter") && onMoveItem) {
			if (keyboardGrabbed?.itemId === itemId) {
				e.preventDefault();
				setKeyboardGrabbed(null);
			}
			return;
		}
		if ((e.altKey || keyboardGrabbed?.itemId === itemId) && (e.key === "ArrowRight" || e.key === "ArrowLeft") && onMoveItem) {
			e.preventDefault();
			const idx = stageIndexMap.get(stageId) ?? -1;
			const nextIdx = e.key === "ArrowRight" ? idx + 1 : idx - 1;
			const targetCol = columns[nextIdx];
			if (targetCol) {
				void onMoveItem(itemId, stageId, targetCol.id);
				setKeyboardGrabbed(null);
			}
		}
	};

	const renderColumn = (col: DenteKanbanColumnDef<TStage>, items: readonly TItem[], totalKopecks: number, isMobileSingle: boolean) => {
		const isOver = dropTargetStage === col.id;
		return (
			<section
				key={`${col.id}-${isMobileSingle ? "mob" : "desk"}`}
				aria-label={col.title}
				data-kanban-stage={col.id}
				data-testid={`kanban-column-${col.id}`}
				onDragOver={(e) => {
					e.preventDefault();
					setDropTargetStage(col.id);
					onDragOverColumn?.(e, col.id);
				}}
				onDragLeave={() => {
					setDropTargetStage((prev) => (prev === col.id ? null : prev));
				}}
				onDrop={(e) => {
					setDropTargetStage(null);
					onDropColumn?.(e, col.id);
				}}
				className={`flex flex-col rounded-2xl border bg-[var(--paper-soft)] min-h-[420px] transition-colors ${
					isOver ? "border-[var(--primary)] bg-[var(--primary-soft)]/30" : "border-[var(--line)]"
				}`}
			>
				{renderColumnHeader ? (
					renderColumnHeader({ column: col, count: items.length, totalKopecks })
				) : (
					<div className="p-3 border-b border-[var(--line)] bg-[var(--paper)] rounded-t-2xl space-y-1">
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-2 min-w-0">
								<span
									className="w-2 h-2 rounded-full shrink-0"
									style={{ backgroundColor: col.accentColor || "var(--primary)" }}
									aria-hidden="true"
								/>
								<h3 className="text-sm font-semibold text-[var(--ink)] truncate" title={col.title}>
									{col.title}
								</h3>
							</div>
							<span className="h-5 px-2 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono font-semibold text-[var(--ink-2)] inline-flex items-center justify-center shrink-0">
								{items.length}
							</span>
						</div>
						<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
							<span className="truncate">{col.hint || ""}</span>
							<div className="flex items-center gap-1.5 shrink-0">
								{totalKopecks > 0 && <DenteMoney kopecks={totalKopecks} size="xs" />}
								{typeof col.slaBreachedCount === "number" && col.slaBreachedCount > 0 && (
									<DenteBadge tone="danger">SLA: {col.slaBreachedCount}</DenteBadge>
								)}
							</div>
						</div>
					</div>
				)}

				<div className="p-2.5 space-y-2.5 flex-1 overflow-y-auto min-h-[160px]">
					{items.length === 0 ? (
						<div className="min-h-[96px] rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper)]/60 flex items-center justify-center px-3 text-center text-xs text-[var(--ink-muted)]">
							{emptyColumnText}
						</div>
					) : (
						items.map((item) => {
							const id = getItemId(item);
							const isGrabbed = keyboardGrabbed?.itemId === id;
							return (
								<div
									key={id}
									aria-grabbed={isGrabbed}
									tabIndex={onMoveItem ? 0 : undefined}
									onPointerDown={(e) => handlePointerDownCard(e, id, col.id)}
									onPointerMove={handlePointerMoveCard}
									onPointerUp={handlePointerUpCard}
									onKeyDown={(e) => handleCardKeyDown(e, id, col.id)}
									className={`relative group focus-visible:outline-2 focus-visible:outline-[var(--primary)] rounded-xl ${
										isGrabbed ? "ring-2 ring-[var(--primary)]" : ""
									}`}
								>
									{onMoveItem && (
										<span
											className="sr-only"
										>
											Используйте Alt и стрелки влево или вправо для перемещения карточки между этапами
										</span>
									)}
									{renderCard(item, col.id, {
										isDragged: draggedItemId === id,
										isGrabbedByKeyboard: isGrabbed,
										moveToStage: (targetStage) => {
											if (targetStage !== col.id) {
												void onMoveItem?.(id, col.id, targetStage);
											}
										},
									})}
								</div>
							);
						})
					)}
				</div>
			</section>
		);
	};

	const activeMobileSummary =
		columnSummaries.find((s) => s.col.id === activeMobileStage) ?? columnSummaries[0];

	return (
		<div className={`w-full ${className}`} data-testid={testId}>
			{/* Мобильный режим (<=768px): 1 колонка под DenteSegmented, 0px горизонтального скролла */}
			<div className="md:hidden space-y-3">
				{columns.length > 0 && activeMobileStage && (
					<div className="overflow-x-auto scrollbar-none">
						<DenteSegmented
							size="sm"
							ariaLabel="Этапы доски"
							options={columnSummaries.map((s) => ({
								value: s.col.id,
								label: s.col.shortTitle || s.col.title,
								count: s.items.length,
							}))}
							value={activeMobileStage}
							onChange={handleMobileStageChange}
						/>
					</div>
				)}
				{activeMobileSummary &&
					renderColumn(
						activeMobileSummary.col,
						activeMobileSummary.items,
						activeMobileSummary.totalKopecks,
						true,
					)}
			</div>

			{/* Десктопный режим: адаптивная горизонтальная сетка колонок */}
			<div className="hidden md:block w-full overflow-x-auto pb-2">
				<div
					className="grid gap-3.5 items-start"
					style={{
						gridTemplateColumns: `repeat(${Math.max(1, columns.length)}, minmax(${desktopMinColumnWidthPx}px, ${desktopMinColumnWidthPx >= 290 ? "320px" : "1fr"}))`,
						width: desktopMinColumnWidthPx >= 290 ? "max-content" : undefined,
						minWidth: desktopMinColumnWidthPx >= 290 ? "100%" : undefined,
					}}
				>
					{columnSummaries.map((s) =>
						renderColumn(s.col, s.items, s.totalKopecks, false),
					)}
				</div>
			</div>

			{keyboardGrabbed && (
				<div className="sr-only" aria-live="polite">
					<GripVertical className="w-3 h-3 inline" /> Карточка выбрана для переноса
				</div>
			)}
		</div>
	);
}
