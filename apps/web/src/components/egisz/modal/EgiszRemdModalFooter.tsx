/**
 * EgiszRemdModalFooter.tsx — Statutory modal action footer.
 * Mandate 8b compliant (<= 120 lines). Mandate 8e Doctor Autonomy (Natural Thumb Zone).
 */

import React from "react";
import { CheckCircle2, Clock, Printer, Send } from "lucide-react";
import type { EgiszHubActiveDocType } from "./modalTypes";
import { DenteButton } from "../../ui";

export interface EgiszRemdModalFooterProps {
	activeDocType: EgiszHubActiveDocType;
	isSending: boolean;
	onPrint: () => void;
	onValidateCdaXml: () => void;
	onQueueDeferred: () => void;
	onClose: () => void;
	onSendToRegistry: () => void;
}

export const EgiszRemdModalFooter: React.FC<EgiszRemdModalFooterProps> = ({
	activeDocType,
	isSending,
	onPrint,
	onValidateCdaXml,
	onQueueDeferred,
	onClose,
	onSendToRegistry,
}) => {
	const sendLabel = isSending
		? "Отправка в Минздрав..."
		: activeDocType === "cda_semd"
		? "Отправить в Минздрав"
		: "Сформировать и отправить в налоговую";

	return (
		<footer className="px-3 md:px-5 py-2.5 md:py-3 bg-[var(--paper-soft)]/60 border-t border-[var(--line)] shrink-0 flex flex-col md:flex-row md:items-center md:justify-between gap-2">
			<div className="grid grid-cols-3 md:flex md:flex-wrap items-center gap-1.5 md:gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onPrint}
					className="max-md:px-1.5 max-md:text-xs"
					leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					<span className="hidden md:inline">Печать бланка</span>
					<span className="md:hidden">Печать</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onValidateCdaXml}
					className="max-md:px-1.5 max-md:text-xs"
					leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)]" strokeWidth={1.75} />}
				>
					<span className="hidden md:inline">Проверка пакета</span>
					<span className="md:hidden">Проверка</span>
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onQueueDeferred}
					className="max-md:px-1.5 max-md:text-xs"
					leftIcon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					<span className="hidden md:inline">Отложить отправку</span>
					<span className="md:hidden">Отложить</span>
				</DenteButton>
			</div>

			<div className="flex items-center justify-end gap-2 w-full md:w-auto">
				<DenteButton variant="ghost" size="md" onClick={onClose} className="shrink-0">
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					loading={isSending}
					onClick={onSendToRegistry}
					className="max-md:flex-1"
					leftIcon={<Send className="w-4 h-4" strokeWidth={1.75} />}
				>
					{sendLabel}
				</DenteButton>
			</div>
		</footer>
	);
};
