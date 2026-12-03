import { Calculator, FileText, FlaskConical } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui";

export interface ClinicalPlanningButtonsProps {
	readonly onOneClickLabOrder?: ((teeth: number[]) => void) | undefined;
	readonly selectedTeeth?: number[] | undefined;
	readonly setIsPlanWizardOpen: (open: boolean) => void;
	readonly onToggleEstimator?: (() => void) | undefined;
	readonly isEstimatorOpen?: boolean | undefined;
	readonly onCloseMenu: () => void;
}

export const ClinicalPlanningButtons: React.FC<
	ClinicalPlanningButtonsProps
> = ({
	onOneClickLabOrder,
	selectedTeeth,
	setIsPlanWizardOpen,
	onToggleEstimator,
	isEstimatorOpen,
	onCloseMenu,
}) => {
	const itemCls =
		"!h-auto min-h-[44px] sm:min-h-[38px] !w-full !justify-start !text-left !whitespace-normal !px-2.5 !py-1.5";

	return (
		<>
			{onOneClickLabOrder && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onOneClickLabOrder(
							selectedTeeth && selectedTeeth.length > 0 ? selectedTeeth : [],
						);
						onCloseMenu();
					}}
					className={itemCls}
					title="Оформить наряд в ЗТЛ"
					data-testid="selected-teeth-lab-order-btn"
					leftIcon={<FlaskConical className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
				>
					<div className="flex flex-col min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink)]">
							Наряд в ЗТЛ{" "}
							{selectedTeeth && selectedTeeth.length > 0
								? `(${selectedTeeth.length})`
								: ""}
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
							Ордер для зуботехнической лаборатории
						</span>
					</div>
				</DenteButton>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					setIsPlanWizardOpen(true);
					onCloseMenu();
				}}
				className={itemCls}
				title="Сформировать черновой план лечения по МКБ-10"
				data-testid="more-menu-plan-from-pathologies"
				leftIcon={<FileText className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
			>
				<div className="flex flex-col min-w-0">
					<span className="font-bold text-xs leading-tight text-[var(--ink)]">
						План лечения из патологий
					</span>
					<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
						Автогенерация сметы по МКБ-10
					</span>
				</div>
			</DenteButton>

			{onToggleEstimator && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						onToggleEstimator();
						onCloseMenu();
					}}
					className={`${itemCls} ${isEstimatorOpen ? "!bg-[var(--teal-surface)] !border-[var(--primary)]/40" : ""}`}
					title="Смета плана лечения"
					data-testid="btn-toggle-treatment-estimator"
					leftIcon={<Calculator className="w-4 h-4 text-[var(--primary-text,var(--primary))] shrink-0" />}
				>
					<div className="flex flex-col min-w-0">
						<span className="font-bold text-xs leading-tight text-[var(--ink)]">
							Смета плана лечения
						</span>
						<span className="text-[11px] font-normal text-[var(--ink-muted)] truncate">
							Калькулятор этапов с точным расчётом
						</span>
					</div>
				</DenteButton>
			)}
		</>
	);
};
