import React from "react";
import { ArrowLeftRight, Check, Printer, RotateCcw } from "lucide-react";
import { formatKopecksToRub, type PartialRefundCalculationResult } from "@dental/shared";
import { DenteButton } from "../../../ui";
import type { RefundTabMode } from "./types";

export interface RefundModalFooterProps {
	readonly activeTab: RefundTabMode;
	readonly setActiveTab: (tab: RefundTabMode) => void;
	readonly onClose: () => void;
	readonly handleExecuteRefund: () => Promise<void>;
	readonly onPrintReceipt?: (() => void | Promise<void>) | undefined;
	readonly isProcessing: boolean;
	readonly hasSelection: boolean;
	readonly calculation: PartialRefundCalculationResult;
}

export const RefundModalFooter: React.FC<RefundModalFooterProps> = ({
	activeTab,
	setActiveTab,
	onClose,
	handleExecuteRefund,
	onPrintReceipt,
	isProcessing,
	hasSelection: _hasSelection,
	calculation,
}) => {
	return (
		<div className="flex items-center justify-between sm:justify-end px-4 sm:px-6 py-3 sm:py-0 sm:h-16 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-0 border-t border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)]/50 shrink-0 gap-3">
			{activeTab === "form" ? (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
					>
						Отмена
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						loading={isProcessing}
						onClick={isProcessing ? undefined : handleExecuteRefund}
						className="flex-1 sm:flex-none"
					>
						<RotateCcw className="w-4 h-4 shrink-0" />
						<span>
							{isProcessing
								? "Проведение в кассе..."
								: `Провести возврат (${formatKopecksToRub(calculation.totalRefundKop)})`}
						</span>
					</DenteButton>
				</>
			) : (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => setActiveTab("form")}
					>
						<ArrowLeftRight className="w-4 h-4 shrink-0" />
						<span>К параметрам</span>
					</DenteButton>

					<div className="flex items-center gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => {
								if (onPrintReceipt) {
									void onPrintReceipt();
								} else {
									window.print();
								}
							}}
						>
							<Printer className="w-4 h-4 shrink-0" />
							<span>Печать</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							onClick={onClose}
						>
							<Check className="w-4 h-4 shrink-0" />
							<span>Готово</span>
						</DenteButton>
					</div>
				</>
			)}
		</div>
	);
};
