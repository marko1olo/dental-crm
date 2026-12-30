/**
 * MaterialBomItemRow.tsx — Строка материала в технологической карте расхода (BOM).
 * Адаптирован под UI Kit примитивы (DenteBadge, DenteButton, DenteMoney).
 */

import {
	formatInventoryUnitRu,
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "@dental/shared";
import { AlertTriangle, CheckCircle2, Edit3, Trash2 } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton, DenteMoney } from "../../ui/index.js";
import type { ProcedureMaterialRuleViewItem } from "./materialBomTypes.js";

export interface MaterialBomRuleMetrics {
	readonly qty: number | null;
	readonly unitKopecks: number | null;
	readonly lineKopecks: number | null;
	readonly stock: number | null;
	readonly isDeficit: boolean;
	readonly isLow: boolean;
	readonly unitLabel: string;
}

export function computeMaterialBomRuleMetrics(
	rule: ProcedureMaterialRuleViewItem,
): MaterialBomRuleMetrics {
	const parsedQty = parseStrictFiniteNumber(rule.quantityToDeduct);
	const qty = parsedQty !== null && parsedQty >= 0 ? parsedQty : null;
	const parsedUnitKop = parseStrictRublesToKopecks(rule.unitCostRub);
	const unitKopecks = parsedUnitKop !== null && parsedUnitKop >= 0 ? parsedUnitKop : null;
	const lineKopecks =
		qty !== null && qty > 0 && unitKopecks !== null ? Math.round(qty * unitKopecks) : null;
	const stock = parseStrictFiniteNumber(rule.stockQuantity);
	const parsedThreshold = parseStrictFiniteNumber(rule.criticalThreshold);
	const isDeficit = qty !== null && stock !== null && stock < qty;
	const isLow =
		stock !== null && parsedThreshold !== null && parsedThreshold >= 0 && stock <= parsedThreshold;
	return {
		qty,
		unitKopecks,
		lineKopecks,
		stock,
		isDeficit,
		isLow,
		unitLabel: formatInventoryUnitRu(rule.unit),
	};
}

export interface MaterialBomItemRowProps {
	readonly rule: ProcedureMaterialRuleViewItem;
	readonly onEdit: (rule: ProcedureMaterialRuleViewItem) => void;
	readonly onDelete: (ruleId: string) => void;
}

export function MaterialBomItemRow({
	rule,
	onEdit,
	onDelete,
}: MaterialBomItemRowProps) {
	const { qty, unitKopecks, lineKopecks, stock, isDeficit, isLow, unitLabel } =
		computeMaterialBomRuleMetrics(rule);

	return (
		<tr key={rule.id}>
			<td>
				<strong className="text-[var(--ink)] pl-1">{rule.itemName}</strong>
			</td>
			<td>
				<span className="font-bold text-[var(--primary-text)] font-mono tabular-nums">
					{qty !== null ? qty.toLocaleString("ru-RU", { maximumFractionDigits: 4 }) : "—"}
				</span>
			</td>
			<td>{unitLabel}</td>
			<td>
				<DenteMoney kopecks={unitKopecks} showKopecks size="xs" />
			</td>
			<td>
				<DenteMoney kopecks={lineKopecks} showKopecks size="sm" />
			</td>
			<td>
				{stock === null ? (
					<DenteBadge tone="neutral">—</DenteBadge>
				) : (
					<DenteBadge
						tone={isDeficit ? "danger" : isLow ? "warning" : "success"}
						icon={
							isDeficit ? (
								<AlertTriangle strokeWidth={1.75} />
							) : (
								<CheckCircle2 strokeWidth={1.75} />
							)
						}
					>
						{stock.toLocaleString("ru-RU", { maximumFractionDigits: 3 })} {unitLabel}
					</DenteBadge>
				)}
			</td>
			<td className="text-right">
				<div className="inline-flex gap-1.5">
					<DenteButton
						variant="ghost"
						size="sm"
						leftIcon={<Edit3 strokeWidth={1.75} />}
						title="Изменить норму расхода"
						aria-label={`Изменить ${rule.itemName}`}
						onClick={() => onEdit(rule)}
					/>
					<DenteButton
						variant="destructive-ghost"
						size="sm"
						leftIcon={<Trash2 strokeWidth={1.75} />}
						title="Удалить материал из нормы расхода"
						aria-label={`Удалить ${rule.itemName}`}
						onClick={() => onDelete(rule.id)}
					/>
				</div>
			</td>
		</tr>
	);
}
