import React from "react";
import { CalendarCheck2, HeartHandshake, Receipt, Sparkles } from "lucide-react";
import { DenteButton, DenteMoney } from "../../components/ui";

export interface RevenueKpiStripProps {
	readonly earnedNetKopecks: number;
	readonly paidReceiptsCount: number;
	readonly potentialInWorkKopecks: number;
	readonly filledGapsCount: number;
	readonly filledGapsKopecks: number;
	readonly averageNpsRating: number | null;
	readonly negativeInterceptedCount: number;
	readonly onOpenReceiptsModal: () => void;
}

export const RevenueKpiStrip: React.FC<RevenueKpiStripProps> = ({
	earnedNetKopecks,
	paidReceiptsCount,
	potentialInWorkKopecks,
	filledGapsCount,
	filledGapsKopecks,
	averageNpsRating,
	negativeInterceptedCount,
	onOpenReceiptsModal,
}) => {
	return (
		<section
			aria-label="Ключевые показатели автопилота выручки"
			className="dente-autopilot-kpi-grid"
			data-testid="revenue-kpi-strip"
		>
			<div className="dente-autopilot-kpi-card" data-testid="kpi-earned-cash">
				<div className="flex items-center justify-between gap-2">
					<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5">
						<Receipt className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>В кассе</span>
					</span>
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={onOpenReceiptsModal}
						data-testid="open-attributed-receipts-btn"
						className="text-[var(--primary-text)] px-2"
					>
						Чеки ({paidReceiptsCount})
					</DenteButton>
				</div>
				<DenteMoney
					kopecks={earnedNetKopecks}
					size="hero"
					align="left"
					emphasize={earnedNetKopecks > 0 ? "positive" : "default"}
					className="!text-2xl sm:!text-[26px]"
				/>
				<span className="text-xs text-[var(--ink-muted)]">
					Фактические оплаты за вычетом возвратов
				</span>
			</div>

			<div className="dente-autopilot-kpi-card" data-testid="kpi-potential-in-work">
				<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5">
					<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>Потенциал в работе</span>
				</span>
				<DenteMoney
					kopecks={potentialInWorkKopecks}
					size="hero"
					align="left"
					emphasize="default"
					className="!text-2xl sm:!text-[26px]"
				/>
				<span className="text-xs text-[var(--ink-muted)]">
					Оценка открытых окон и звонков (отдельно от кассы)
				</span>
			</div>

			<div className="dente-autopilot-kpi-card" data-testid="kpi-filled-gaps">
				<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5">
					<CalendarCheck2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>Закрыто окон отмен</span>
				</span>
				<div className="flex items-baseline gap-2 flex-wrap">
					<span className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-[var(--ink)] leading-tight">
						{filledGapsCount} окон
					</span>
					<span className="text-[var(--ink-muted)]" aria-hidden="true">·</span>
					<DenteMoney
						kopecks={filledGapsKopecks}
						size="md"
						align="left"
						emphasize={filledGapsKopecks > 0 ? "positive" : "muted"}
					/>
				</div>
				<span className="text-xs text-[var(--ink-muted)]">
					Занято пациентами из листа ожидания
				</span>
			</div>

			<div className="dente-autopilot-kpi-card" data-testid="kpi-care-index">
				<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5">
					<HeartHandshake className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					<span>Индекс заботы</span>
				</span>
				<div className="flex items-baseline gap-2.5 flex-wrap">
					<span className="text-2xl sm:text-[26px] font-bold font-mono tabular-nums text-[var(--ink)] leading-tight">
						{averageNpsRating !== null ? `${averageNpsRating} / 5` : "—"}
					</span>
					<span className="text-xs text-[var(--ink-muted)]">
						Перехвачено 1–3★: {negativeInterceptedCount}
					</span>
				</div>
				<span className="text-xs text-[var(--ink-muted)]">
					Негатив решается внутри клиники до публикаций
				</span>
			</div>
		</section>
	);
};
