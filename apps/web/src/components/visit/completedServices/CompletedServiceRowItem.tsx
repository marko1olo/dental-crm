import React from "react";
import { Check } from "lucide-react";
import { money } from "../../../AppHelpers";
import {
	PRICE_UNKNOWN_TEXT,
	planLineQuantity,
	planLineTotalRub,
} from "../completedServicesPlan";
import { serviceTitleOf, toothSuffixOf } from "./serviceChecklistHelpers";
import { DenteCheckbox } from "../../ui";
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
> = ({ planItems, isMarked, onTogglePlanItem }) => {
	if ((planItems ?? []).length === 0) {
		return null;
	}

	return (
		<div className="mb-3">
			<div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5">
				<Check className="w-3.5 h-3.5 text-teal-600" />
				Позиции из плана лечения пациента:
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
