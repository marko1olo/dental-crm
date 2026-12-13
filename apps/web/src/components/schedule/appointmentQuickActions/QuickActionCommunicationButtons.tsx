import { CheckCircle2, Clock, Copy, MessageSquare } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui";
import type { AppointmentMessageType } from "../generateAppointmentWhatsAppMessage";

export interface QuickActionCommunicationButtonsProps {
	patientName: string;
	compact: boolean;
	showLabels: boolean;
	onSendWhatsApp: (
		messageType: AppointmentMessageType,
		shiftedMinutes?: number,
	) => void;
	onCopySmsReminder: (messageType: AppointmentMessageType) => void;
}

export function QuickActionCommunicationButtons({
	patientName,
	compact,
	showLabels,
	onSendWhatsApp,
	onCopySmsReminder,
}: QuickActionCommunicationButtonsProps) {
	return (
		<div
			className="flex items-center gap-1 shrink-0 flex-wrap"
			data-testid="appointment-communication-actions"
		>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					onSendWhatsApp("reminder_24h");
				}}
				title={`Отправить напоминание за 24ч с памяткой в WhatsApp (${patientName})`}
				aria-label={`WhatsApp напоминание: ${patientName}`}
				data-testid="appointment-action-wa-reminder"
				leftIcon={<MessageSquare />}
			>
				{showLabels ? (compact ? "WA" : "WA: 24ч") : null}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					onCopySmsReminder("reminder_24h");
				}}
				title={`Скопировать текст напоминания (SMS/мессенджер) для ${patientName}`}
				aria-label={`Скопировать SMS: ${patientName}`}
				data-testid="appointment-action-copy-sms"
				leftIcon={<Copy />}
			>
				SMS
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					onSendWhatsApp("confirmation");
				}}
				title={`Отправить подтверждение визита в WhatsApp (${patientName})`}
				aria-label={`WhatsApp подтверждение: ${patientName}`}
				data-testid="appointment-action-wa-confirm"
				leftIcon={<CheckCircle2 />}
			>
				<span className="hidden sm:inline">Подтвердить</span>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				onClick={(e) => {
					e.stopPropagation();
					onSendWhatsApp("time_shift", 15);
				}}
				title={`Отправить уведомление о переносе времени (+15 мин) в WhatsApp (${patientName})`}
				aria-label={`WhatsApp перенос: ${patientName}`}
				data-testid="appointment-action-wa-shift"
				leftIcon={<Clock />}
			>
				<span className="hidden sm:inline">Перенос</span>
			</DenteButton>
		</div>
	);
}
