import React from "react";
import { Check, Copy, Printer } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../ui";
import type { FiscalReceipt54FzResult } from "../fiscalReceiptEngine.js";

export interface CashReceiptModalFooterProps {
	readonly effectiveReceipt: FiscalReceipt54FzResult;
	readonly isCopied: boolean;
	readonly onPrint: () => void;
	readonly onCopyText: () => void;
	readonly onClose: () => void;
}

export const CashReceiptModalFooter: React.FC<CashReceiptModalFooterProps> = ({
	effectiveReceipt,
	isCopied,
	onPrint,
	onCopyText,
	onClose,
}) => {
	return (
		<div className="flex items-center justify-between px-5 py-3.5 border-t border-[var(--line)] bg-[var(--paper-soft)] shrink-0 gap-3 flex-wrap">
			<div className="text-xs text-[var(--muted)] flex items-center gap-1.5 font-mono">
				<span>Итого:</span>
				<DenteMoney kopecks={rublesToKopecks(effectiveReceipt.totalRub)} size="sm" />
			</div>

			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onClose}
				>
					Закрыть
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onCopyText}
					leftIcon={
						isCopied
							? <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
							: <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
					}
					data-testid="btn-copy-receipt-text"
				>
					<span>{isCopied ? "Скопировано!" : "Скопировать"}</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onPrint}
					leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					data-testid="btn-print-receipt-final"
				>
					<span>Печать</span>
				</DenteButton>
			</div>
		</div>
	);
};
