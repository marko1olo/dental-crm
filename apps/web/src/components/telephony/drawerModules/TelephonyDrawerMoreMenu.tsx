import { Check, Copy, ExternalLink, PhoneForwarded, Send, UserPlus } from "lucide-react";
import React from "react";
import type { IncomingCallPayload, PatientUpcomingAppointmentSummary } from "../../../store/telephonyTypes";
import type { CallAttribution } from "../telephonyAttribution";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import { DenteButton } from "../../ui/DenteButton";

export interface TelephonyDrawerMoreMenuProps {
	isKnownPatient: boolean;
	callAttribution: CallAttribution | null;
	currentCall: IncomingCallPayload | null;
	isCapturingLead: boolean;
	onCaptureLead: () => void;
	upcomingAppointment: PatientUpcomingAppointmentSummary | null;
	onSendWhatsApp: () => void;
	onCopySms: () => void;
	smsCopied: boolean;
	isCallAnswered: boolean;
	onToggleTransferPanel: () => void;
	onToggleOutcomePanel: () => void;
	onOpenFullPatientView: () => void;
	onClose: () => void;
}

export function TelephonyDrawerMoreMenu({
	isKnownPatient, callAttribution, currentCall, isCapturingLead, onCaptureLead,
	upcomingAppointment, onSendWhatsApp, onCopySms, smsCopied, isCallAnswered,
	onToggleTransferPanel, onToggleOutcomePanel, onOpenFullPatientView, onClose,
}: TelephonyDrawerMoreMenuProps) {
	return (
		<div className="absolute right-0 top-full mt-1 w-60 rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-2xl p-1.5 z-50 text-xs animate-in fade-in zoom-in-95 space-y-0.5">
			{!isKnownPatient && callAttribution && (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => { onCaptureLead(); onClose(); }}
					aria-busy={isCapturingLead}
					leftIcon={currentCall?.isLeadCaptured ? <Check size={14} className="shrink-0 text-[var(--ok-fg)]" /> : <UserPlus size={14} className="shrink-0 text-[var(--primary-text)]" />}
					className="w-full justify-start text-left bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold border-[var(--teal-border)] mb-1"
					data-testid="drawer-more-action-capture-lead"
					title={`Захват в лиды с авторазметкой канала (${callAttribution.channelLabel})`}
				>
					{currentCall?.isLeadCaptured ? "Лид захвачен" : isCapturingLead ? "Сохраняем лид" : `В лиды: ${callAttribution.channelLabel}`}
				</DenteButton>
			)}
			{upcomingAppointment && (
				<>
					<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onSendWhatsApp(); onClose(); }} leftIcon={<Send size={13} className="shrink-0 text-current" />} className="w-full justify-start text-left hover:bg-[var(--ok-bg)] text-[var(--ok-fg)] font-medium">
						WhatsApp
					</DenteButton>
					<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onCopySms(); onClose(); }} leftIcon={smsCopied ? <Check size={13} className="shrink-0 text-[var(--ok-fg)]" /> : <Copy size={13} className="shrink-0 text-[var(--muted)]" />} className="w-full justify-start text-left text-[var(--ink)] font-medium">
						{smsCopied ? "SMS скопировано" : "Скопировать SMS"}
					</DenteButton>
				</>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => {
					if (currentCall?.phone) {
						void copyToClinicClipboard(currentCall.phone).then((copied) => {
							if (copied) {
								showToast("Номер телефона скопирован", "info");
							} else {
								showToast("Не удалось скопировать номер телефона", "warning");
							}
						});
					}
					onClose();
				}}
				leftIcon={<Copy size={13} className="shrink-0 text-[var(--muted)]" />}
				className="w-full justify-start text-left text-[var(--ink)] font-medium"
			>
				Копировать номер
			</DenteButton>
			{isCallAnswered && (
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleTransferPanel(); onClose(); }} leftIcon={<PhoneForwarded size={13} className="shrink-0 text-[var(--primary-text)]" />} className="w-full justify-start text-left text-[var(--ink)] font-medium">
					Перевод на врача
				</DenteButton>
			)}
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleOutcomePanel(); onClose(); }} leftIcon={<Check size={13} className="shrink-0 text-[var(--primary-text)]" />} className="w-full justify-start text-left text-[var(--ink)] font-medium">
				Фиксация исхода
			</DenteButton>
			<div className="my-1 border-t border-[var(--line)]" />
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onOpenFullPatientView(); onClose(); }} leftIcon={<ExternalLink size={13} className="shrink-0 text-current" />} className="w-full justify-start text-left text-[var(--primary-text)] font-medium">
				Открыть в общем списке
			</DenteButton>
		</div>
	);
}
