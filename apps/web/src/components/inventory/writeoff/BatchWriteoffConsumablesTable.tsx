/**
 * apps/web/src/components/inventory/writeoff/BatchWriteoffConsumablesTable.tsx
 *
 * Сгруппированный перечень расходных материалов со статусом остатка
 * и индикацией мягкого овердрафта.
 */

import React from "react";
import { DenteBadge, DenteButton } from "../../ui/index.js";
import {
	resolveShiftItemTier,
	type ShiftConsumableItem,
} from "./useConsumablesBatchWriteoff.js";

export interface BatchWriteoffConsumablesTableProps {
	readonly consumables: readonly ShiftConsumableItem[];
	readonly onToggleOmit?: ((itemId: string) => void) | undefined;
	readonly onAdjustQuantity?: ((itemId: string, nextQty: number) => void) | undefined;
}

export const BatchWriteoffConsumablesTable: React.FC<BatchWriteoffConsumablesTableProps> = ({
	consumables,
	onToggleOmit,
	onAdjustQuantity,
}) => {
	const clinicalItems = consumables.filter(
		(item) => resolveShiftItemTier(item) === "expensive_clinical",
	);
	const overheadItems = consumables.filter(
		(item) => resolveShiftItemTier(item) === "cheap_overhead",
	);

	const renderRow = (item: ShiftConsumableItem) => {
		const tier = resolveShiftItemTier(item);
		const canOmit = item.canOmit ?? tier === "expensive_clinical";
		const canAdjust = item.canAdjustQuantity ?? tier === "expensive_clinical";
		const isOmitted = Boolean(canOmit && item.isOmitted);

		return (
			<div
				key={item.itemId}
				data-testid={`writeoff-row-${item.itemId}`}
				className={`p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs hover:bg-[var(--paper-soft)]/60 transition-colors ${isOmitted ? "opacity-60" : ""}`}
			>
				<div className="flex-1 min-w-0 space-y-1">
					<div className="flex flex-wrap items-center gap-1.5">
						<span className={`font-medium text-[var(--ink)] break-words leading-snug ${isOmitted ? "line-through" : ""}`}>
							{item.itemName}
						</span>
						<DenteBadge tone="neutral">
							{tier === "expensive_clinical" ? "Клинический" : "Общеклинический"}
						</DenteBadge>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						{item.category && (
							<span className="text-xs text-[var(--ink-muted)]">
								{item.category}
							</span>
						)}
						{canOmit && onToggleOmit && (
							<DenteButton
								variant={isOmitted ? "secondary" : "ghost"}
								size="sm"
								data-testid={`writeoff-vn-toggle-${item.itemId}`}
								onClick={() => onToggleOmit(item.itemId)}
								title="ВН — возможность не использовать позицию на приёме"
							>
								{isOmitted ? "ВН: Исключено" : "ВН: Не исп."}
							</DenteButton>
						)}
						{canAdjust && onAdjustQuantity && !isOmitted && (
							<div className="inline-flex items-center gap-1" data-testid={`writeoff-vi-controls-${item.itemId}`}>
								<DenteButton
									variant="secondary"
									size="sm"
									data-testid={`writeoff-vi-minus-${item.itemId}`}
									onClick={() => onAdjustQuantity(item.itemId, Math.max(0.5, item.qtyToDeduct - 0.5))}
									title="ВИ: уменьшить фактический расход"
								>
									−
								</DenteButton>
								<span className="px-1 font-mono text-xs font-semibold text-[var(--ink)]">
									ВИ: {item.qtyToDeduct}
								</span>
								<DenteButton
									variant="secondary"
									size="sm"
									data-testid={`writeoff-vi-plus-${item.itemId}`}
									onClick={() => onAdjustQuantity(item.itemId, item.qtyToDeduct + 0.5)}
									title="ВИ: увеличить фактический расход"
								>
									+
								</DenteButton>
							</div>
						)}
					</div>
				</div>
				<div className="text-right shrink-0">
					<div className="font-bold text-[var(--ink)] font-mono tabular-nums">
						{isOmitted ? `0 ${item.unit}` : `-${item.qtyToDeduct} ${item.unit}`}
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Остаток: {item.currentStock} →{" "}
						{item.isOverdraft ? (
							<span className="font-bold text-[var(--warn-fg)]">
								⚠️ {item.projectedStock} (дефицит)
							</span>
						) : (
							<span className="font-semibold text-[var(--ok-fg)]">
								{item.projectedStock}
							</span>
						)}
					</div>
				</div>
			</div>
		);
	};

	return (
		<div data-testid="batch-writeoff-table" className="border border-[var(--line)] rounded-xl overflow-hidden bg-[var(--paper)]">
			<div className="p-2.5 sm:p-3 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center justify-between text-xs font-semibold">
				<span>Материалы по техкартам ({consumables.length})</span>
				<span className="text-[var(--ink-muted)] font-normal">Списание → Остаток</span>
			</div>
			<div className="divide-y divide-[var(--line)] max-h-[260px] overflow-y-auto">
				{clinicalItems.length > 0 && (
					<div className="px-3 py-1.5 bg-[var(--paper-soft)]/70 text-xs font-semibold text-[var(--ink-muted)]">
						Уровень 2 · Дорогостоящие клинические материалы (ВН/ВИ) — {clinicalItems.length}
					</div>
				)}
				{clinicalItems.map(renderRow)}
				{overheadItems.length > 0 && (
					<div className="px-3 py-1.5 bg-[var(--paper-soft)]/70 text-xs font-semibold text-[var(--ink-muted)]">
						Уровень 1 · Общеклинические расходники (фоновый норматив) — {overheadItems.length}
					</div>
				)}
				{overheadItems.map(renderRow)}
			</div>
		</div>
	);
};
