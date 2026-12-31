import { Check, Copy, ExternalLink, PhoneForwarded, Send, UserPlus } from "lucide-react";
import React, { useRef } from "react";
import { createPortal } from "react-dom";
import type { IncomingCallPayload, PatientUpcomingAppointmentSummary } from "../../../store/telephonyTypes";
import type { CallAttribution } from "../telephonyAttribution";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import { DenteButton } from "../../ui/DenteButton";
import { useTelephonyPortalMenu } from "../useTelephonyPortalMenu";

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
	anchorRef?: React.RefObject<HTMLElement | null> | undefined;
}

export function TelephonyDrawerMoreMenu({
	isKnownPatient, callAttribution, currentCall, isCapturingLead, onCaptureLead,
	upcomingAppointment, onSendWhatsApp, onCopySms, smsCopied, isCallAnswered,
	onToggleTransferPanel, onToggleOutcomePanel, onOpenFullPatientView, onClose,
	anchorRef,
}: TelephonyDrawerMoreMenuProps) {
	const menuRef = useRef<HTMLDivElement | null>(null);
	const position = useTelephonyPortalMenu({
		anchorRef,
		menuRef,
		onClose,
		panelWidthPx: 240,
		estimatedHeightPx: 260,
		preferredSide: "bottom",
	});

	const menuNode = (
		<div
			ref={menuRef}
			role="menu"
			aria-label="Дополнительные действия"
			data-drawer-more-portal="true"
			data-testid="telephony-drawer-more-menu"
			style={
				position
					? {
							position: "fixed",
							top: position.top,
							left: position.left,
							width: position.width,
							maxHeight: position.maxHeight,
							zIndex: 150,
						}
					: { zIndex: 150 }
			}
			className="w-60 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-xl bg-[var(--paper-strong)] border border-[var(--line)] shadow-2xl p-1.5 text-xs animate-in fade-in zoom-in-95 space-y-0.5"
		>
			{!isKnownPatient && callAttribution && (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => { onCaptureLead(); onClose(); }}
					aria-busy={isCapturingLead}
					leftIcon={currentCall?.isLeadCaptured ? <Check size={14} className="shrink-0 text-[var(--ok-fg)]" /> : <UserPlus size={14} className="shrink-0 text-[var(--primary-text)]" />}
					className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold border-[var(--teal-border)] mb-1"
					data-testid="drawer-more-action-capture-lead"
					title={`Захват в лиды с авторазметкой канала (${callAttribution.channelLabel})`}
				>
					{currentCall?.isLeadCaptured ? "Лид захвачен" : isCapturingLead ? "Сохраняем лид" : `В лиды: ${callAttribution.channelLabel}`}
				</DenteButton>
			)}
			{upcomingAppointment && (
				<>
					<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onSendWhatsApp(); onClose(); }} leftIcon={<Send size={13} className="shrink-0 text-current" />} className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] hover:bg-[var(--ok-bg)] text-[var(--ok-fg)] font-medium">
						WhatsApp
					</DenteButton>
					<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onCopySms(); onClose(); }} leftIcon={smsCopied ? <Check size={13} className="shrink-0 text-[var(--ok-fg)]" /> : <Copy size={13} className="shrink-0 text-[var(--muted)]" />} className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium">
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
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
			>
				Копировать номер
			</DenteButton>
			{isCallAnswered && (
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleTransferPanel(); onClose(); }} leftIcon={<PhoneForwarded size={13} className="shrink-0 text-[var(--primary-text)]" />} className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium">
					Перевод на врача
				</DenteButton>
			)}
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleOutcomePanel(); onClose(); }} leftIcon={<Check size={13} className="shrink-0 text-[var(--primary-text)]" />} className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium">
				Фиксация исхода
			</DenteButton>
			<div className="my-1 border-t border-[var(--line)]" />
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onOpenFullPatientView(); onClose(); }} leftIcon={<ExternalLink size={13} className="shrink-0 text-current" />} className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--primary-text)] font-medium">
				Открыть в общем списке
			</DenteButton>
		</div>
	);

	if (typeof document === "undefined") {
		return menuNode;
	}
	return position ? createPortal(menuNode, document.body) : null;
}
