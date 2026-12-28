import React from "react";
import { DenteButton } from "../../../ui";

type WeekdayOption = { value: number; label: string };

interface ClinicWorkingDaysBlockProps {
	currentDays: number[];
	typedWeekdayOptions: WeekdayOption[];
	onToggleDay: (day: number) => void;
	onApplyPreset: (days: number[], label: string) => void;
}

export function ClinicWorkingDaysBlock({
	currentDays,
	typedWeekdayOptions,
	onToggleDay,
	onApplyPreset,
}: ClinicWorkingDaysBlockProps) {
	return (
		<div className="space-y-2">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--ink-muted)]">
					Рабочие дни недели:
				</span>
				<div className="flex items-center gap-1.5 flex-wrap">
					<span className="text-[11px] text-[var(--ink-muted)]">Быстрый выбор:</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset([1, 2, 3, 4, 5], "Пн–Пт")}
					>
						Пн–Пт
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset([1, 2, 3, 4, 5, 6], "Пн–Сб")}
					>
						Пн–Сб
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onApplyPreset([1, 2, 3, 4, 5, 6, 7], "Без выходных")}
					>
						Все 7 дней
					</DenteButton>
				</div>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Рабочие дни клиники">
				{typedWeekdayOptions.map((day) => {
					const isActive = currentDays.includes(day.value);
					return (
						<DenteButton
							key={day.value}
							type="button"
							size="sm"
							variant="secondary"
							onClick={() => onToggleDay(day.value)}
							aria-pressed={isActive}
							className={`min-w-[46px] max-md:min-w-[46px] !px-2 text-xs font-bold ${isActive ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] hover:bg-[var(--primary-soft)]" : "text-[var(--ink-muted)]"}`}
						>
							{day.label}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
