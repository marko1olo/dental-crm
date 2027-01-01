import { CalendarCheck, Check, ChevronDown, ChevronUp, Clock, PhoneCall, PhoneOff, UserCheck, X, Zap } from "lucide-react";
import React from "react";
import { formatDurationTimer } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import { formatShortCallerName } from "./incomingCallUtils";
import type { IncomingCallHeaderBarProps } from "./types";

export function IncomingCallCapsuleBar({ ctrl }: IncomingCallHeaderBarProps): React.JSX.Element {
	const {
		isCallAnswered, isCallEnded, elapsedSeconds, callerName, formattedPhone,
		isAtsConnected,
		secondaryLine, handleSwitchAndAnswerSecondaryLine, handleResumeSecondaryLine,
		handleAnswerCall, handleReject, handleEndCall, dismissCall, closeCallDrawer, setIsExpanded,
		lastVisitSummary, isKnownPatient, handleToggleCardDrawer, handleQuickBook,
	} = ctrl;
	const atsConnected = isAtsConnected === true;

	const hasAcutePain = Boolean(ctrl.acutePainAlerts?.length) || Boolean(ctrl.currentCall?.acutePain);
	const lastVisitDateVal = lastVisitSummary?.formattedLastVisit || lastVisitSummary?.lastVisitDate;
	const lastVisitText = lastVisitDateVal
		? `Визит: ${lastVisitDateVal}`
		: isKnownPatient ? "Карта создана" : "Первичный";

	return (
		<section
			className="dnt-incoming-call-capsule pointer-events-auto flex items-center justify-between gap-1 sm:gap-2 h-9 max-h-[36px] px-2 sm:px-3 py-1 rounded-full border border-[var(--line-strong)] bg-[var(--paper-strong)] text-[var(--ink)] shadow-xl backdrop-blur-xl animate-badge-drop w-auto max-w-full box-border overflow-hidden"
			aria-label="Входящий звонок телефонии (компактный режим)"
			data-testid="incoming-call-capsule"
		>
			<div className="flex items-center gap-1.5 min-w-0 shrink-0">
				<span
					className="relative flex h-2.5 w-2.5 ml-0.5 shrink-0"
					data-testid="capsule-ats-status-dot"
					data-ats-connected={atsConnected ? "true" : "false"}
					title={atsConnected ? (isCallAnswered ? "Идёт разговор" : "АТС подключена") : "АТС не подключена"}
				>
					<span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isCallAnswered ? "bg-[var(--primary)]" : atsConnected ? "bg-[var(--ok-fg)]" : "bg-[var(--muted)] opacity-60"}`} />
				</span>
				<div className="flex items-center gap-1 min-w-0 shrink-0">
					<span className="text-xs font-black text-[var(--ink)] truncate max-w-[110px] sm:max-w-[200px] whitespace-nowrap" title={callerName}>
						{isCallAnswered ? `Разговор ${formatDurationTimer(elapsedSeconds)} • ${formatShortCallerName(callerName)}` : formatShortCallerName(callerName)}
					</span>
					{!isCallAnswered && <span className="text-[11px] font-mono text-[var(--muted,#64748b)] hidden lg:inline shrink-0 whitespace-nowrap">{formattedPhone}</span>}
				</div>
				<span className="hidden xl:inline-flex text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0" data-testid="capsule-last-visit-badge">
					{lastVisitText}
				</span>
				{hasAcutePain && (
					<span className="inline-flex items-center gap-1 text-[11px] font-black text-[var(--danger)] bg-[var(--danger-soft)] border border-[var(--danger-soft)] px-1.5 py-0.5 rounded-full shrink-0" data-testid="capsule-acute-pain-chip" title="Острая боль">
						<Zap size={11} className="shrink-0" /><span className="hidden sm:inline">Острая боль</span>
					</span>
				)}
			</div>
			{!isCallAnswered && (
				<span className="font-mono text-[11px] font-bold text-[var(--primary-text)] hidden sm:inline-flex items-center gap-0.5 bg-[var(--paper-soft)] px-1.5 py-0.5 rounded-lg border border-[var(--line)] shrink-0">
					<Clock size={11} />{formatDurationTimer(elapsedSeconds)}
				</span>
			)}
			<div className="flex items-center gap-1 shrink-0">
				{secondaryLine?.call && secondaryLine.state === "ringing" && (
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => handleSwitchAndAnswerSecondaryLine("capsule")} className="px-2 py-1 h-8 min-h-[32px] rounded-full bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] text-[11px] font-bold" data-testid="capsule-switch-secondary-line-btn">
						<PhoneCall size={12} /><span>Л{secondaryLine.lineId}: Ответить</span>
					</DenteButton>
				)}
				{secondaryLine?.call && secondaryLine.state === "held" && (
					<DenteButton variant="secondary" size="sm" type="button" onClick={handleResumeSecondaryLine} className="px-2 py-1 h-8 min-h-[32px] rounded-full text-xs font-bold" data-testid="capsule-resume-secondary-line-btn">
						<span>Л{secondaryLine.lineId}</span>
					</DenteButton>
				)}
				{!isCallAnswered ? (
					<>
						<DenteButton variant="primary" size="sm" type="button" onClick={handleAnswerCall} className="px-2 sm:px-3 py-1 h-8 min-h-[32px] rounded-full text-[11px] sm:text-xs font-bold" title="Принять вызов" data-testid="capsule-answer-call-btn">
							<PhoneCall size={12} /><span>Принять</span>
						</DenteButton>
						<DenteButton variant="destructive" size="sm" type="button" onClick={handleReject} className="px-2 sm:px-2.5 py-1 h-8 min-h-[32px] rounded-full text-[11px] sm:text-xs font-bold" title="Сбросить вызов" data-testid="capsule-reject-call-btn">
							<PhoneOff size={12} /><span className="hidden sm:inline">Сброс</span>
						</DenteButton>
					</>
				) : isCallEnded ? (
					<DenteButton variant="primary" size="sm" type="button" onClick={dismissCall} className="px-2.5 py-1 h-8 min-h-[32px] rounded-full text-[11px] font-bold" data-testid="capsule-close-ended-btn">
						<Check size={12} /><span>Закрыть</span>
					</DenteButton>
				) : (
					<DenteButton variant="destructive" size="sm" type="button" onClick={handleEndCall} className="px-2.5 py-1 h-8 min-h-[32px] rounded-full text-[11px] font-bold" data-testid="capsule-hangup-call-btn">
						<PhoneOff size={12} /><span>Завершить</span>
					</DenteButton>
				)}
				<DenteButton variant="secondary" size="sm" type="button" onClick={handleToggleCardDrawer} className="px-2 sm:px-2.5 py-1 h-8 min-h-[32px] rounded-full text-[11px] sm:text-xs font-bold" title="Открыть карточку пациента" data-testid="capsule-open-card-btn">
					<UserCheck size={12} className="text-[var(--primary-text)]" />
					<span className="hidden sm:inline">Открыть карту</span>
					<span className="sm:hidden">Карта</span>
				</DenteButton>
				<DenteButton variant="secondary" size="sm" type="button" onClick={() => handleQuickBook("today_standard")} className="px-2 py-1 h-8 min-h-[32px] rounded-full text-[11px] sm:text-xs font-bold hidden md:inline-flex" title="Быстрая запись на приём" data-testid="capsule-quick-book-btn">
					<CalendarCheck size={12} className="text-[var(--success)]" /><span>Запись</span>
				</DenteButton>
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => { closeCallDrawer(); setIsExpanded(true); }} className="min-h-[32px] min-w-[32px] h-8 w-8 px-0 rounded-full text-[var(--muted)]" title="Развернуть детали" aria-label="Развернуть звонок" data-testid="capsule-expand-btn" leftIcon={<ChevronDown className="w-4 h-4 shrink-0 text-current" />} />
				<DenteButton variant="ghost" size="sm" type="button" onClick={dismissCall} className="min-h-[32px] min-w-[32px] h-8 w-8 px-0 rounded-full hover:bg-[var(--danger-soft)] text-[var(--muted)] hover:text-[var(--danger)] hidden sm:flex" title="Свернуть" aria-label="Свернуть звонок" data-testid="capsule-collapse-btn" leftIcon={<ChevronUp className="w-4 h-4 shrink-0 text-current" />} />
			</div>
		</section>
	);
}
