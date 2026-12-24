/**
 * ChairsideBomChips.tsx
 * Display BOM materials chips and soft overdraft warnings.
 */

import React, { useState } from "react";
import { AlertCircle, Boxes, Check, Loader2, Zap } from "lucide-react";
import type { ServiceBomMaterial } from "./chairsideBomMaterials.js";
import type { VisitBillingServiceItem } from "./visitBillingTypes.js";
import { deductVisitConsumablesApi } from "../../services/visitApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui";

const UUID_PATTERN =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ChairsideBomChipsProps {
	item: VisitBillingServiceItem;
	materials: ServiceBomMaterial[];
	showOverdraft: boolean;
	visitId?: string | undefined;
	deductedConsumablesCount?: number | undefined;
	readOnly?: boolean | undefined;
	onConsumablesDeducted?: (() => void) | undefined;
	onOpenMaterialDeduction?: ((item: VisitBillingServiceItem) => void) | undefined;
}

export const ChairsideBomChips: React.FC<ChairsideBomChipsProps> = ({
	item,
	materials,
	showOverdraft,
	visitId,
	deductedConsumablesCount = 0,
	readOnly = false,
	onConsumablesDeducted,
	onOpenMaterialDeduction,
}) => {
	const [isDeducting, setIsDeducting] = useState(false);
	const [deductedLocally, setDeductedLocally] = useState(false);
	const canDeductDirectly =
		!readOnly &&
		typeof visitId === "string" &&
		UUID_PATTERN.test(visitId) &&
		materials.length > 0;

	const handleQuietDeduct = async () => {
		if (!visitId || !UUID_PATTERN.test(visitId) || isDeducting || materials.length === 0) {
			return;
		}
		setIsDeducting(true);
		try {
			const res = await deductVisitConsumablesApi(visitId, {
				items: materials.map((mat) => ({
					name: mat.name,
					quantity: mat.quantity,
					notes: `${item.title} (${mat.unit})`,
				})),
				allowOverdraft: true,
				notes: `Техкарта услуги: ${item.title}`,
			});
			setDeductedLocally(true);
			onConsumablesDeducted?.();
			const hasSoftOverdraft = Boolean(res.isOverdraft || res.hasOverdraft);
			showToast(
				hasSoftOverdraft
					? "Расходники списаны по техкарте (часть позиций ушла в мягкий овердрафт)"
					: "Расходники списаны по техкарте",
				"success",
				2500,
			);
		} catch (err) {
			clientLogger.warn("Не удалось списать расходники по техкарте", err, {
				module: "ChairsideBomChips",
				visitId,
			});
			const msg =
				err instanceof Error && err.message.trim().length > 0
					? err.message
					: "Не удалось списать расходники. Повторите попытку.";
			showToast(msg, "error", 3500);
		} finally {
			setIsDeducting(false);
		}
	};

	return (
		<div className="pt-1.5 flex flex-col gap-1 text-[11px]" data-testid={`bom-deduction-info-${item.id}`}>
			<div className="flex items-center justify-between gap-1.5 text-[var(--ink-muted)] font-semibold flex-wrap">
				<div className="flex items-center gap-1.5">
					<Boxes size={12} className="text-indigo-500 shrink-0" />
					<span>Списание материалов по услуге:</span>
					{deductedConsumablesCount > 0 && (
						<span
							className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60"
							data-testid={`bom-deducted-count-${item.id}`}
						>
							<Check className="w-2.5 h-2.5 shrink-0" />
							<span>Списано: {deductedConsumablesCount}</span>
						</span>
					)}
				</div>
				<div className="flex items-center gap-1.5">
					{canDeductDirectly && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void handleQuietDeduct()}
							disabled={isDeducting}
							className="h-6 px-1.5 text-[10px] font-semibold gap-1"
							title="Тихо списать материалы по техкарте в бэк-офисе"
							data-testid={`btn-deduct-bom-${item.id}`}
							leftIcon={
								isDeducting ? (
									<Loader2 className="w-2.5 h-2.5 shrink-0 animate-spin" />
								) : deductedLocally ? (
									<Check className="w-2.5 h-2.5 shrink-0 text-emerald-600" />
								) : (
									<Boxes className="w-2.5 h-2.5 shrink-0" />
								)
							}
						>
							<span>{deductedLocally ? "Списано" : "Списать по техкарте"}</span>
						</DenteButton>
					)}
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
