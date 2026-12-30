import React from "react";
import { Check, Loader2 } from "lucide-react";
import { money } from "../../../AppHelpers";
import {
	PRICE_UNKNOWN_TEXT,
	planLineQuantity,
	planLineTotalRub,
} from "../completedServicesPlan";
import { serviceTitleOf, toothSuffixOf } from "./serviceChecklistHelpers";
import { DenteButton, DenteCheckbox } from "../../ui";
import type {
	CompletedServiceRowItemProps,
	PreliminaryTreatmentPlanSectionProps,
} from "./types";

export const CompletedServiceRowItem: React.FC<CompletedServiceRowItemProps> = ({
	item,
	marked,
	onToggle,
}) => {
	const totalRub = planLineTotalRub(item);
	const quantity = planLineQuantity(item);

	return (
		<div className="flex items-center justify-between gap-2.5 text-xs text-[var(--ink)] min-h-[44px] py-1.5 px-2 rounded-lg hover:bg-[var(--paper-soft)] transition-colors border border-transparent hover:border-[var(--line)]">
			<DenteCheckbox
				checked={marked}
				onCheckedChange={() => onToggle(item)}
				containerClassName="flex-1 min-w-0"
				label={
					<span>
						{serviceTitleOf(item)}
						{toothSuffixOf(item)}
						{quantity !== null && quantity > 1 ? `, ${quantity} шт.` : ""}
					</span>
				}
			/>
			{totalRub === null ? (
				<em className="whitespace-nowrap text-[var(--warn-fg)] not-italic shrink-0">
					{PRICE_UNKNOWN_TEXT}
				</em>
			) : (
				<strong className="tabular-nums whitespace-nowrap shrink-0">
					{money(totalRub)}
				</strong>
			)}
		</div>
	);
};

export const PreliminaryTreatmentPlanSection: React.FC<
	PreliminaryTreatmentPlanSectionProps
> = ({ planItems, isMarked, onTogglePlanItem, onApplyMarkedToVisit, isApplyingPlanBatch = false }) => {
	if ((planItems ?? []).length === 0) {
		return null;
	}
	const markedCount = (planItems ?? []).filter((item) => isMarked(item)).length;

	return (
		<div className="mb-3">
			<div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-1.5">
					<Check className="w-3.5 h-3.5 text-[var(--teal-text)]" />
					<span>Позиции из плана лечения пациента:</span>
				</div>
				{onApplyMarkedToVisit && markedCount > 0 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onApplyMarkedToVisit}
						disabled={isApplyingPlanBatch}
						data-testid="btn-apply-plan-items-to-visit"
						className="h-7 px-2.5 text-xs font-medium"
						leftIcon={isApplyingPlanBatch ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : undefined}
					>
						<span>Перенести отмеченные в наряд ({markedCount})</span>
					</DenteButton>
				)}
			</div>
			<div className="flex flex-col gap-1.5">
				{(planItems ?? []).map((item, index: number) => (
					<CompletedServiceRowItem
						key={
							item?.id ??
							`${item?.serviceId ?? "услуга"}-${item?.toothCode ?? "без-зуба"}-${index}`
						}
						item={item}
						index={index}
						marked={isMarked(item)}
						onToggle={onTogglePlanItem}
					/>
				))}
			</div>
		</div>
	);
};
