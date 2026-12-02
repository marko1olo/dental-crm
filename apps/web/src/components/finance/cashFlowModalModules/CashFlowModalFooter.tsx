import { ArrowLeftRight, MinusCircle, PlusCircle } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { CashFlowMode } from "./types";

interface CashFlowModalFooterProps {
	readonly cashFlowMode: CashFlowMode;
	readonly isProcessing: boolean;
	readonly onClose: () => void;
	readonly onSubmit: () => void;
}

export const CashFlowModalFooter: React.FC<CashFlowModalFooterProps> = ({
	cashFlowMode,
	isProcessing,
	onClose,
	onSubmit,
}) => {
	const isCashIn = cashFlowMode === "cash_in";
	const isTransfer = cashFlowMode === "transfer";
	return (
		<div className="flex items-center justify-end gap-3 min-h-16 py-3 px-4 sm:px-6 border-t border-[var(--line)] bg-[var(--paper-soft)]/50 shrink-0">
			<DenteButton
				type="button"
				variant="secondary"
				onClick={onClose}
				data-testid="btn-cancel-cash-operation"
			>
				Отмена
			</DenteButton>

			<DenteButton
				type="button"
				variant={cashFlowMode === "cash_out" ? "destructive" : "primary"}
				onClick={() => {
					if (!isProcessing) onSubmit();
				}}
				loading={isProcessing}
				data-testid="btn-confirm-cash-operation"
				className="flex-1 sm:flex-initial"
				leftIcon={
					isTransfer
						? <ArrowLeftRight className="w-4 h-4 shrink-0" aria-hidden="true" />
						: isCashIn
							? <PlusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
							: <MinusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
				}
			>
				<span>
					{isTransfer
						? "Перевести между кассами"
						: isCashIn
							? "Провести внесение"
							: "Провести изъятие"}
				</span>
			</DenteButton>
		</div>
	);
};
