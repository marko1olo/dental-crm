/**
 * apps/web/src/components/billing/installments/InstallmentsReminderSubView.tsx
 *
 * Reminder preview and WhatsApp sender for PatientInstallmentsModal.
 */

import React from "react";
import { Copy, MessageSquare, Send } from "lucide-react";
import { showToast } from "../../GlobalToast.js";
import { DenteButton, copyToClinicClipboard } from "../../ui";

interface InstallmentsReminderSubViewProps {
	readonly reminderData: {
		readonly messageText: string;
		readonly dueDateRu: string;
		readonly amountFormatted: string;
		readonly whatsappUrl: string;
	};
	readonly onCancel: () => void;
}

export const InstallmentsReminderSubView: React.FC<InstallmentsReminderSubViewProps> = ({
	reminderData,
	onCancel,
}) => {
	const handleCopy = async () => {
		const ok = await copyToClinicClipboard(reminderData.messageText);
		if (ok) {
			showToast("Текст напоминания скопирован в буфер обмена", "success");
		} else {
			showToast("Не удалось скопировать текст напоминания", "warning");
		}
	};

	return (
		<div className="p-4 bg-[var(--paper-soft)] border-b border-[var(--line)]" data-testid="section-reminder-preview">
			<div className="flex items-center justify-between mb-2">
				<span className="font-bold text-xs tracking-normal text-[var(--ink)] flex items-center gap-1.5">
					<MessageSquare className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					<span>Автоматическое напоминание пациенту</span>
				</span>
				<DenteButton variant="ghost" size="sm" onClick={onCancel} clinicalAutonomy>
					Скрыть
				</DenteButton>
			</div>

			<div className="p-3 bg-[var(--paper)] rounded-xl border border-[var(--line)] font-mono text-xs text-[var(--ink)] whitespace-pre-wrap leading-relaxed max-h-40 overflow-y-auto mb-3">
				{reminderData.messageText}
			</div>

			<div className="flex items-center justify-between flex-wrap gap-2">
				<span className="text-[11px] text-[var(--ink-muted)]">
					Срок платежа: <strong>{reminderData.dueDateRu}</strong> • К оплате: <strong>{reminderData.amountFormatted}</strong>
				</span>
				<div className="flex items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleCopy}
						clinicalAutonomy
						data-testid="btn-copy-reminder"
						leftIcon={<Copy className="w-3.5 h-3.5" />}
					>
						Скопировать
					</DenteButton>
					<a
						href={reminderData.whatsappUrl}
						target="_blank"
						rel="noreferrer"
						className="h-8 px-3 rounded-lg bg-[var(--ok-fg)] hover:opacity-90 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer no-underline"
						data-testid="btn-open-whatsapp"
					>
						<Send className="w-3.5 h-3.5" />
						<span>Отправить в WhatsApp</span>
					</a>
				</div>
			</div>
		</div>
	);
};
