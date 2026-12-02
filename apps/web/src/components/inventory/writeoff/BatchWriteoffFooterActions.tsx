/**
 * apps/web/src/components/inventory/writeoff/BatchWriteoffFooterActions.tsx
 *
 * Нижняя панель подтверждения с ровно 1 Primary CTA кнопкой и печатью акта.
 */

import React from "react";
import { Printer, Zap } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface BatchWriteoffFooterActionsProps {
	readonly isSubmitting: boolean;
	readonly onPrintAct: () => void;
	readonly onCancel: () => void;
	readonly onConfirm: () => void;
	readonly confirmTestId?: string | undefined;
	readonly confirmLabel?: string | undefined;
}

export const BatchWriteoffFooterActions: React.FC<BatchWriteoffFooterActionsProps> = ({
	isSubmitting,
	onPrintAct,
	onCancel,
	onConfirm,
	confirmTestId,
	confirmLabel,
}) => {
	return (
		<div className="p-3 sm:p-4 border-t border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 shrink-0">
			<div className="flex items-center gap-2">
				<DenteButton
					variant="secondary"
					size="md"
					leftIcon={<Printer strokeWidth={1.75} />}
					onClick={onPrintAct}
					title="Печать акта списания материалов"
					className="w-full sm:w-auto"
				>
					Печать: Акт списания материалов
				</DenteButton>
			</div>

			<div className="flex items-center gap-2.5 justify-end shrink-0 w-full sm:w-auto">
				<DenteButton variant="secondary" size="md" onClick={onCancel}>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					loading={isSubmitting}
					leftIcon={<Zap strokeWidth={1.75} />}
					onClick={() => {
						if (!isSubmitting) {
							onConfirm();
						}
					}}
					className="btn-confirm-shift-batch-deduction btn-confirm-deduction batch-writeoff-submit-button flex-1 sm:flex-none"
					data-testid={confirmTestId || "batch-writeoff-submit-button"}
					data-cy="btn-confirm-deduction"
				>
					{isSubmitting ? "Списание расходников..." : confirmLabel || "Списать расходники смены"}
				</DenteButton>
			</div>
		</div>
	);
};
