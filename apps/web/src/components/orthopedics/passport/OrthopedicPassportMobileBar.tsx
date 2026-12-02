import React from "react";
import { Printer, Copy } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";

export interface OrthopedicPassportMobileBarProps {
	readonly onCopyText: () => void;
	readonly onPrint: () => void;
	readonly onClose: () => void;
}

export function OrthopedicPassportMobileBar({
	onCopyText,
	onPrint,
	onClose,
}: OrthopedicPassportMobileBarProps) {
	return (
		<div className="sm:hidden p-3 border-t border-[var(--line)] bg-[var(--paper)]/95 backdrop-blur-md flex items-center gap-2 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] no-print shrink-0">
			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={onCopyText}
				leftIcon={<Copy size={16} className="shrink-0 text-[var(--primary)]" />}
				className="min-h-[44px] h-11 px-3.5 rounded-xl text-sm font-medium active:scale-95"
			>
				Копия
			</DenteButton>

			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				onClick={onPrint}
				leftIcon={<Printer size={16} className="shrink-0" />}
				className="min-h-[44px] h-11 flex-1 rounded-xl text-sm font-medium shadow-sm active:scale-95"
			>
				Распечатать паспорт (А4)
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={onClose}
				className="min-h-[44px] h-11 px-3.5 rounded-xl text-sm font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] active:scale-95"
			>
				Закрыть
			</DenteButton>
		</div>
	);
}
