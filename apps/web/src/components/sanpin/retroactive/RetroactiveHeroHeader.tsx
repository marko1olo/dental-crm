import React from "react";
import { CheckCircle2, FileCheck } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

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
					<FileCheck size={22} className="text-[var(--primary-text)] shrink-0" />
					<span>Журналы стерилизации за период</span>
				</h2>
				<div className="text-sm text-[var(--ink-muted)] mt-1">
					Выберите даты, кабинеты и автоклав — заполним журналы смены сразу.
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
						leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--primary-text)]" />}
						data-testid="record-day-autoclave-cycle-hero-btn"
						title="Записать дневной цикл автоклава B-класса (134 °C, 2,1 бар, 5 мин) и сохранить партию в журнале"
					>
						{isLoggingDayCycle ? "Сохраняем цикл" : "Зафиксировать цикл смены"}
					</DenteButton>
				)}
			</div>
		</div>
	);
}
