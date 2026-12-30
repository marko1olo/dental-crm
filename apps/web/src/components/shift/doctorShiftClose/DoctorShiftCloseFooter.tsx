import React from "react";
import { CheckCircle2, Printer, Send } from "lucide-react";
import { DenteButton } from "../../ui";

export interface DoctorShiftCloseFooterProps {
	readonly onPrintShiftStatement: () => void;
	readonly onSendTelegramSummary?: (() => void) | undefined;
	readonly isSendingTelegram?: boolean | undefined;
	readonly onClose: () => void;
	readonly onConfirmClose: () => void;
}

export const DoctorShiftCloseFooter: React.FC<DoctorShiftCloseFooterProps> = ({
	onPrintShiftStatement,
	onSendTelegramSummary,
	isSendingTelegram,
	onClose,
	onConfirmClose,
}) => {
	return (
		<div className="p-3.5 sm:p-4 border-t border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] shrink-0">
			{/* Desktop / Tablet Actions Bar */}
			<div className="hidden sm:flex items-center justify-between gap-3">
				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onPrintShiftStatement}
						data-testid="btn-print-shift-statement"
						title="Распечатать сводку смены врача и фискальные итоги"
						leftIcon={<Printer className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
					>
						<span>Печать сводки смены</span>
					</DenteButton>

					{onSendTelegramSummary && (
						<DenteButton
							type="button"
							variant="secondary"
							loading={isSendingTelegram}
							onClick={() => {
								if (!isSendingTelegram) onSendTelegramSummary();
							}}
							aria-busy={isSendingTelegram}
							data-testid="btn-send-telegram-shift-summary"
							title="Отправить сводный отчёт смены руководству в Telegram"
							leftIcon={<Send className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
						>
							<span>{isSendingTelegram ? "Отправка..." : "Отправить в Telegram"}</span>
						</DenteButton>
					)}
				</div>

				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
						data-testid="btn-cancel-close-shift"
					>
						<span>Отмена</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="primary"
						data-testid="btn-confirm-close-shift-1click"
						onClick={onConfirmClose}
						title="Завершить смену врача, рассчитать заработок и сформировать Z-отчёт"
						leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
					>
						<span>Завершить смену и рассчитать</span>
					</DenteButton>
				</div>
			</div>

			{/* Mobile Bottom Thumb Zone Bar (Apple HIG: Touch targets >= 44x44px, safe-area-inset-bottom) */}
			<div className="sm:hidden flex flex-col gap-2.5 pb-[env(safe-area-inset-bottom,0px)]">
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					data-testid="btn-confirm-close-shift-1click-mobile"
					onClick={onConfirmClose}
					className="w-full"
					leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
				>
					<span>Завершить смену и сформировать отчёт</span>
				</DenteButton>

				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onPrintShiftStatement}
						className="flex-1"
						leftIcon={<Printer className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
					>
						<span>Печать</span>
					</DenteButton>
					{onSendTelegramSummary && (
						<DenteButton
							type="button"
							variant="secondary"
							loading={isSendingTelegram}
							onClick={() => {
								if (!isSendingTelegram) onSendTelegramSummary();
							}}
							aria-busy={isSendingTelegram}
							className="flex-1"
							data-testid="btn-send-telegram-shift-summary-mobile"
							leftIcon={<Send className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
						>
							<span>В Telegram</span>
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
						className="flex-1"
					>
						<span>Отмена</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
