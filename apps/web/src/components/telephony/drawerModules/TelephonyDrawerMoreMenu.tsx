import { Check, Copy, ExternalLink, PhoneForwarded, Send, UserPlus } from "lucide-react";
import React from "react";
import type { IncomingCallPayload, PatientUpcomingAppointmentSummary } from "../../../store/telephonyTypes";
import type { CallAttribution } from "../telephonyAttribution";
import { showToast } from "../../GlobalToast";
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
					className="w-full justify-start text-left bg-[var(--primary-soft)] text-[var(--primary)] font-bold border-[var(--primary)]/25 mb-1"
					data-testid="drawer-more-action-capture-lead"
					title={`Захват в лиды с авторазметкой канала (${callAttribution.channelLabel})`}
				>
					{currentCall?.isLeadCaptured ? <Check size={14} className="text-emerald-500 shrink-0" /> : <UserPlus size={14} className="text-[var(--primary)] shrink-0" />}
					<span className="truncate">{currentCall?.isLeadCaptured ? "Лид захвачен" : isCapturingLead ? "Захват лида..." : `В лиды: ${callAttribution.channelLabel}`}</span>
				</DenteButton>
			)}
			{upcomingAppointment && (
				<>
					<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onSendWhatsApp(); onClose(); }} className="w-full justify-start text-left hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-medium">
						<Send size={13} className="text-emerald-600" /><span>WhatsApp</span>
					</DenteButton>
					<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onCopySms(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
						{smsCopied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} className="text-[var(--muted)]" />}
						<span>{smsCopied ? "SMS скопировано" : "Скопировать SMS"}</span>
					</DenteButton>
				</>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => {
					if (currentCall?.phone) {
						navigator.clipboard?.writeText(currentCall.phone);
						showToast("Номер телефона скопирован", "info");
					}
					onClose();
				}}
				className="w-full justify-start text-left text-[var(--ink)] font-medium"
			>
				<Copy size={13} className="text-[var(--muted)]" /><span>Копировать номер</span>
			</DenteButton>
			{isCallAnswered && (
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleTransferPanel(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
					<PhoneForwarded size={13} className="text-[var(--primary)]" /><span>Перевод на врача</span>
				</DenteButton>
			)}
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleOutcomePanel(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
				<Check size={13} className="text-[var(--primary)]" /><span>Фиксация исхода</span>
			</DenteButton>
			<div className="my-1 border-t border-[var(--line)]" />
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onOpenFullPatientView(); onClose(); }} className="w-full justify-start text-left text-[var(--primary)] font-medium">
				<ExternalLink size={13} /><span>Открыть в общем списке</span>
			</DenteButton>
		</div>
	);
}
