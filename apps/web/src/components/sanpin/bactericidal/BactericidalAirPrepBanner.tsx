import React from "react";
import { Moon, Sun } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard } from "../../ui/index.js";

interface BactericidalAirPrepBannerProps {
	submitting: boolean;
	onOpenMorningShift: () => void;
	onCloseEveningShift: () => void;
}

export function BactericidalAirPrepBanner({
	submitting,
	onOpenMorningShift,
	onCloseEveningShift,
}: BactericidalAirPrepBannerProps) {
	return (
		<DenteCard
			padding="md"
			className="mt-2 mb-3 border-[var(--primary)] bg-[var(--primary)]/5 flex items-center justify-between gap-4 flex-wrap"
		>
			<div className="flex-1 min-w-[260px] space-y-1">
				<div className="flex items-center gap-2 flex-wrap">
					<DenteBadge tone="accent">Чистый воздух</DenteBadge>
					<span className="text-xs font-semibold text-[var(--ink)]">
						Подготовка воздуха перед началом рабочей смены
					</span>
				</div>
				<h3 className="m-0 text-base font-semibold text-[var(--ink)]">
					Дезинфекция воздуха кабинетов и учёт наработки ламп
				</h3>
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Автоматическая фиксация утреннего обеззараживания и закрытия смены по санитарному регламенту.
				</p>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onOpenMorningShift}
					loading={submitting}
					leftIcon={<Sun className="w-4 h-4" />}
					data-testid="bactericidal-open-morning-shift-btn"
					title="Открыть утреннюю смену: зафиксировать предсменное обеззараживание воздуха для всех аппаратов"
				>
					Открыть утреннюю смену (кварцевание 30 мин)
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onCloseEveningShift}
					loading={submitting}
					leftIcon={<Moon className="w-4 h-4" />}
					data-testid="bactericidal-close-evening-shift-btn"
					title="Закрыть вечернюю смену: фиксирует дневную смену 6 ч и заключительное обеззараживание воздуха 30 мин"
				>
					Закрыть вечернюю смену
				</DenteButton>
			</div>
		</DenteCard>
	);
}
