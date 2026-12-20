/**
 * apps/web/src/components/sanpin/journalModules/SanPinJournalBatchButtons.tsx
 * 1-кликовый запуск цикла автоклавирования смены по стандарту DENTE CRM.
 * Мандаты 8am (ровно 1 Primary CTA), 8e (автономия), 8n (пакетная обработка), 8b (<= 120 строк).
 */

import React from "react";
import { DEFAULT_CLINIC_TIMEZONE, getClinicWallClockParts, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { CheckCircle2, Loader2 } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface SanPinJournalBatchButtonsProps {
	readonly isAutofilling: boolean;
	readonly onQuickBatchNorm?: ((batchSize: number, regime: "134" | "121", cycleName?: string) => void) | undefined;
	readonly onQuickPsoNorm?: (() => void) | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
}

export function SanPinJournalBatchButtons({
	isAutofilling,
	onQuickBatchNorm,
	onQuickPsoNorm,
	clinicTimezone,
	referenceDate,
}: SanPinJournalBatchButtonsProps) {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const currentHour = getClinicWallClockParts(referenceDate ?? new Date(), resolvedTz).hour;
	const defaultCycle = currentHour < 12 ? "Утренний цикл" : currentHour < 17 ? "Дневной цикл" : "Вечерний цикл";

	return (
		<div className="flex items-center gap-2 flex-wrap shrink-0">
			{onQuickBatchNorm && (
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => {
						if (isAutofilling) return;
						onQuickBatchNorm(27, "134", `Автоклав №1 — ${defaultCycle} (134°C)`);
						if (onQuickPsoNorm) onQuickPsoNorm();
					}}
					loading={isAutofilling}
					leftIcon={
						isAutofilling
							? <Loader2 className="w-4 h-4 animate-spin text-[var(--primary)]" />
							: <CheckCircle2 className="w-4 h-4 text-[var(--primary)]" />
					}
					className="shrink-0"
					title="Пакетное автоклавирование смены: 134°C, 2.1 бар, 5 мин, азопирам норма, автоматическое списание расходников со склада"
					aria-label="Зафиксировать цикл автоклавирования смены (134°C)"
					data-testid="quick-shift-batch-btn"
				>
					{isAutofilling ? "Фиксация смены..." : "Зафиксировать автоклавирование смены"}
				</DenteButton>
			)}
		</div>
	);
}

export default SanPinJournalBatchButtons;
