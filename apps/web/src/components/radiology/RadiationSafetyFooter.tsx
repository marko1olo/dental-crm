import type React from "react";
import { DenteButton } from "../ui";

export const RadiationSafetyFooter: React.FC<{ onClose: () => void }> = ({
	onClose,
}) => {
	return (
		<div className="px-5 py-3 border-t border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between text-xs text-[var(--muted)] shrink-0">
			<span>
				Фоновый расчет по стандарту радиационной безопасности. Запись в
				медицинскую карту вносится автоматически.
			</span>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onClose}
				className="px-4 font-semibold"
			>
				Закрыть
			</DenteButton>
		</div>
	);
};
