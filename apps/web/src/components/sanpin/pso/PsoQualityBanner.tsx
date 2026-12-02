import React from "react";
import { CheckCircle2, FlaskConical, Printer } from "lucide-react";
import { DenteButton, DenteCard } from "../../ui/index.js";

export interface PsoQualityBannerProps {
	readonly submitting: boolean;
	readonly onQuickMarkNorm: () => void;
	readonly onPrintJournal: () => void;
}

export const PsoQualityBanner: React.FC<PsoQualityBannerProps> = ({
	submitting,
	onQuickMarkNorm,
	onPrintJournal,
}) => {
	return (
		<DenteCard
			padding="sm"
			className="pso-banner-responsive flex flex-col sm:flex-row sm:items-center justify-between bg-[var(--paper-soft)] mb-3 gap-3"
		>
			<div className="flex items-center gap-2.5">
				<CheckCircle2 size={18} className="text-[var(--primary)] shrink-0" />
				<div>
					<div className="text-sm font-semibold text-[var(--ink)]">
						Предстерилизационная очистка инструментов
					</div>
					<div className="text-xs text-[var(--ink-muted)]">
						Контроль чистоты инструментов: <strong>Отрицательно, норма 100%</strong> (скрытая кровь и остатки моющих средств отсутствуют)
					</div>
				</div>
			</div>

			<div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onPrintJournal}
					leftIcon={<Printer className="w-4 h-4" />}
					data-testid="pso-print-journal-btn"
					title="Печать журнала проверки качества очистки"
				>
					<span className="hidden sm:inline">Печать журнала</span>
					<span className="sm:hidden">Печать</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onQuickMarkNorm}
					loading={submitting}
					leftIcon={<FlaskConical className="w-4 h-4" />}
					data-testid="pso-quick-mark-shift-btn"
					title="Зафиксировать нормативные результаты проб смены"
				>
					{submitting ? (
						"Фиксация..."
					) : (
						<>
							<span className="hidden sm:inline">Контроль предстерилизационной очистки — норма</span>
							<span className="sm:hidden">Контроль очистки — норма</span>
						</>
					)}
				</DenteButton>
			</div>
		</DenteCard>
	);
};
