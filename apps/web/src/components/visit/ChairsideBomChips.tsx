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
					? "Расходники списаны по техкарте (часть позиций — в минус)"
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
					<Boxes size={12} className="text-[var(--primary-text)] shrink-0" />
					<span>Списание материалов по услуге:</span>
					{deductedConsumablesCount > 0 && (
						<span
							className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"
							data-testid={`bom-deducted-count-${item.id}`}
						>
							<Check className="w-2.5 h-2.5 shrink-0 text-current" />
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
							className="h-6 px-1.5 max-md:h-11 max-md:min-h-[44px] max-md:px-3 text-[10px] font-semibold gap-1"
							title="Тихо списать материалы по техкарте в бэк-офисе"
							data-testid={`btn-deduct-bom-${item.id}`}
							leftIcon={
								isDeducting ? (
									<Loader2 className="w-2.5 h-2.5 shrink-0 text-current animate-spin" />
								) : deductedLocally ? (
									<Check className="w-2.5 h-2.5 shrink-0 text-[var(--ok-fg)]" />
								) : (
									<Boxes className="w-2.5 h-2.5 shrink-0 text-current" />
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
							className="h-6 px-1.5 max-md:h-11 max-md:min-h-[44px] max-md:px-3 text-[10px] text-[var(--teal-text)] hover:underline font-semibold bg-[var(--teal-surface)] border-[var(--teal-border)] gap-1"
							title="Тихо списать материалы по техкарте в бэк-офисе"
							data-testid={`btn-open-material-deduction-${item.id}`}
							leftIcon={<Zap className="w-2.5 h-2.5 shrink-0 text-current" />}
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
						className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"
						data-testid={`bom-chip-${item.id}-${mIdx}`}
					>
						<span>{mat.name}</span>
						<span className="font-bold opacity-80">({mat.quantity} {mat.unit})</span>
					</span>
				))}
			</div>
			{showOverdraft && (
				<div
					className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] text-[var(--warn-fg)] bg-[var(--warn-bg)] border border-[var(--warn-border)] font-medium"
					data-testid={`overdraft-warning-${item.id}`}
				>
					<span
						className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--paper)] text-[var(--warn-fg)] border border-[var(--warn-border)] font-bold text-[10px]"
						data-testid={`overdraft-badge-procurement-${item.id}`}
					>
						Требуется закупка
					</span>
					<AlertCircle size={10} className="shrink-0 text-current" />
					<span>Материала нет на складе — спишем в минус</span>
				</div>
			)}
		</div>
	);
};
