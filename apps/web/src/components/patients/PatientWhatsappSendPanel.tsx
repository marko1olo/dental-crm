/**
 * PatientWhatsappSendPanel.tsx — Отправка WhatsApp пациенту и шаблоны сообщений.
 * Decomposed facade strictly <= 80 lines following Mandate 8b.
 */

import React from "react";
import { DenteTextarea } from "../ui";
import type { PatientWhatsappSendPanelProps } from "./whatsapp/types";
import { usePatientWhatsappSend } from "./whatsapp/usePatientWhatsappSend";
import { WhatsappStatusHeader } from "./whatsapp/WhatsappStatusHeader";
import { WhatsappTemplatePicker } from "./whatsapp/WhatsappTemplatePicker";
import { WhatsappSendActions } from "./whatsapp/WhatsappSendActions";

export type { PatientWhatsappSendPanelProps } from "./whatsapp/types";

export const PatientWhatsappSendPanel: React.FC<PatientWhatsappSendPanelProps> = (props) => {
	const state = usePatientWhatsappSend(props);

	if (!state.pid) return null;

	return (
		<section
			className="rounded-2xl border border-emerald-500/25 bg-[var(--paper)] p-4 shadow-sm"
			data-testid="patient-whatsapp-send-panel"
			aria-label="Отправить сообщение в WhatsApp"
		>
			<WhatsappStatusHeader
				phoneHint={state.phoneHint}
				nameHint={state.nameHint}
				error={state.error}
				lastOk={state.lastOk}
				channel={state.channel}
				onChannelChange={state.setChannel}
			/>

			<WhatsappTemplatePicker
				hasUpcomingAppointment={Boolean(state.upcomingAppointment)}
				onApplyTemplate={state.applyTemplate}
			/>

			<DenteTextarea
				data-testid="patient-whatsapp-send-message"
				aria-label="Текст сообщения"
				value={state.message}
				onChange={(e) => state.setMessage(e.target.value)}
				disabled={state.busy}
				rows={4}
				maxLength={4000}
				placeholder="Введите текст сообщения или выберите быстрый шаблон выше…"
				containerClassName="mb-2"
				className="min-h-[96px]"
			/>

			<WhatsappSendActions
				busy={state.busy}
				cleanPhone={state.cleanPhone}
				phoneHint={state.phoneHint}
				message={state.message}
				channel={state.channel}
				onSend={() => void state.send()}
				onOpenWebWhatsApp={state.handleOpenWebWhatsApp}
			/>
		</section>
	);
};

export default PatientWhatsappSendPanel;
