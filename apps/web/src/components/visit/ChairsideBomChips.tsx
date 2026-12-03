/**
 * ChairsideBomChips.tsx
 * Display BOM materials chips and soft overdraft warnings.
 */

import React from "react";
import { AlertCircle, Boxes, Zap } from "lucide-react";
import type { ServiceBomMaterial } from "./chairsideBomMaterials.js";
import type { VisitBillingServiceItem } from "./visitBillingTypes.js";
import { DenteButton } from "../ui";

interface ChairsideBomChipsProps {
	item: VisitBillingServiceItem;
	materials: ServiceBomMaterial[];
	showOverdraft: boolean;
	onOpenMaterialDeduction?: ((item: VisitBillingServiceItem) => void) | undefined;
}

export const ChairsideBomChips: React.FC<ChairsideBomChipsProps> = ({
	item,
	materials,
	showOverdraft,
	onOpenMaterialDeduction,
}) => {
	return (
		<div className="pt-1.5 flex flex-col gap-1 text-[11px]" data-testid={`bom-deduction-info-${item.id}`}>
			<div className="flex items-center justify-between gap-1.5 text-[var(--ink-muted)] font-semibold flex-wrap">
				<div className="flex items-center gap-1.5">
					<Boxes size={12} className="text-indigo-500 shrink-0" />
					<span>Списание материалов по услуге:</span>
				</div>
				{onOpenMaterialDeduction && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenMaterialDeduction(item)}
						className="h-6 px-1.5 text-[10px] text-teal-700 dark:text-teal-300 hover:underline font-semibold bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800 gap-1"
						title="Проверить нормы расхода и списать по FEFO"
						data-testid={`btn-open-material-deduction-${item.id}`}
						leftIcon={<Zap className="w-2.5 h-2.5 shrink-0 text-teal-600" />}
					>
						<span>Расходники</span>
					</DenteButton>
				)}
			</div>
			<div className="flex flex-wrap gap-1">
				{materials.map((mat, mIdx) => (
					<span
						key={mIdx}
						className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800/40"
						data-testid={`bom-chip-${item.id}-${mIdx}`}
					>
						<span>{mat.name}</span>
						<span className="font-bold opacity-80">({mat.quantity} {mat.unit})</span>
					</span>
				))}
			</div>
			{showOverdraft && (
				<div
					className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 font-medium"
					data-testid={`overdraft-warning-${item.id}`}
				>
					<span
						className="inline-flex items-center px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-900 dark:text-amber-200 font-bold text-[10px]"
						data-testid={`overdraft-badge-procurement-${item.id}`}
					>
						Требуется закупка
					</span>
					<AlertCircle size={10} className="shrink-0 text-amber-600 dark:text-amber-400" />
					<span>Материал отсутствует по учету (будет списан в овердрафт)</span>
				</div>
			)}
		</div>
	);
};
