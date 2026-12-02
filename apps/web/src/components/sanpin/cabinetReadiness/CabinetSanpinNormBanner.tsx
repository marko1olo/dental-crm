import { AlertCircle, Check, CheckCircle2, ShieldCheck } from "lucide-react";
import React from "react";
import { DenteBadge, DenteButton } from "../../ui/index.js";

interface CabinetSanpinNormBannerProps {
	allItemsReady: boolean;
	onQuickFillAllReady: () => void;
}

export function CabinetSanpinNormBanner({ allItemsReady, onQuickFillAllReady }: CabinetSanpinNormBannerProps) {
	return (
		<div className="flex items-start justify-between gap-4 flex-wrap mb-3">
			<div>
				<div className="flex items-center gap-2 flex-wrap">
					<h3 className="text-base font-semibold m-0 text-[var(--ink)] flex items-center gap-2">
						<ShieldCheck size={20} className="text-[var(--primary)]" />
						<span>Автоматический санитарный контроль готовности кабинета</span>
					</h3>
					<DenteBadge
						tone={allItemsReady ? "success" : "warning"}
						icon={allItemsReady ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
					>
						{allItemsReady ? "Норма по умолчанию" : "Имеются исключения"}
					</DenteBadge>
				</div>
				<p className="mt-1 mb-0 text-xs text-[var(--ink-muted)] leading-relaxed">
					Фоновый расчёт нормативов без рутинного ввода. Журналы дезинфекции и стерилизации формируются автоматически.
				</p>
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onQuickFillAllReady}
				leftIcon={<Check className="w-4 h-4 text-[var(--primary)]" />}
				title="Подтвердить соблюдение санитарных нормативов для текущего кабинета"
			>
				Физиологическая норма
			</DenteButton>
		</div>
	);
}
