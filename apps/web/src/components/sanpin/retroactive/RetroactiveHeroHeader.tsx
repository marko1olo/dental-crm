import React from "react";
import { CheckCircle2, FileCheck } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui/index.js";

export interface RetroactiveHeroHeaderProps {
	readonly onRecordDayCycle?: (() => void) | undefined;
	readonly isLoggingDayCycle?: boolean | undefined;
}

export function RetroactiveHeroHeader({
	onRecordDayCycle,
	isLoggingDayCycle = false,
}: RetroactiveHeroHeaderProps) {
	return (
		<div className="flex justify-between items-start flex-wrap gap-3">
			<div>
				<h2 className="m-0 text-lg font-semibold flex items-center gap-2 text-[var(--ink)]">
					<FileCheck size={22} className="text-[var(--primary)] shrink-0" />
					<span>Пакетное заполнение журналов стерилизации за период</span>
				</h2>
				<div className="text-sm text-[var(--ink-muted)] mt-1">
					Моментальное оформление журналов автоклавирования, предстерилизационной очистки, бактерицидных ламп, уборок, медотходов и готовности кабинетов.
				</div>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				{onRecordDayCycle && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onRecordDayCycle}
						loading={isLoggingDayCycle}
						leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--primary)]" />}
						data-testid="record-day-autoclave-cycle-hero-btn"
						title="Фиксация дневного цикла: автоклав B-класса, 134°C, 2.1 бар, 5 мин, индикаторы 5 класса норма, списание крафт-пакетов со склада"
					>
						{isLoggingDayCycle ? "Фиксация цикла..." : "Зафиксировать дневной цикл автоклавирования"}
					</DenteButton>
				)}
				<DenteBadge tone="success" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>
					100% Норма Роспотребнадзора
				</DenteBadge>
			</div>
		</div>
	);
}
