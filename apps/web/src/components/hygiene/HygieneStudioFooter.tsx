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
			<div className="flex items-center gap-2 order-2 sm:order-1 w-full sm:w-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="hygiene-print-memo-btn"
					onClick={handlePrint}
					className="flex-1 sm:flex-none px-2 sm:px-3.5 rounded-xl sm:rounded-lg text-xs min-h-[44px] sm:min-h-[36px] whitespace-nowrap shadow-xs"
				>
					<span className="hidden sm:inline">Печать памятки А4</span>
					<span className="sm:hidden">Печать А4</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="hygiene-copy-memo-btn"
					onClick={handleCopyMemo}
					className="flex-1 sm:flex-none px-2 sm:px-3.5 rounded-xl sm:rounded-lg text-xs min-h-[44px] sm:min-h-[36px] whitespace-nowrap shadow-xs"
				>
					<span className="hidden sm:inline">Копировать текст</span>
					<span className="sm:hidden">Копировать</span>
				</DenteButton>
				<div className="flex-1 sm:hidden">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						fullWidth
						onClick={onClose}
						className="px-2 rounded-xl text-xs min-h-[44px] whitespace-nowrap"
					>
						Отмена
					</DenteButton>
				</div>
			</div>

			<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 order-1 sm:order-2 w-full sm:w-auto">
				<div className="hidden sm:inline-flex">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						className="px-4 rounded-lg text-xs min-h-[36px] shadow-xs"
					>
						Отмена
					</DenteButton>
				</div>

				{/* Primary CTA (Exactly ONE, color var(--primary), NEVER disabled, full width on mobile) */}
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					data-testid="hygiene-commit-protocol-btn"
					aria-label={isSubmitting ? "Фиксируем протокол гигиены" : "Зафиксировать протокол гигиены"}
					onClick={handleCommit}
					leftIcon={!isSubmitting ? <Check className="w-4 h-4 shrink-0" aria-hidden="true" /> : undefined}
					className="w-full sm:w-auto px-5 py-2 text-sm font-semibold rounded-xl sm:rounded-lg shadow-sm min-h-[44px]"
				>
					{isSubmitting ? (
						"Фиксируем"
					) : (
						<>
							<span aria-hidden="true" className="hidden sm:inline">Зафиксировать протокол гигиены</span>
							<span aria-hidden="true" className="sm:hidden">Зафиксировать протокол</span>
						</>
					)}
				</DenteButton>
			</div>
		</div>
	);
};

HygieneStudioFooter.displayName = "HygieneStudioFooter";
