import { Sparkles } from "lucide-react";
import type React from "react";
import { DenteButton, DenteCard } from "../../ui/index.js";

export interface MedicalWasteQuickShiftBannerProps {
	readonly onQuickShiftWaste: () => void;
	readonly isSubmittingQuickShift: boolean;
}

export const MedicalWasteQuickShiftBanner: React.FC<MedicalWasteQuickShiftBannerProps> = ({
	onQuickShiftWaste,
	isSubmittingQuickShift,
}) => {
	return (
		<DenteCard
			padding="sm"
			className="flex flex-col gap-2 bg-[var(--primary)]/5 border-[var(--primary)]"
		>
			<div className="flex justify-between items-center flex-wrap gap-3">
				<div>
					<div className="flex items-center gap-1.5 font-semibold text-sm text-[var(--ink)]">
						<Sparkles size={16} className="text-[var(--primary)] shrink-0" />
						<span>Экспресс-учёт отходов смены</span>
					</div>
					<div className="text-xs text-[var(--ink-muted)] mt-0.5">
						Автоматическая регистрация отходов смены: Класс Б (жёлтый пакет 10 л / 1.5 кг) и контейнер игл (0.8 кг)
					</div>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onQuickShiftWaste}
					loading={isSubmittingQuickShift}
					leftIcon={<Sparkles className="w-4 h-4 text-[var(--primary)]" />}
					title="Зарегистрировать отходы смены (Класс Б, 1 желтый пакет 10 л / 1.5 кг)"
					data-testid="waste-quick-shift-btn"
				>
					{isSubmittingQuickShift
						? "Оформление смены..."
						: "Зарегистрировать отходы смены"}
				</DenteButton>
			</div>
		</DenteCard>
	);
};
