/**
 * apps/web/src/components/sanpin/journalModules/SanPinMobileCyclesCards.tsx
 *
 * Мобильное представление журнала автоклавирования (Apple iOS HIG 390x844).
 * Сенсорный минимум >= 44px, Floating Bottom Bar для закрытия смены.
 * Мандат 8b: строго <= 120 строк.
 */

import React from "react";
import { CheckCircle2, Layers } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../ui/index.js";
import type { SanPinCycleEntry } from "./sanpinJournalTypes";
import { SanPinMobileCycleCard } from "./SanPinMobileCycleCard";

export interface SanPinMobileCyclesCardsProps {
	readonly cycles: readonly SanPinCycleEntry[];
	readonly onAutofillShift?: (() => void) | undefined;
	readonly isAutofilling?: boolean | undefined;
	readonly onQuickBatchNorm?: ((batchSize: number, regime: "134" | "121") => void) | undefined;
	readonly onQuickPsoNorm?: (() => void) | undefined;
}

export const SanPinMobileCyclesCards: React.FC<SanPinMobileCyclesCardsProps> = ({
	cycles,
	onAutofillShift,
	isAutofilling = false,
	onQuickBatchNorm,
}) => {
	return (
		<div className="flex flex-col gap-3 pb-20">
			{cycles.length === 0 ? (
				<DenteEmptyState
					icon={<Layers className="w-10 h-10" />}
					title="Нет циклов за период"
					description="Заполните журнал стерилизации смены по стандартным режимам."
					actionLabel={onAutofillShift ? (isAutofilling ? "Заполнение..." : "Заполнить смену по нормам") : undefined}
					onAction={
						onAutofillShift
							? () => {
									if (isAutofilling) return;
									onAutofillShift();
								}
							: undefined
					}
					actionIcon={<CheckCircle2 className="w-4 h-4" />}
				/>
			) : (
				cycles.map((cyc) => <SanPinMobileCycleCard key={`mob-${cyc.id}`} cyc={cyc} />)
			)}

			{/* Floating Bottom Bar (Apple HIG Natural Thumb Zone, Mandate 8am: 1 Primary CTA) */}
			{onQuickBatchNorm && (
				<div className="fixed bottom-0 left-0 right-0 z-40 p-3 bg-[var(--paper)]/95 backdrop-blur-md border-t border-[var(--line)] shadow-lg flex items-center pb-[max(12px,env(safe-area-inset-bottom))]">
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						fullWidth
						onClick={() => {
							if (isAutofilling) return;
							onQuickBatchNorm(27, "134");
						}}
						loading={isAutofilling}
						leftIcon={<CheckCircle2 className="w-4 h-4" />}
						data-testid="sanpin-mobile-quick-batch-cta"
					>
						{isAutofilling ? "Фиксация смены..." : "Зафиксировать автоклавирование смены"}
					</DenteButton>
				</div>
			)}
		</div>
	);
};

export default SanPinMobileCyclesCards;
