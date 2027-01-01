/**
 * @dental/web/components/hygiene/HygieneStudioFooter.tsx
 *
 * Нижний плавающий тулбар действий Студии гигиены.
 * Мандаты: 8b (<=300 строк), 8am (Ровно 1 Primary CTA), 8ze (Apple HIG).
 */

import React from "react";
import { Check } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";

export interface HygieneStudioFooterProps {
	readonly onClose: () => void;
	readonly handlePrint: () => void;
	readonly handleCopyMemo: () => void;
	readonly handleCommit: () => void;
	readonly isSubmitting: boolean;
}

export const HygieneStudioFooter: React.FC<HygieneStudioFooterProps> = ({
	onClose,
	handlePrint,
	handleCopyMemo,
	handleCommit,
	isSubmitting,
}) => {
	return (
		<div className="w-full flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
			<div className="grid grid-cols-2 sm:flex sm:items-center gap-2 order-2 sm:order-1 w-full sm:w-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="hygiene-print-memo-btn"
					onClick={handlePrint}
					className="w-full sm:w-auto min-w-0 max-md:[&.dente-ui-btn]:px-2.5 sm:px-3.5 rounded-xl sm:rounded-lg max-md:[&.dente-ui-btn]:text-xs sm:text-sm min-h-[44px] sm:min-h-[36px] whitespace-nowrap shadow-xs"
				>
					Печать памятки
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="hygiene-copy-memo-btn"
					onClick={handleCopyMemo}
					className="w-full sm:w-auto min-w-0 max-md:[&.dente-ui-btn]:px-2.5 sm:px-3.5 rounded-xl sm:rounded-lg max-md:[&.dente-ui-btn]:text-xs sm:text-sm min-h-[44px] sm:min-h-[36px] whitespace-nowrap shadow-xs"
				>
					Копировать текст
				</DenteButton>
			</div>

			<div className="flex flex-row items-center gap-2 order-1 sm:order-2 w-full sm:w-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onClose}
					className="shrink-0 max-md:[&.dente-ui-btn]:px-3.5 sm:px-4 rounded-xl sm:rounded-lg max-md:[&.dente-ui-btn]:text-sm sm:text-sm min-h-[44px] sm:min-h-[36px] shadow-xs"
				>
					Отмена
				</DenteButton>

				{/* Primary CTA (Exactly ONE, color var(--primary), NEVER disabled) */}
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					data-testid="hygiene-commit-protocol-btn"
					onClick={handleCommit}
					leftIcon={!isSubmitting ? <Check className="w-4 h-4 shrink-0" aria-hidden="true" /> : undefined}
					className="flex-1 sm:flex-initial sm:w-auto px-4 sm:px-5 py-2 text-sm font-semibold rounded-xl sm:rounded-lg shadow-sm min-h-[44px]"
				>
					{isSubmitting ? "Сохраняем" : "Сохранить протокол"}
				</DenteButton>
			</div>
		</div>
	);
};

HygieneStudioFooter.displayName = "HygieneStudioFooter";
