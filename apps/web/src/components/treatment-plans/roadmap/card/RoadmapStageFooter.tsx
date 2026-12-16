import React from "react";
import { CalendarPlus, CheckCircle2, Receipt } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { formatKopecksPlainGroupedRu } from "../roadmapPriceHelpers.js";
import type { RoadmapStageData } from "../types.js";
import { DenteButton } from "../../../ui/DenteButton";

interface FooterProps {
	readonly stage: RoadmapStageData;
	readonly todayRu?: string | undefined;
	readonly onSendStageToVisit: () => void;
	readonly onSendStageToInvoice: () => void;
	readonly onBookStage: () => void;
}

export const RoadmapStageFooter: React.FC<FooterProps> = ({
	stage,
	todayRu,
	onSendStageToVisit,
	onSendStageToInvoice,
	onBookStage,
}) => {
	const totalKopecks =
		typeof stage.totalKopecks === "number" ? stage.totalKopecks : rublesToKopecks(stage.totalRub || 0);

	return (
		<div className="roadmap-stage-footer">
			<div>
				<div className="roadmap-stage-total-label">Стоимость этапа</div>
				<div className="roadmap-stage-total-sum">{formatKopecksPlainGroupedRu(totalKopecks)} ₽</div>
				{stage.status === "completed" && (
					<div
						className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-0.5"
						data-testid={`stage-remaining-cost-${stage.stageNumber}`}
					>
						Остаток к оплате: 0,00 ₽
					</div>
				)}
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<div className="flex items-center gap-1.5">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onSendStageToVisit}
						className="max-md:min-h-[44px]"
						data-testid={`roadmap-send-to-visit-${stage.stageNumber}`}
						title="Перенести услуги этапа в текущий приём врача"
						leftIcon={<CalendarPlus className="w-3.5 h-3.5 text-[var(--primary)]" />}
					>
						В приём
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onSendStageToInvoice}
						className="max-md:min-h-[44px] !bg-[var(--primary-soft)] !border-[var(--primary)]/40 !text-[var(--primary)]"
						data-testid={`roadmap-send-to-invoice-${stage.stageNumber}`}
						title="Перенести услуги этапа в кассовый счёт на оплату"
						leftIcon={<Receipt className="w-3.5 h-3.5" />}
					>
						В счёт визита
					</DenteButton>
				</div>

				{stage.status === "completed" ? (
					<div
						className="roadmap-stage-completed-badge flex items-center gap-2"
						data-testid={`stage-completed-badge-${stage.stageNumber}`}
					>
						<span
							className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold shadow-xs"
							data-testid={`stage-paid-footer-badge-${stage.stageNumber}`}
						>
							Оплачено 100%
						</span>
						<span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
							<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
							{`Пройден на приеме ${todayRu || new Date().toLocaleDateString("ru-RU")}`}
						</span>
					</div>
				) : (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onBookStage}
						className="roadmap-book-stage-btn max-md:min-h-[44px] !border-[var(--primary)] !text-[var(--primary)]"
						data-testid={`book-stage-btn-${stage.stageNumber}`}
						leftIcon={<CalendarPlus className="w-4 h-4" />}
					>
						Записаться на этот этап
					</DenteButton>
				)}
			</div>
		</div>
	);
};
