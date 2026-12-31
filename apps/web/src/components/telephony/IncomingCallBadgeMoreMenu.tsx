import React, { useRef } from "react";
import { createPortal } from "react-dom";
import {
	Bell, BellOff, Calendar, Check, Clock, Copy, ExternalLink,
	PhoneForwarded, Send, UserCheck, UserPlus, Volume2, VolumeX, Zap,
} from "lucide-react";
import type { CallOutcome, IncomingCallPayload, PatientUpcomingAppointmentSummary } from "../../store/telephonyTypes";
import { DenteButton } from "../ui/DenteButton";
import type { QuickSlotOption, QuickSlotType } from "./IncomingCallQuickBooking";
import type { CallAttribution } from "./telephonyAttribution";
import { useTelephonyPortalMenu } from "./useTelephonyPortalMenu";

export interface BadgeMenuBookingActionsProps {
	isKnownPatient: boolean;
	callAttribution: CallAttribution | null;
	currentCall: IncomingCallPayload;
	isCapturingLead: boolean;
	onCaptureLead: () => void;
	onQuickBook: (slot: QuickSlotType) => void;
	quickSlots?: readonly QuickSlotOption[] | undefined;
	upcomingAppointment: PatientUpcomingAppointmentSummary | { doctorName: string | null; startsAt: string } | null;
	onSendWhatsApp: () => void;
	onCopySms: () => void;
	smsCopied: boolean;
	onClose: () => void;
}

export function BadgeMenuBookingActions({
	isKnownPatient, callAttribution, currentCall, isCapturingLead,
	onCaptureLead, onQuickBook, quickSlots, upcomingAppointment,
	onSendWhatsApp, onCopySms, smsCopied, onClose,
}: BadgeMenuBookingActionsProps) {
	const urgentTime = quickSlots?.find((s) => s.type === "today_urgent")?.time || "10:00";
	const tomorrowTime = quickSlots?.find((s) => s.type === "tomorrow")?.time || "11:00";

	return (
		<>
			{!isKnownPatient && callAttribution && (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => { onCaptureLead(); onClose(); }}
					aria-busy={isCapturingLead}
					leftIcon={<UserPlus size={14} className="text-[var(--primary-text)] shrink-0" />}
					className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] bg-[var(--teal-soft)] text-[var(--primary-text)] font-bold border-[var(--teal-border)] mb-1"
					data-testid="badge-action-capture-lead"
					title={`Захват в лиды с авторазметкой канала (${callAttribution.channelLabel})`}
				>
					{currentCall?.isLeadCaptured ? "Лид захвачен" : isCapturingLead ? "Сохраняем лид" : `В лиды: ${callAttribution.channelLabel}`}
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onQuickBook("today_urgent"); onClose(); }}
				leftIcon={<Zap size={13} className="shrink-0 text-current" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] hover:bg-[var(--warn-bg)] text-[var(--warn-fg)] font-medium"
				data-testid="badge-action-cito"
			>
				Запись: Острая боль ({urgentTime})
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onQuickBook("tomorrow"); onClose(); }}
				leftIcon={<Calendar size={13} className="shrink-0 text-[var(--primary-text)]" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
			>
				Запись на завтра ({tomorrowTime})
			</DenteButton>

			{upcomingAppointment && (
				<>
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={() => { onSendWhatsApp(); onClose(); }}
						leftIcon={<Send size={13} className="shrink-0 text-current" />}
						className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] hover:bg-[var(--ok-bg)] text-[var(--ok-fg)] font-medium"
					>
						Подтвердить визит в WhatsApp
					</DenteButton>

					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={() => { onCopySms(); onClose(); }}
						leftIcon={smsCopied ? <Check size={13} className="shrink-0 text-[var(--ok-fg)]" /> : <Copy size={13} className="shrink-0 text-[var(--muted)]" />}
						className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
					>
						{smsCopied ? "Текст скопирован" : "Скопировать SMS визита"}
					</DenteButton>
				</>
			)}
		</>
	);
}

export interface BadgeMenuTelephonyActionsProps {
	isKnownPatient: boolean;
	isCallAnswered: boolean;
	onCopyPhone: () => void;
	onToggleTransferPanel: () => void;
	onQuickCreatePatient: () => void;
	isMuted: boolean;
	onToggleMute: () => void;
	isDndActive: boolean;
	onToggleDnd: () => void;
	onToggleOutcomePanel: () => void;
	onOpenFullPatientView: () => void;
	onClose: () => void;
	onRecordOutcome?: ((outcome: CallOutcome) => void) | undefined;
}

export function BadgeMenuTelephonyActions({
	isKnownPatient, isCallAnswered, onCopyPhone, onToggleTransferPanel,
	onQuickCreatePatient, isMuted, onToggleMute, isDndActive, onToggleDnd,
	onToggleOutcomePanel, onOpenFullPatientView, onClose, onRecordOutcome,
}: BadgeMenuTelephonyActionsProps) {
	return (
		<>
			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onCopyPhone(); onClose(); }}
				leftIcon={<Copy size={13} className="shrink-0 text-[var(--muted)]" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
			>
				Копировать номер
			</DenteButton>

			{isCallAnswered && (
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => { onToggleTransferPanel(); onClose(); }}
					leftIcon={<PhoneForwarded size={13} className="shrink-0 text-[var(--primary-text)]" />}
					className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
				>
					Перевод на врача
				</DenteButton>
			)}

			{!isKnownPatient && (
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => { onQuickCreatePatient(); onClose(); }}
					leftIcon={<UserCheck size={13} className="shrink-0 text-current" />}
					className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] hover:bg-[var(--ok-bg)] text-[var(--ok-fg)] font-medium"
				>
					Новый пациент
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onToggleMute(); onClose(); }}
				leftIcon={isMuted ? <Volume2 size={13} className="shrink-0 text-[var(--primary-text)]" /> : <VolumeX size={13} className="shrink-0 text-[var(--bad-fg)]" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
			>
				{isMuted ? "Включить звук звонка" : "Заглушить звук звонка"}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onToggleDnd(); onClose(); }}
				leftIcon={isDndActive ? <Bell size={13} className="shrink-0 text-[var(--primary-text)]" /> : <BellOff size={13} className="shrink-0 text-[var(--bad-fg)]" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
			>
				{isDndActive ? "Выключить режим DND" : "Включить «Не беспокоить» (DND)"}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onToggleOutcomePanel(); onClose(); }}
				leftIcon={<Check size={13} className="shrink-0 text-[var(--primary-text)]" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--ink)] font-medium"
			>
				Фиксация исхода
			</DenteButton>

			{onRecordOutcome && (
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => { onRecordOutcome("callback_15m"); onClose(); }}
					leftIcon={<Clock size={13} className="shrink-0 text-current" />}
					className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] hover:bg-[var(--warn-bg)] text-[var(--warn-fg)] font-medium"
					data-testid="badge-action-callback-15m"
					title="Перезвонить через 15 минут (быстрая фиксация)"
				>
					Перезвонить через 15 мин
				</DenteButton>
			)}

			<div className="my-1 border-t border-[var(--line)]" />

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onOpenFullPatientView(); onClose(); }}
				leftIcon={<ExternalLink size={13} className="shrink-0 text-current" />}
				className="w-full justify-start text-left max-md:h-11 max-md:min-h-[44px] text-[var(--primary-text)] font-medium"
			>
				Открыть в общем списке
			</DenteButton>
		</>
	);
}

export interface IncomingCallBadgeMoreMenuProps {
	isKnownPatient: boolean;
	callAttribution: CallAttribution | null;
	currentCall: IncomingCallPayload;
	isCapturingLead: boolean;
	onCaptureLead: () => void;
	onQuickBook: (slot: QuickSlotType) => void;
	quickSlots?: readonly QuickSlotOption[] | undefined;
	upcomingAppointment: PatientUpcomingAppointmentSummary | { doctorName: string | null; startsAt: string } | null;
	onSendWhatsApp: () => void;
	onCopySms: () => void;
	smsCopied: boolean;
	onCopyPhone: () => void;
	isCallAnswered: boolean;
	onToggleTransferPanel: () => void;
	onQuickCreatePatient: () => void;
	isMuted: boolean;
	onToggleMute: () => void;
	isDndActive: boolean;
	onToggleDnd: () => void;
	onToggleOutcomePanel: () => void;
	onOpenFullPatientView: () => void;
	onClose: () => void;
	onRecordOutcome?: ((outcome: CallOutcome) => void) | undefined;
	anchorRef?: React.RefObject<HTMLElement | null> | undefined;
}

export function IncomingCallBadgeMoreMenu(props: IncomingCallBadgeMoreMenuProps) {
	const menuRef = useRef<HTMLDivElement | null>(null);
	const position = useTelephonyPortalMenu({
		anchorRef: props.anchorRef,
		menuRef,
		onClose: props.onClose,
		panelWidthPx: 256,
		estimatedHeightPx: 360,
		preferredSide: "bottom",
	});

	const menuNode = (
		<div
			ref={menuRef}
			role="menu"
			aria-label="Дополнительные действия со звонком"
			data-badge-more-container="true"
			data-testid="incoming-call-badge-more-menu"
			style={
				position
					? {
							position: "fixed",
							top: position.top,
							left: position.left,
							width: position.width,
							maxHeight: position.maxHeight,
							zIndex: 200,
						}
					: { zIndex: 200 }
			}
			className="w-64 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-xl bg-[var(--paper-strong)] border border-[var(--line-strong)] shadow-2xl p-1.5 text-xs animate-in fade-in zoom-in-95 space-y-0.5"
		>
			<BadgeMenuBookingActions
				isKnownPatient={props.isKnownPatient}
				callAttribution={props.callAttribution}
				currentCall={props.currentCall}
				isCapturingLead={props.isCapturingLead}
				onCaptureLead={props.onCaptureLead}
				onQuickBook={props.onQuickBook}
				quickSlots={props.quickSlots}
				upcomingAppointment={props.upcomingAppointment}
				onSendWhatsApp={props.onSendWhatsApp}
				onCopySms={props.onCopySms}
				smsCopied={props.smsCopied}
				onClose={props.onClose}
			/>
			<BadgeMenuTelephonyActions
				isKnownPatient={props.isKnownPatient}
				isCallAnswered={props.isCallAnswered}
				onCopyPhone={props.onCopyPhone}
				onToggleTransferPanel={props.onToggleTransferPanel}
				onQuickCreatePatient={props.onQuickCreatePatient}
				isMuted={props.isMuted}
				onToggleMute={props.onToggleMute}
				isDndActive={props.isDndActive}
				onToggleDnd={props.onToggleDnd}
				onToggleOutcomePanel={props.onToggleOutcomePanel}
				onOpenFullPatientView={props.onOpenFullPatientView}
				onClose={props.onClose}
				onRecordOutcome={props.onRecordOutcome}
			/>
		</div>
	);

	if (typeof document === "undefined") {
		return menuNode;
	}
	return position ? createPortal(menuNode, document.body) : null;
}

export default IncomingCallBadgeMoreMenu;
