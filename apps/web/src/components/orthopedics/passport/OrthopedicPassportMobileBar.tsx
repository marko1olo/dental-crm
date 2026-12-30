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
		<div className="w-full flex items-center justify-between gap-2 no-print">
			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				onClick={onCopyText}
				leftIcon={<Copy size={15} className="shrink-0 text-[var(--primary-text)]" />}
				className="min-h-[44px] sm:min-h-[36px] sm:h-9 px-3.5 rounded-xl sm:rounded-lg text-xs sm:text-sm font-medium active:scale-95"
				data-testid="passport-copy-btn"
			>
				<span className="hidden sm:inline">Скопировать</span>
				<span className="sm:hidden">Копия</span>
			</DenteButton>

			<div className="flex items-center gap-2 flex-1 sm:flex-none justify-end">
				<div className="hidden sm:inline-flex">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						className="min-h-[36px] h-9 px-3.5 rounded-lg text-xs sm:text-sm font-medium active:scale-95"
					>
						Отмена
					</DenteButton>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={onPrint}
					leftIcon={<Printer size={15} className="shrink-0" />}
					className="flex-1 sm:flex-none min-h-[44px] sm:min-h-[36px] sm:h-9 px-4 rounded-xl sm:rounded-lg text-xs sm:text-sm font-semibold shadow-sm active:scale-95"
					data-testid="passport-print-btn"
				>
					Печать (А4)
				</DenteButton>
			</div>
		</div>
	);
}
