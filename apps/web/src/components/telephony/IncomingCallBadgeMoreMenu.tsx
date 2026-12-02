import React from "react";
import {
	Bell, BellOff, Calendar, Check, Clock, Copy, ExternalLink,
	PhoneForwarded, Send, UserCheck, UserPlus, Volume2, VolumeX, Zap,
} from "lucide-react";
import type { CallOutcome, IncomingCallPayload, PatientUpcomingAppointmentSummary } from "../../store/telephonyTypes";
import { DenteButton } from "../ui/DenteButton";
import type { QuickSlotOption, QuickSlotType } from "./IncomingCallQuickBooking";
import type { CallAttribution } from "./telephonyAttribution";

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
					className="w-full justify-start text-left bg-[var(--primary-soft)] text-[var(--primary)] font-bold border-[var(--line)] mb-1"
					data-testid="badge-action-capture-lead"
					title={`Захват в лиды с авторазметкой канала (${callAttribution.channelLabel})`}
				>
					<UserPlus size={14} className="text-[var(--primary)] shrink-0" />
					<span className="truncate">
						{currentCall?.isLeadCaptured ? "Лид захвачен" : isCapturingLead ? "Захват лида..." : `В лиды: ${callAttribution.channelLabel}`}
					</span>
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onQuickBook("today_urgent"); onClose(); }}
				className="w-full justify-start text-left hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-800 dark:text-amber-200 font-medium"
				data-testid="badge-action-cito"
			>
				<Zap size={13} className="text-amber-500" />
				<span>Запись: Острая боль ({urgentTime})</span>
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				type="button"
				onClick={() => { onQuickBook("tomorrow"); onClose(); }}
				className="w-full justify-start text-left text-[var(--ink)] font-medium"
			>
				<Calendar size={13} className="text-[var(--primary)]" />
				<span>Запись на завтра ({tomorrowTime})</span>
			</DenteButton>

			{upcomingAppointment && (
				<>
					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={() => { onSendWhatsApp(); onClose(); }}
						className="w-full justify-start text-left text-emerald-700 dark:text-emerald-400 font-medium"
					>
						<Send size={13} className="text-emerald-500" />
						<span>Подтвердить визит в WhatsApp</span>
					</DenteButton>

					<DenteButton
						variant="ghost"
						size="sm"
						type="button"
						onClick={() => { onCopySms(); onClose(); }}
						className="w-full justify-start text-left text-[var(--ink)] font-medium"
					>
						{smsCopied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} className="text-[var(--muted)]" />}
						<span>{smsCopied ? "Текст скопирован" : "Скопировать SMS визита"}</span>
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
			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onCopyPhone(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
				<Copy size={13} className="text-[var(--muted)]" /><span>Копировать номер</span>
			</DenteButton>

			{isCallAnswered && (
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleTransferPanel(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
					<PhoneForwarded size={13} className="text-[var(--primary)]" /><span>Перевод на врача</span>
				</DenteButton>
			)}

			{!isKnownPatient && (
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onQuickCreatePatient(); onClose(); }} className="w-full justify-start text-left hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-medium">
					<UserCheck size={13} className="text-emerald-600" /><span>+ Новый пациент</span>
				</DenteButton>
			)}

			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleMute(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
				{isMuted ? <Volume2 size={13} className="text-[var(--primary)]" /> : <VolumeX size={13} className="text-rose-500" />}
				<span>{isMuted ? "Включить звук звонка" : "Заглушить звук звонка"}</span>
			</DenteButton>

			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleDnd(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
				{isDndActive ? <Bell size={13} className="text-[var(--primary)]" /> : <BellOff size={13} className="text-rose-500" />}
				<span>{isDndActive ? "Выключить режим DND" : "Включить «Не беспокоить» (DND)"}</span>
			</DenteButton>

			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onToggleOutcomePanel(); onClose(); }} className="w-full justify-start text-left text-[var(--ink)] font-medium">
				<Check size={13} className="text-[var(--primary)]" /><span>Фиксация исхода</span>
			</DenteButton>

			{onRecordOutcome && (
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => { onRecordOutcome("callback_15m"); onClose(); }}
					className="w-full justify-start text-left hover:bg-amber-50 dark:hover:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-medium"
					data-testid="badge-action-callback-15m"
					title="Перезвонить через 15 минут (быстрая фиксация)"
				>
					<Clock size={13} className="text-amber-500" /><span>Перезвонить через 15 мин</span>
				</DenteButton>
			)}

			<div className="my-1 border-t border-[var(--line,#e2e8f0)]" />

			<DenteButton variant="ghost" size="sm" type="button" onClick={() => { onOpenFullPatientView(); onClose(); }} className="w-full justify-start text-left text-[var(--primary)] font-medium">
				<ExternalLink size={13} /><span>Открыть в общем списке</span>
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
	quickSlots?: readonly QuickSlotOption[];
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
}

export function IncomingCallBadgeMoreMenu(props: IncomingCallBadgeMoreMenuProps) {
	return (
		<div className="absolute right-0 bottom-full mb-1.5 w-64 rounded-xl bg-[var(--paper-strong,var(--paper,#ffffff))] border border-[var(--line-strong,var(--line,#e2e8f0))] shadow-2xl p-1.5 z-50 text-xs animate-in fade-in zoom-in-95 space-y-0.5">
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
}

export default IncomingCallBadgeMoreMenu;
