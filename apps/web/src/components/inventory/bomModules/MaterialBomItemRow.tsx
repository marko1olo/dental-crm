/**
 * MaterialBomItemRow.tsx — Строка материала в технологической карте расхода (BOM).
 * Адаптирован под UI Kit примитивы (DenteBadge, DenteButton, DenteMoney).
 */

import { formatInventoryUnitRu } from "@dental/shared";
import { AlertTriangle, CheckCircle2, Edit3, Trash2 } from "lucide-react";
import React from "react";
import {
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "../../../utils/strictNumberParsing.js";
import { DenteBadge, DenteButton, DenteMoney } from "../../ui/index.js";
import type { ProcedureMaterialRuleViewItem } from "./materialBomTypes.js";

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
	const qty = parseStrictFiniteNumber(rule.quantityToDeduct) ?? 0;
	const parsedUnitKopecks = parseStrictRublesToKopecks(rule.unitCostRub);
	const unitKopecks = parsedUnitKopecks !== null && parsedUnitKopecks > 0 ? parsedUnitKopecks : null;
	const lineKopecks = qty > 0 && unitKopecks !== null ? Math.round(qty * unitKopecks) : null;
	const stock = parseStrictFiniteNumber(rule.stockQuantity) ?? 0;
	const parsedThreshold = parseStrictFiniteNumber(rule.criticalThreshold);
	const isDeficit = stock < qty;
	const isLow = parsedThreshold !== null && parsedThreshold >= 0 && stock <= parsedThreshold;
	const unitLabel = formatInventoryUnitRu(rule.unit);

	return (
		<tr key={rule.id}>
			<td>
				<strong className="text-[var(--ink)] pl-1">{rule.itemName}</strong>
			</td>
			<td>
				<span className="font-bold text-[var(--primary)] font-mono tabular-nums">
					{qty.toLocaleString("ru-RU", { maximumFractionDigits: 4 })}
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
