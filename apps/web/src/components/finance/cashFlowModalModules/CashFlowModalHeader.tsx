import { ArrowLeftRight, MinusCircle, PlusCircle, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { CashFlowMode } from "./types";

interface CashFlowModalHeaderProps {
	readonly cashFlowMode: CashFlowMode;
	readonly onClose: () => void;
}

export const CashFlowModalHeader: React.FC<CashFlowModalHeaderProps> = ({
	cashFlowMode,
	onClose,
}) => {
	const isCashIn = cashFlowMode === "cash_in";
	const isTransfer = cashFlowMode === "transfer";
	return (
		<div className="flex items-center justify-between min-h-14 py-3 px-4 sm:px-6 border-b border-[var(--line)] bg-[var(--paper-soft)]/50 shrink-0 gap-3">
			<div className="flex items-center gap-2.5">
				<div
					className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
						isTransfer
							? "bg-[var(--primary-soft)] text-[var(--primary-text,var(--accent-text))]"
							: isCashIn
								? "bg-[var(--success-soft)] text-[var(--success)]"
								: "bg-[var(--danger-soft)] text-[var(--danger)]"
					}`}
				>
					{isTransfer ? (
						<ArrowLeftRight className="w-4 h-4 shrink-0" aria-hidden="true" />
					) : isCashIn ? (
						<PlusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
					) : (
						<MinusCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
					)}
				</div>
				<div>
					<h3 className="text-base font-semibold text-[var(--ink)]">
						{isTransfer
							? "Межкассовый перевод средств"
							: isCashIn
								? "Внесение наличных в кассу"
								: "Инкассация и выемка из кассы"}
					</h3>
					<p className="text-xs text-[var(--ink-muted)]">
						Кассовый ордер и операции клиники
					</p>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onClose}
				data-testid="btn-close-cash-flow-modal"
				className="!w-9 !h-9 !p-0"
				title="Закрыть"
				aria-label="Закрыть"
				leftIcon={<X className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			/>
		</div>
	);
};
