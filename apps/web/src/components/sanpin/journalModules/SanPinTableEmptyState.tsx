import React from "react";
import { CheckCircle2, Sparkles, Thermometer } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../ui/index.js";

export interface SanPinTableEmptyStateProps {
	readonly onAutofillShift?: (() => void) | undefined;
	readonly isAutofilling?: boolean | undefined;
	readonly onQuickBatchNorm?: ((batchSize: number, regime: "134" | "121", cycleName?: string) => void) | undefined;
}

export const SanPinTableEmptyState: React.FC<SanPinTableEmptyStateProps> = ({
	onAutofillShift,
	isAutofilling = false,
	onQuickBatchNorm,
}) => {
	return (
		<DenteEmptyState
			icon={<Thermometer className="w-10 h-10 text-[var(--primary)]" strokeWidth={1.5} />}
			title="Нет зарегистрированных циклов за выбранный период"
			description="Журнал автоклавирования: нормативный цикл 134°C / 2.15 бар / 5 мин с химическими индикаторами 5 класса, контролем предстерилизационной очистки и автоматическим списанием расходников со склада."
		>
			<div className="flex items-center gap-2.5 flex-wrap justify-center">
				{onQuickBatchNorm && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						loading={isAutofilling}
						onClick={() => {
							if (isAutofilling) return;
							onQuickBatchNorm(27, "134");
						}}
						leftIcon={<CheckCircle2 className="text-[var(--primary)]" strokeWidth={1.75} />}
						data-testid="empty-start-morning-cycle-btn"
					>
						{isAutofilling ? "Запись цикла..." : "Зафиксировать цикл автоклава за смену"}
					</DenteButton>
				)}

				{onAutofillShift && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						loading={isAutofilling}
						onClick={() => {
							if (isAutofilling) return;
							onAutofillShift();
						}}
						leftIcon={<Sparkles strokeWidth={1.75} />}
						data-testid="empty-autofill-shift-btn"
					>
						{isAutofilling ? "Заполнение смены..." : "Автозаполнение смены (134°C / 2.1 бар)"}
					</DenteButton>
				)}
			</div>
		</DenteEmptyState>
	);
};
