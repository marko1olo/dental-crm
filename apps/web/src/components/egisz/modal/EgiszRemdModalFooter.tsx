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
		<footer className="px-5 py-3.5 bg-[var(--paper-soft)]/60 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onPrint}
					leftIcon={<Printer className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Печать бланка
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onValidateCdaXml}
					leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)]" strokeWidth={1.75} />}
				>
					Проверка пакета
				</DenteButton>
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onQueueDeferred}
					leftIcon={<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />}
				>
					Отложить отправку
				</DenteButton>
				<DenteButton variant="ghost" size="md" onClick={onClose}>
					Отмена
				</DenteButton>
				<DenteButton
					variant="primary"
					size="md"
					loading={isSending}
					onClick={onSendToRegistry}
					leftIcon={<Send className="w-4 h-4" strokeWidth={1.75} />}
				>
					{sendLabel}
				</DenteButton>
			</div>
		</footer>
	);
};
