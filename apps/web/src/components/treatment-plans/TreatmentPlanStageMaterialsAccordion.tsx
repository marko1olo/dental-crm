import React, { useMemo } from "react";
import { ChevronDown, ChevronUp, Package, TrendingUp } from "lucide-react";
import type { PlanStageMaterialRequirement, StageMaterialCostSummary } from "./types";
import { formatKopecksHumanRu } from "@dental/shared";
import { pluralizeRu } from "../../lib/russianPlural";
import { DenteButton } from "../ui/DenteButton";
import { DenteVirtualTable, type DenteVirtualColumn } from "../ui/DenteVirtualTable";

function isValidKopecksValue(value: number | bigint | null | undefined): value is number | bigint {
	if (typeof value === "bigint") return true;
	return typeof value === "number" && Number.isFinite(value);
}

export function renderOptionalMoneyLabel(value: number | bigint | null | undefined): string {
	if (!isValidKopecksValue(value)) return "Цена не указана";
	return formatKopecksHumanRu(value);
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

interface MaterialGroup {
	readonly key: string;
	readonly procedureLabel: string;
	readonly items: readonly PlanStageMaterialRequirement[];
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
	const hasDeficit = materialSummary.hasDeficit || presentationMaterials.some((m) => m.isDeficit);

	const groupedMaterials = useMemo<readonly MaterialGroup[]>(() => {
		const map = new Map<string, { procedureLabel: string; items: PlanStageMaterialRequirement[] }>();
		for (const mat of presentationMaterials) {
			const label = mat.toothNumber ? `${mat.procedureName} · зуб ${mat.toothNumber}` : mat.procedureName;
			const key = label || "Общие материалы";
			const existing = map.get(key);
			if (existing) {
				existing.items.push(mat);
			} else {
				map.set(key, { procedureLabel: key, items: [mat] });
			}
		}
		return Array.from(map.entries()).map(([key, value]) => ({
			key,
			procedureLabel: value.procedureLabel,
			items: value.items,
		}));
	}, [presentationMaterials]);

	const unpricedPosWord = pluralizeRu(effectiveUnpricedCount, "позиции", "позиций", "позиций");
	const unpricedNomWord = pluralizeRu(effectiveUnpricedCount, "позиция", "позиции", "позиций");

	const columns = useMemo<readonly DenteVirtualColumn<PlanStageMaterialRequirement>[]>(() => [
		{
			key: "materialName",
			header: "Материал",
			render: (mat) => (
				<span className="font-medium text-[var(--ink)] break-normal leading-snug block">
					{mat.materialName}
				</span>
			),
		},
		{
			key: "qty",
			header: "Расход",
			align: "center",
			render: (mat) => (
				<span className="font-sans tabular-nums whitespace-nowrap text-[var(--ink)]">
					{mat.quantityRequired} {mat.unitOfMeasure}
				</span>
			),
		},
		{
			key: "unitCost",
			header: "Цена за ед.",
			align: "right",
			render: (mat) => (
				<span className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--ink-muted)]">
					{renderOptionalMoneyLabel(mat.unitCostKopecks)}
				</span>
			),
		},
		{
			key: "totalCost",
			header: "Сумма",
			align: "right",
			render: (mat) => (
				<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold text-[var(--ink)]">
					{isValidKopecksValue(mat.totalCostKopecks) ? formatKopecksHumanRu(mat.totalCostKopecks) : "—"}
				</span>
			),
		},
		{
			key: "stock",
			header: "Склад",
			align: "right",
			render: (mat) => (
				<span className="font-sans tabular-nums whitespace-nowrap">
					{mat.inStockQuantity !== undefined ? (
						mat.isDeficit ? (
							<span className="text-rose-700 dark:text-rose-400 font-semibold">
								{mat.inStockQuantity <= 0
									? `Нет на складе (${mat.inStockQuantity} ${mat.unitOfMeasure})`
									: `Мало (${mat.inStockQuantity} ${mat.unitOfMeasure})`}
							</span>
						) : (
							<span className="text-emerald-700 dark:text-emerald-400">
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
		<div className="border-t border-[var(--line,var(--border,#cbd5e1))] my-3 -mx-[1.125rem] px-[1.125rem]">
			<DenteButton
				variant="ghost"
				size="sm"
				multiline
				aria-expanded={showMaterials}
				onClick={() => setShowMaterials((prev) => !prev)}
				className="!w-full !justify-between !items-start sm:!items-center !px-0 !py-2.5 !rounded-none max-md:!min-h-[44px] text-xs font-semibold text-[var(--ink)] hover:bg-transparent"
				data-testid="toggle-materials-accordion-btn"
			>
				<div className="flex items-start sm:items-center justify-between gap-2 w-full min-w-0 text-left">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3 flex-1 min-w-0">
						<div className="flex items-start sm:items-center gap-2 min-w-0">
							<Package size={15} className="text-[var(--primary-text)] shrink-0 mt-0.5 sm:mt-0" />
							<span className="break-normal font-semibold text-[var(--ink)] leading-snug">
								{`Расход материалов и себестоимость (${presentationMaterials.length})`}
							</span>
						</div>
						<div className="flex items-center gap-x-3 gap-y-0.5 flex-wrap text-[11px] sm:justify-end pl-[23px] sm:pl-0">
							<span className="dente-money font-sans tabular-nums text-[var(--ink-muted)]">
								Себестоимость:{" "}
								<strong className="text-[var(--ink)]">
									{renderOptionalMoneyLabel(materialSummary.totalMaterialsCostKopecks)}
								</strong>
								{hasUnpricedItems ? ` · ${effectiveUnpricedCount} ${unpricedNomWord} без цены` : ""}
							</span>
							<span className="dente-money font-sans tabular-nums text-[var(--primary-text)] font-semibold">
								Маржа: <strong>{renderOptionalPercentLabel(materialSummary.marginPercent)}</strong>
							</span>
						</div>
					</div>
					<span
						className="inline-flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 text-[var(--ink-muted)]"
						aria-hidden="true"
						data-testid="materials-accordion-chevron"
					>
						{showMaterials ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
					</span>
				</div>
			</DenteButton>

			{showMaterials && (
				<div className="pb-3 pt-1 space-y-3 text-xs">
					{groupedMaterials.map((group) => (
						<div key={group.key} className="space-y-1.5">
							{groupedMaterials.length > 0 && group.procedureLabel && (
								<div className="text-[11px] font-medium text-[var(--ink-muted)] break-normal">
									{group.procedureLabel}
								</div>
							)}

							{/* Full-height DenteVirtualTable on PC + flat divider cards on mobile (no clipping, no nested boxes) */}
							<DenteVirtualTable<PlanStageMaterialRequirement>
								rows={[...group.items]}
								columns={columns}
								getRowKey={(mat) => mat.id}
								rowHeightPx={46}
								containerHeightPx={
									group.items.length <= 20
										? Math.max(240, group.items.length * 128 + 80)
										: 640
								}
								className="!border-0 !border-t !border-b !rounded-none !bg-transparent"
								renderMobileCard={(mat) => (
									<div className="space-y-1 text-xs">
										<div className="flex items-start justify-between gap-2">
											<span className="font-medium text-[var(--ink)] break-normal leading-snug min-w-0">
												{mat.materialName}
											</span>
											<strong className="dente-money font-sans tabular-nums text-[var(--ink)] shrink-0 whitespace-nowrap">
												{renderOptionalMoneyLabel(mat.totalCostKopecks)}
											</strong>
										</div>
										<div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-[var(--ink-muted)] dente-money font-sans tabular-nums">
											<span>{`${mat.quantityRequired} ${mat.unitOfMeasure} × ${renderOptionalMoneyLabel(mat.unitCostKopecks)}`}</span>
											{mat.inStockQuantity !== undefined ? (
												mat.isDeficit ? (
													<span className="text-rose-700 dark:text-rose-400 font-semibold">
														{mat.inStockQuantity <= 0
															? `Нет на складе (${mat.inStockQuantity} ${mat.unitOfMeasure})`
															: `Мало (${mat.inStockQuantity} ${mat.unitOfMeasure})`}
													</span>
												) : (
													<span className="text-emerald-700 dark:text-emerald-400">
														{`На складе: ${mat.inStockQuantity} ${mat.unitOfMeasure}`}
													</span>
												)
											) : (
												<span>Склад не связан</span>
											)}
										</div>
									</div>
								)}
							/>
						</div>
					))}

					<div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 pt-2.5 border-t border-[var(--line)] text-[11px]">
						<div>
							<span className="text-[var(--ink-muted)]">Выручка этапа: </span>
							<strong className="dente-money font-sans tabular-nums text-[var(--ink)]">
								{renderOptionalMoneyLabel(materialSummary.serviceRevenueKopecks)}
							</strong>
						</div>
						<div>
							<span className="text-[var(--ink-muted)]">Себестоимость материалов: </span>
							<strong className="dente-money font-sans tabular-nums text-[var(--ink)]">
								{renderOptionalMoneyLabel(materialSummary.totalMaterialsCostKopecks)}
							</strong>
							{hasUnpricedItems && (
								<span className="text-amber-700 dark:text-amber-400 font-medium">
									{` (не указана закупочная цена у ${effectiveUnpricedCount} ${unpricedPosWord})`}
								</span>
							)}
						</div>
						<div className="text-[var(--primary-text)] font-bold flex items-center gap-1">
							<TrendingUp size={13} className="shrink-0" />
							<span>
								Валовая маржа:{" "}
								<span className="dente-money font-sans tabular-nums">
									{renderOptionalMoneyLabel(materialSummary.grossMarginKopecks)}
								</span>{" "}
								({renderOptionalPercentLabel(materialSummary.marginPercent)})
							</span>
						</div>
					</div>

					<div className="text-[11px] text-[var(--ink-muted)] leading-snug" data-testid="materials-negative-stock-note">
						{hasDeficit
							? "Некоторых материалов не хватает на складе — списание в минус разрешено, приём не блокируется."
							: "Списание в минус разрешено — при нехватке остатков приём не блокируется."}
					</div>
				</div>
			)}
		</div>
	);
};
