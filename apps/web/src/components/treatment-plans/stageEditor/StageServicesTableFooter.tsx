import React from "react";
import { CreditCard, Play, Plus } from "lucide-react";
import type { TreatmentPlanStage } from "../types";
import { DenteButton } from "../../ui/DenteButton";

export interface StageServicesTableFooterProps {
	readonly stage: TreatmentPlanStage;
	readonly onAddItemToStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onStartStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onPayStage?: ((stage: TreatmentPlanStage) => void) | undefined;
}

export const StageServicesTableFooter: React.FC<StageServicesTableFooterProps> = ({
	stage,
	onAddItemToStage,
	onStartStage,
	onPayStage,
}) => {
	const totalItems = stage.items.reduce((sum, it) => sum + (it.quantity || 1), 0);

	return (
		<div className="stage-table-footer" data-testid="stage-services-table-footer">
			<div className="stage-table-footer-left">
				{onAddItemToStage && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onAddItemToStage(stage)}
						className="stage-footer-add-btn"
						data-testid="stage-footer-add-item-btn"
						leftIcon={<Plus className="w-3.5 h-3.5" />}
					>
						Поиск по каталогу...
					</DenteButton>
				)}
				<span className="stage-footer-items-count">
					Позиций в этапе: <strong>{stage.items.length}</strong> (всего услуг: <strong>{totalItems}</strong>)
				</span>
			</div>

			<div className="stage-table-footer-right">
				<div className="stage-footer-total-wrap">
					<span className="stage-footer-total-label">Стоимость этапа:</span>
					<span className="stage-footer-total-sum dente-money font-sans tabular-nums">
						{(stage.totalRub || 0).toLocaleString("ru-RU")} ₽
					</span>
				</div>

				{onStartStage && stage.status !== "in_progress" && stage.status !== "completed" && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onStartStage(stage)}
						className="stage-footer-start-btn"
						title="Перевести этап в работу"
						data-testid="stage-footer-start-btn"
						leftIcon={<Play className="w-3.5 h-3.5" />}
					>
						Начать
					</DenteButton>
				)}

				{onPayStage && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onPayStage(stage)}
						className="stage-footer-pay-btn !text-[var(--primary-text)] !border-[var(--primary)]/40"
						title="Передать этап в кассу для оплаты"
						data-testid="stage-footer-pay-btn"
						leftIcon={<CreditCard className="w-3.5 h-3.5" />}
					>
						Оплатить этап
					</DenteButton>
				)}
			</div>
		</div>
	);
};
