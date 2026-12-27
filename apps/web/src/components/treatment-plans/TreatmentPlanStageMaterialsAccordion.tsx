import React, { useMemo } from "react";
import { ChevronDown, ChevronUp, Package, TrendingUp } from "lucide-react";
import type { PlanStageMaterialRequirement, StageMaterialCostSummary } from "./types";
import { formatKopecksToRub } from "@dental/shared";
import { DenteButton } from "../ui/DenteButton";
import { DenteVirtualTable, type DenteVirtualColumn } from "../ui/DenteVirtualTable";

function isValidKopecksValue(value: number | bigint | null | undefined): value is number | bigint {
	if (typeof value === "bigint") return true;
	return typeof value === "number" && Number.isFinite(value);
}

export function renderOptionalMoneyLabel(value: number | bigint | null | undefined): string {
	if (!isValidKopecksValue(value)) return "Цена не указана";
	return formatKopecksToRub(value);
}

export function renderOptionalPercentLabel(value: number | null | undefined): string {
	if (typeof value !== "number" || !Number.isFinite(value)) return "—";
	return `${value}%`;
}

export interface TreatmentPlanStageMaterialsAccordionProps {
	readonly showMaterials: boolean;
	readonly setShowMaterials: React.Dispatch<React.SetStateAction<boolean>>;
	readonly presentationMaterials: readonly PlanStageMaterialRequirement[];
	readonly materialSummary: StageMaterialCostSummary;
}

export const TreatmentPlanStageMaterialsAccordion: React.FC<TreatmentPlanStageMaterialsAccordionProps> = ({
	showMaterials,
	setShowMaterials,
	presentationMaterials,
	materialSummary,
}) => {
	const unpricedCount = useMemo(
		() =>
			presentationMaterials.filter(
				(mat) => !isValidKopecksValue(mat.unitCostKopecks) || !isValidKopecksValue(mat.totalCostKopecks),
			).length,
		[presentationMaterials],
	);
	const effectiveUnpricedCount = Math.max(unpricedCount, materialSummary.unpricedCount ?? 0);
	const hasUnpricedItems = effectiveUnpricedCount > 0;

	const columns = useMemo<readonly DenteVirtualColumn<PlanStageMaterialRequirement>[]>(() => [
		{
			key: "materialName",
			header: "Материал (клиническая норма)",
			render: (mat) => (
				<div>
					<span className="font-medium truncate block max-w-xs text-[var(--ink)]">{mat.materialName}</span>
					<span className="block text-[10px] text-[var(--ink-muted)] truncate max-w-xs">
						{mat.procedureName} {mat.toothNumber ? `(№${mat.toothNumber})` : ""}
					</span>
				</div>
			),
		},
		{
			key: "qty",
			header: "Расход",
			align: "center",
			render: (mat) => (
				<span className="font-mono font-bold">
					{mat.quantityRequired} {mat.unitOfMeasure}
				</span>
			),
		},
		{
			key: "unitCost",
			header: "Уч. цена",
			align: "right",
			render: (mat) => (
				<span className="font-mono tabular-nums text-[var(--ink-muted)]">
					{renderOptionalMoneyLabel(mat.unitCostKopecks)}
				</span>
			),
		},
		{
			key: "totalCost",
			header: "Сумма",
			align: "right",
			render: (mat) => (
				<span className="font-mono tabular-nums font-bold text-[var(--ink)]">
					{renderOptionalMoneyLabel(mat.totalCostKopecks)}
				</span>
			),
		},
		{
			key: "stock",
			header: "Склад",
			align: "center",
			render: (mat) => (
				<span className="font-mono">
					{mat.inStockQuantity !== undefined ? (
						mat.isDeficit ? (
							<span className="text-rose-600 font-bold">Дефицит ({mat.inStockQuantity} в наличии)</span>
						) : (
							<span className="text-emerald-600 dark:text-emerald-400">
								{mat.inStockQuantity} {mat.unitOfMeasure}
							</span>
						)
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					)}
				</span>
			),
		},
	], []);

	return (
		<div className="border-t border-[var(--line,var(--border,#cbd5e1))]">
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => setShowMaterials((prev) => !prev)}
				className="!w-full !justify-between !px-4 !py-1.5 !rounded-none max-md:!min-h-[44px] text-xs font-bold text-[var(--ink)] bg-[var(--paper-soft)] hover:bg-[var(--paper-strong,var(--paper))]"
			>
				<div className="flex items-center gap-2 min-w-0">
					<Package size={15} className="text-[var(--primary)] shrink-0" />
					<span className="truncate">Нормы расхода ТМЦ и себестоимость этапа ({presentationMaterials.length} поз.)</span>
				</div>
				<div className="flex items-center gap-2 sm:gap-3 shrink-0">
						<span className="font-mono tabular-nums text-[var(--ink-muted)] text-[11px] hidden sm:inline">
						Себестоимость: <strong className="text-[var(--ink)]">{renderOptionalMoneyLabel(materialSummary.totalMaterialsCostKopecks)}</strong>
						{hasUnpricedItems ? ` (неполная, без цены: ${effectiveUnpricedCount} поз.)` : ""}
					</span>
					<span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 text-[11px]">
						Маржа: <strong>{renderOptionalPercentLabel(materialSummary.marginPercent)}</strong>
					</span>
					{showMaterials ? <ChevronUp size={15} className="shrink-0" /> : <ChevronDown size={15} className="shrink-0" />}
				</div>
			</DenteButton>

			{showMaterials && (
				<div className="p-4 border-t border-[var(--line)] bg-[var(--paper-soft)] space-y-3 text-xs">
					<DenteVirtualTable<PlanStageMaterialRequirement>
						rows={[...presentationMaterials]}
						columns={columns}
						getRowKey={(mat) => mat.id}
						rowHeightPx={44}
						containerHeightPx={Math.min(280, Math.max(120, presentationMaterials.length * 46 + 42))}
						renderMobileCard={(mat) => (
							<div className="space-y-1 text-xs">
								<div className="flex items-center justify-between gap-2">
									<span className="font-medium text-[var(--ink)] truncate">{mat.materialName}</span>
									<strong className="font-mono tabular-nums text-[var(--ink)] shrink-0">
										{renderOptionalMoneyLabel(mat.totalCostKopecks)}
									</strong>
								</div>
								<div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
									<span className="truncate">{mat.procedureName}</span>
									<span className="font-mono shrink-0">{mat.quantityRequired} {mat.unitOfMeasure}</span>
								</div>
							</div>
						)}
					/>

					<div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[var(--paper-strong,var(--paper,#ffffff))] border-t border-[var(--line)] text-[11px] rounded-lg">
						<div><span className="text-[var(--ink-muted)]">Выручка: </span><strong className="font-mono tabular-nums text-[var(--ink)]">{renderOptionalMoneyLabel(materialSummary.serviceRevenueKopecks)}</strong></div>
						<div>
							<span className="text-[var(--ink-muted)]">Себестоимость ТМЦ: </span>
							<strong className="font-mono tabular-nums text-[var(--ink)]">{renderOptionalMoneyLabel(materialSummary.totalMaterialsCostKopecks)}</strong>
							{hasUnpricedItems && (
								<span className="text-[var(--ink-muted)]">
									{` (не указана закупочная цена у ${effectiveUnpricedCount} поз.)`}
								</span>
							)}
						</div>
						<div className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
							<TrendingUp size={13} />
							<span>Валовая маржа: <span className="font-mono tabular-nums">{renderOptionalMoneyLabel(materialSummary.grossMarginKopecks)}</span> ({renderOptionalPercentLabel(materialSummary.marginPercent)})</span>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
