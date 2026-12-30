import { Flame, Plus } from "lucide-react";
import React from "react";
import { DenteButton, DenteCard } from "../../ui/index.js";

export interface SterilizerRegimeBannerProps {
	readonly loggingCycle: boolean;
	readonly onQuickLogCycle: () => void;
}

export function SterilizerRegimeBanner({
	loggingCycle,
	onQuickLogCycle,
}: SterilizerRegimeBannerProps) {
	return (
		<DenteCard padding="sm" className="bg-[var(--paper-soft)] flex items-center justify-between gap-2 flex-wrap">
			<div className="flex items-center gap-2">
				<div className="w-8 h-8 rounded-md bg-[var(--teal-surface)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
					<Flame size={16} />
				</div>
				<div>
					<span className="text-xs font-semibold text-[var(--ink)] block">
						Стандартные режимы стерилизации (Класс B: 134°C и 121°C)
					</span>
					<span className="text-[11px] text-[var(--ink-muted)]">
						Основной режим: 134°C / 2.1 бар / 5 мин. Щадящий режим: 121°C / 1.1 бар / 20 мин.
					</span>
				</div>
			</div>

			<DenteButton
				type="button"
				variant="primary"
				size="sm"
				onClick={onQuickLogCycle}
				loading={loggingCycle}
				leftIcon={<Plus className="w-3.5 h-3.5" />}
				title="Фиксация цикла стерилизации"
			>
				Зафиксировать цикл 134°C (5 мин)
			</DenteButton>
		</DenteCard>
	);
}
