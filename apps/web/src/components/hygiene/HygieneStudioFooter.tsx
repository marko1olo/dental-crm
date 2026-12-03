/**
 * @dental/web/components/hygiene/HygieneStudioFooter.tsx
 *
 * Нижний плавающий тулбар действий Студии гигиены.
 * Мандаты: 8b (<=300 строк), 8am (Ровно 1 Primary CTA), 8ze (Apple HIG).
 */

import React from "react";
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
		<div className="p-2.5 sm:p-4 border-t border-[var(--line)] bg-[var(--paper)] shrink-0 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-1.5 sm:gap-2.5 pb-[max(10px,env(safe-area-inset-bottom))]">
			<div className="flex items-center gap-2 order-2 sm:order-1 w-full sm:w-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="hygiene-print-memo-btn"
					onClick={handlePrint}
					className="flex-1 sm:flex-none px-3.5 rounded-lg text-xs bg-[var(--paper-soft)] hover:bg-[var(--paper)] min-h-[44px] shadow-xs"
				>
					Печать памятки А4
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					data-testid="hygiene-copy-memo-btn"
					onClick={handleCopyMemo}
					className="!hidden sm:!inline-flex px-3.5 rounded-lg text-xs bg-[var(--paper-soft)] hover:bg-[var(--paper)] min-h-[44px] shadow-xs"
				>
					Копировать текст
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={onClose}
					className="flex-1 sm:!hidden px-3.5 rounded-lg text-xs border border-[var(--line)] min-h-[44px]"
				>
					Отмена
				</DenteButton>
			</div>

			<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 order-1 sm:order-2 w-full sm:w-auto">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onClose}
					className="!hidden sm:!inline-flex px-4 rounded-lg text-xs min-h-[44px] shadow-xs"
				>
					Отмена
				</DenteButton>

				{/* Primary CTA (Exactly ONE, color #0d9488, NEVER disabled, full width on mobile) */}
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					data-testid="hygiene-commit-protocol-btn"
					onClick={handleCommit}
					className="w-full sm:w-auto px-5 py-2 text-sm font-semibold rounded-xl sm:rounded-lg shadow-sm min-h-[44px]"
				>
					{isSubmitting ? (
						"Фиксация..."
					) : (
						<>
							<span className="hidden sm:inline">✓ Зафиксировать протокол гигиены</span>
							<span className="sm:hidden">✓ Зафиксировать протокол</span>
						</>
					)}
				</DenteButton>
			</div>
		</div>
	);
};

HygieneStudioFooter.displayName = "HygieneStudioFooter";
