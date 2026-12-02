import React from "react";
import { Sparkles } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard } from "../../ui/index.js";

interface BactericidalZeroSetupBannerProps {
	submitting: boolean;
	onProvisionCanonicalEquipment: () => void;
}

export function BactericidalZeroSetupBanner({
	submitting,
	onProvisionCanonicalEquipment,
}: BactericidalZeroSetupBannerProps) {
	return (
		<DenteCard
			padding="md"
			className="sanpin-zero-setup-banner mt-3 mb-3 border-2 border-dashed border-[var(--primary)] bg-[var(--primary)]/5 flex items-center justify-between gap-4 flex-wrap"
			data-testid="bactericidal-zero-setup-banner"
		>
			<div className="flex-1 min-w-[260px] space-y-1">
				<div className="flex items-center gap-2 flex-wrap">
					<DenteBadge tone="accent">Чистый воздух • Быстрый старт</DenteBadge>
					<span className="text-xs font-semibold text-[var(--ink)]">
						Настройка для малых клиник и частных кабинетов
					</span>
				</div>
				<div className="font-semibold text-sm text-[var(--ink)]">
					Парк бактерицидных установок пуст
				</div>
				<p className="m-0 text-xs text-[var(--ink-muted)]">
					Подключите стандартный закрытый рециркулятор (45 м³) для Кабинета №1 по типовому паспорту без ручного ввода счётчиков.
				</p>
			</div>
			<DenteButton
				type="button"
				variant="primary"
				size="md"
				onClick={onProvisionCanonicalEquipment}
				loading={submitting}
				leftIcon={<Sparkles className="w-4 h-4" />}
				data-testid="bactericidal-zero-setup-provision-btn"
				title="Подключить типовой рециркулятор для Кабинета терапевтической стоматологии №1 (V=45 м³, ресурс ламп 8000 ч)"
			>
				Подключить типовой рециркулятор (Кабинет №1)
			</DenteButton>
		</DenteCard>
	);
}
