import { RotateCcw, Scan, Sliders } from "lucide-react";
import React from "react";
import { CANONICAL_CBCT_SETTINGS } from "../../radiology/cbctLutMath";
import { DenteButton } from "../../ui";

interface DoctorCbctCardHeaderProps {
	isCanonical: boolean;
	onReset: () => void;
	onOpenTuner: () => void;
}

export function DoctorCbctCardHeader({
	isCanonical,
	onReset,
	onOpenTuner,
}: DoctorCbctCardHeaderProps) {
	return (
		<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
			<div className="flex items-center gap-2.5 min-w-0 flex-1">
				<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
					<Scan size={18} className="text-current shrink-0" aria-hidden="true" />
				</div>
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<h4 className="m-0 text-sm font-bold text-[var(--ink)]">
							Параметры КЛКТ по умолчанию
						</h4>
						{isCanonical ? (
							<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] whitespace-nowrap">
								{`Стандарт (${CANONICAL_CBCT_SETTINGS.windowWidth}/${CANONICAL_CBCT_SETTINGS.windowLevel})`}
							</span>
						) : (
							<span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)] whitespace-nowrap">
								Личный профиль
							</span>
						)}
					</div>
					<p className="m-0 text-xs text-[var(--muted)]">
						Базовый контраст, гамма-кривая, толщина срезов и метод интерполяции при открытии КЛКТ пациента
					</p>
				</div>
			</div>

			<div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
				{!isCanonical && (
					<DenteButton
						variant="secondary"
						onClick={onReset}
						className="h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] px-3 rounded-xl text-xs font-semibold gap-1.5 shrink-0 whitespace-nowrap"
						title="Сбросить все параметры к стандарту"
						leftIcon={<RotateCcw size={13} className="text-current shrink-0" />}
					>
						<span>Сбросить</span>
					</DenteButton>
				)}

				<DenteButton
					variant="secondary"
					onClick={onOpenTuner}
					className="h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px] px-3.5 rounded-xl text-xs font-bold shadow-xs gap-1.5 shrink-0 whitespace-nowrap"
					data-testid="button-open-cbct-tuner"
					leftIcon={<Sliders size={14} className="text-current shrink-0" />}
				>
					<span>Настроить</span>
				</DenteButton>
			</div>
		</div>
	);
}
