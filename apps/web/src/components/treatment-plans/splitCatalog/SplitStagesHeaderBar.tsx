import React from "react";
import { Bot, Percent, Plus } from "lucide-react";
import { romanizeStageNumber } from "../types";
import type { SplitStagesHeaderBarProps } from "./splitCatalogTypes";
import { DenteButton } from "../../ui/DenteButton";

export const SplitStagesHeaderBar: React.FC<SplitStagesHeaderBarProps> = ({
	stages,
	activeStageNumber,
	onSelectActiveStage,
	onOpenCreateStageModal,
	onApplyDoctorDiscount,
	onExecuteCopilot,
	isCopilotExecuting = false,
	totalPlanRub,
}) => {
	return (
		<div className="split-stages-header-bar" data-testid="split-stages-header-bar">
			<div className="split-stages-tabs" role="tablist" aria-label="Этапы плана лечения">
				{stages.map((st) => {
					const isActive = st.stageNumber === activeStageNumber;
					return (
						<DenteButton
							key={st.stageNumber}
							variant="secondary"
							size="sm"
							onClick={() => onSelectActiveStage(st.stageNumber)}
							className={`split-stage-tab-btn ${isActive ? "active !bg-[var(--primary-soft)] !text-[var(--primary-text)] !border-[var(--primary)]" : ""}`}
							data-testid={`split-stage-tab-${st.stageNumber}`}
						>
							<span className="split-stage-tab-num">{romanizeStageNumber(st.stageNumber)}</span>
							<span className="split-stage-tab-title">{st.title}</span>
							<span className="split-stage-tab-sum dente-money font-sans tabular-nums">
								{(st.totalRub || 0).toLocaleString("ru-RU")} ₽
							</span>
						</DenteButton>
					);
				})}
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenCreateStageModal}
					className="split-add-stage-btn"
					data-testid="split-create-stage-btn"
					title="Создать новый этап плана"
					leftIcon={<Plus className="w-3.5 h-3.5" />}
				>
					Этап
				</DenteButton>
			</div>

			<div className="split-stages-actions">
				{onExecuteCopilot && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => {
							if (isCopilotExecuting) return;
							onExecuteCopilot();
						}}
						aria-busy={isCopilotExecuting}
						className="split-copilot-btn"
						data-testid="split-copilot-btn"
						title="ИИ-ассистент сформирует оптимальные этапы по клиническим протоколам СтАР"
						leftIcon={<Bot className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						{isCopilotExecuting ? "Генерация..." : "Заполнить с ИИ"}
					</DenteButton>
				)}

				{onApplyDoctorDiscount && (
					<div className="split-discount-group">
						<Percent size={12} className="split-discount-icon" />
						{[0, 5, 10, 15, 20, 50, 100].map((pct) => (
							<DenteButton
								key={pct}
								variant="ghost"
								size="sm"
								onClick={() => onApplyDoctorDiscount(pct)}
								className="split-discount-chip !h-6 !px-1.5 text-xs"
								title={`Скидка врача ${pct}%${pct === 100 ? " (Гарантийный случай)" : ""}`}
								data-testid={`split-discount-${pct}`}
							>
								{pct}%
							</DenteButton>
						))}
					</div>
				)}

				<div className="split-stages-total-plan dente-money font-sans tabular-nums">
					<span className="split-total-label">Весь план:</span>
					<span className="split-total-value font-bold">{totalPlanRub.toLocaleString("ru-RU")} ₽</span>
				</div>
			</div>
		</div>
	);
};
