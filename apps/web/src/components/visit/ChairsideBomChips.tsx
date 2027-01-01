/**
 * ChairsideBomChips.tsx
 * Display BOM materials chips and soft overdraft warnings.
 */

import React, { useState } from "react";
import { AlertCircle, Boxes, Check, ChevronDown, ChevronUp, Zap } from "lucide-react";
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
	const [isExpanded, setIsExpanded] = useState(false);
	const canDeductDirectly =
		!readOnly &&
		typeof visitId === "string" &&
		UUID_PATTERN.test(visitId) &&
		materials.length > 0;
	const effectiveDeductedCount =
		deductedConsumablesCount > 0
			? deductedConsumablesCount
			: deductedLocally
				? materials.length
				: 0;
	const shouldShowDetails = showOverdraft || isExpanded;

	if (
		materials.length === 0 &&
		effectiveDeductedCount === 0 &&
		!showOverdraft &&
		!onOpenMaterialDeduction
	) {
		return null;
	}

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
					? "Расходники списаны по техкарте, часть позиций ушла в минус"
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

	const summaryText =
		effectiveDeductedCount > 0
			? `Списано по техкарте · ${effectiveDeductedCount} поз.`
			: materials.length > 0
				? `По техкарте · ${materials.length} поз.`
				: null;

	return (
		<div className="pt-1 flex flex-col gap-1 text-[11px]" data-testid={`bom-deduction-info-${item.id}`}>
			<div className="flex items-center justify-between gap-1.5 text-[var(--ink-muted)] flex-wrap">
				<div className="flex items-center gap-1.5 min-w-0">
					{summaryText && materials.length > 0 ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							aria-expanded={shouldShowDetails}
							data-testid={`bom-toggle-${item.id}`}
							onClick={() => setIsExpanded((prev) => !prev)}
							className="h-6 max-md:h-11 max-md:min-h-[44px] px-1.5 text-[11px] font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] gap-1"
							leftIcon={
								effectiveDeductedCount > 0 ? (
									<Check className="w-3 h-3 shrink-0 text-[var(--ok-fg)]" />
								) : (
									<Boxes className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
								)
							}
							rightIcon={
								shouldShowDetails ? (
									<ChevronUp className="w-3 h-3 shrink-0" />
								) : (
									<ChevronDown className="w-3 h-3 shrink-0" />
								)
							}
						>
							<span className="tabular-nums" data-testid={effectiveDeductedCount > 0 ? `bom-deducted-count-${item.id}` : undefined}>
								{summaryText}
							</span>
						</DenteButton>
					) : summaryText ? (
						<span
							className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--ink-muted)] tabular-nums"
							data-testid={effectiveDeductedCount > 0 ? `bom-deducted-count-${item.id}` : undefined}
						>
							{effectiveDeductedCount > 0 ? (
								<Check className="w-3 h-3 shrink-0 text-[var(--ok-fg)]" />
							) : (
								<Boxes className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
							)}
							<span>{summaryText}</span>
						</span>
					) : null}
				</div>
				<div className="flex items-center gap-1.5">
					{canDeductDirectly && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isDeducting}
							onClick={() => void handleQuietDeduct()}
							className="h-6 px-1.5 max-md:h-11 max-md:min-h-[44px] max-md:px-3 text-[10px] font-semibold gap-1"
							title="Списать расходники по техкарте"
							data-testid={`btn-deduct-bom-${item.id}`}
							leftIcon={
								deductedLocally ? (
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
							title="Открыть список расходников"
							data-testid={`btn-open-material-deduction-${item.id}`}
							leftIcon={<Zap className="w-2.5 h-2.5 shrink-0 text-current" />}
						>
							<span>Расходники</span>
						</DenteButton>
					)}
				</div>
			</div>
			{shouldShowDetails && materials.length > 0 && (
				<div className="flex flex-wrap gap-1">
					{materials.map((mat, mIdx) => (
						<span
							key={mIdx}
							className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans tabular-nums bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]"
							data-testid={`bom-chip-${item.id}-${mIdx}`}
						>
							<span>{mat.name}</span>
							<span className="font-semibold opacity-80">{mat.quantity} {mat.unit}</span>
						</span>
					))}
				</div>
			)}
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
