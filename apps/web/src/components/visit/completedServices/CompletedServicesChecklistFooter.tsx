import { CheckSquare, Loader2, Receipt } from "lucide-react";
import React from "react";
import { money } from "../../../AppHelpers";
import { countLabel } from "../../../lib/russianPlural";
import type { CompletedServicesSummary } from "../completedServicesPlan";
import { DenteButton } from "../../ui";

export interface CompletedServicesChecklistFooterProps {
	readonly summary: CompletedServicesSummary;
	readonly onPushAllToInvoice: () => void;
	readonly onCompleteWorkOrder?: (() => void) | undefined;
	readonly isCompletingWorkOrder?: boolean | undefined;
}

export const CompletedServicesChecklistFooter: React.FC<
	CompletedServicesChecklistFooterProps
> = ({ summary, onPushAllToInvoice, onCompleteWorkOrder, isCompletingWorkOrder = false }) => {
	return (
		<div className="mt-3 pt-3 border-t border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
			<div className="text-xs text-[var(--ink-muted)]">
				{summary.count === 0 ? (
					<span>Пока ничего не отмечено и не выполнено.</span>
				) : (
					<span>
						Выполнено:{" "}
						<strong>
							{countLabel(summary.count, "услуга", "услуги", "услуг")}
						</strong>
						. К оплате:{" "}
						<strong className="text-sm font-mono text-emerald-600 dark:text-emerald-400">
							{money(summary.totalRub)}
						</strong>
						.
					</span>
				)}
				{summary.unpricedCount > 0 && (
					<span className="text-amber-700 dark:text-amber-400 block mt-0.5">
						В сумму НЕ вошли{" "}
						{countLabel(
							summary.unpricedCount,
							"позиция",
							"позиции",
							"позиций",
						)}{" "}
						без цены — уточните в прейскуранте.
					</span>
				)}
			</div>
			<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto shrink-0">
				{onCompleteWorkOrder && summary.count > 0 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onCompleteWorkOrder}
						disabled={isCompletingWorkOrder}
						data-testid="complete-visit-work-order-btn"
						className="w-full sm:w-auto max-sm:min-h-[44px] font-medium shrink-0"
						title="Закрыть наряд приёма и учесть списание материалов"
						leftIcon={
							isCompletingWorkOrder ? (
								<Loader2 className="w-4 h-4 shrink-0 animate-spin" />
							) : (
								<CheckSquare className="w-4 h-4 shrink-0" />
							)
						}
					>
						<span>Закрыть наряд</span>
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onPushAllToInvoice}
					data-testid="push-all-to-invoice-btn"
					className="w-full sm:w-auto max-sm:min-h-[44px] bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 font-semibold shadow-xs shrink-0"
					title="Передать все выполненные услуги визита в кассовый счёт для оплаты"
					leftIcon={<Receipt className="w-4 h-4 shrink-0" />}
				>
					<span>
						Внести всё в кассовый счёт{" "}
						{summary.totalRub > 0 ? `(${money(summary.totalRub)})` : ""}
					</span>
				</DenteButton>
			</div>
		</div>
	);
};
