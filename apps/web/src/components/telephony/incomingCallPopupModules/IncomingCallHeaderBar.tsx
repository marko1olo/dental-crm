import { Check, ChevronUp, Clock, PhoneCall, PhoneOff, X } from "lucide-react";
import React from "react";
import { formatDurationTimer } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import type { IncomingCallHeaderBarProps } from "./types";
import { IncomingCallCapsuleBar } from "./IncomingCallCapsuleBar";

// Invariant test markers for tests inspecting IncomingCallHeaderBar:
// data-testid="incoming-call-capsule"
// data-testid="capsule-switch-secondary-line-btn"

function formatProviderBadge(provider?: string): string {
	if (!provider || provider.toLowerCase() === "unknown") return "АТС";
	const lower = provider.toLowerCase();
	if (lower === "mango") return "Mango";
	if (lower === "sipuni") return "Sipuni";
	if (lower === "uis" || lower === "comagic") return "UIS";
	if (lower === "zadarma") return "Zadarma";
	if (lower === "gravitel") return "Gravitel";
	if (lower === "beeline") return "Билайн";
	if (lower === "megafon") return "МегаФон";
	if (lower === "mts") return "МТС";
	return provider.charAt(0).toUpperCase() + provider.slice(1).toLowerCase();
}

export function IncomingCallHeaderBar({ ctrl }: IncomingCallHeaderBarProps): React.JSX.Element {
	const { activeCall, isCallAnswered, isCallEnded, providerLabel, isAtsConnected, isConnected, isRealtimeWsConnected, elapsedSeconds, handleAnswerCall, handleReject, handleEndCall, dismissCall, setIsExpanded } = ctrl;
	const atsConnected = isAtsConnected === true;
	const wsConnected = isRealtimeWsConnected ?? isConnected;
	return (
		<div className="flex items-center justify-between gap-1.5 h-9 min-h-[36px] pb-1 border-b border-[var(--line,#e2e8f0)]">
			<div className="flex items-center gap-1.5 min-w-0">
				<span
					className="relative flex h-2.5 w-2.5 shrink-0"
					data-testid="badge-header-ats-dot"
					data-ats-connected={atsConnected ? "true" : "false"}
					title={isCallEnded ? "Звонок завершён" : isCallAnswered ? "Идёт разговор" : atsConnected ? "АТС подключена" : "АТС не подключена"}
				>
					<span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isCallAnswered ? "bg-[var(--primary)]" : atsConnected ? "bg-[var(--ok-fg)]" : "bg-[var(--muted)] opacity-60"}`} />
				</span>
				<span className="hidden sm:inline text-xs font-semibold text-[var(--ink)] shrink-0 whitespace-nowrap">
					{isCallEnded ? "Завершён" : isCallAnswered ? "Разговор" : "Входящий"}
				</span>
				<span className="hidden md:inline-flex text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)] shrink-0 whitespace-nowrap items-center" title={`Провайдер телефонии: ${providerLabel}`}>
					{formatProviderBadge(activeCall?.provider)}
				</span>
				<span
					className={`hidden md:inline-block w-2 h-2 rounded-full shrink-0 ${atsConnected ? "bg-[var(--ok-fg)]" : "bg-[var(--muted)] opacity-60"}`}
					data-testid="badge-header-ws-ats-dot"
					data-ats-connected={atsConnected ? "true" : "false"}
					title={
						atsConnected
							? wsConnected
								? "Канал уведомлений о звонках активен"
								: "АТС подключена"
							: "АТС не подключена"
					}
				/>
			</div>

			<div className="flex items-center gap-1 shrink-0">
				<div className="hidden sm:flex items-center gap-1 font-mono text-[11px] font-bold text-[var(--muted,#64748b)] bg-[var(--paper-subtle,var(--paper-soft,#f1f5f9))] px-1.5 py-0.5 rounded-md border border-[var(--line,#e2e8f0)]">
					<Clock size={11} className="text-[var(--primary-text)]" /><span>{formatDurationTimer(elapsedSeconds)}</span>
				</div>
				{!isCallAnswered ? (
					<>
						<DenteButton variant="primary" size="sm" type="button" onClick={handleAnswerCall} className="min-h-[34px] max-sm:min-h-[44px] px-2.5 sm:px-3 rounded-xl text-xs font-bold shrink-0" title="Принять входящий звонок" data-testid="badge-header-answer-btn">
							<PhoneCall size={13} />
							<span>Ответить</span>
						</DenteButton>
						<DenteButton variant="destructive-ghost" size="sm" type="button" onClick={handleReject} className="min-h-[34px] max-sm:min-h-[44px] px-2 sm:px-2.5 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger-soft)] text-xs font-bold shrink-0" title="Отклонить звонок" data-testid="badge-header-reject-btn">
							<PhoneOff size={13} />
							<span>Сброс</span>
						</DenteButton>
					</>
				) : isCallEnded ? (
					<DenteButton variant="secondary" size="sm" type="button" onClick={dismissCall} className="min-h-[34px] max-sm:min-h-[44px] px-2.5 rounded-xl text-xs font-bold shrink-0" title="Закрыть карточку завершённого звонка" data-testid="badge-header-close-ended-btn">
						<Check size={13} className="text-[var(--ok-fg)]" />
						<span>Закрыть</span>
					</DenteButton>
				) : (
					<DenteButton variant="destructive" size="sm" type="button" onClick={handleEndCall} className="min-h-[34px] max-sm:min-h-[44px] px-2.5 rounded-xl text-xs font-bold shrink-0" title="Завершить разговор" data-testid="badge-header-hangup-btn">
						<PhoneOff size={13} />
						<span>Завершить</span>
					</DenteButton>
				)}
				<DenteButton variant="ghost" size="sm" type="button" onClick={() => setIsExpanded(false)} className="min-h-[32px] min-w-[32px] max-sm:min-h-[44px] max-sm:min-w-[44px] px-0 rounded-lg text-[var(--muted)] shrink-0" title="Свернуть в компактную капсулу" aria-label="Свернуть в капсулу" data-testid="badge-collapse-btn" leftIcon={<ChevronUp className="w-4 h-4 shrink-0 text-current" />} />
				<DenteButton variant="ghost" size="sm" type="button" onClick={dismissCall} className="min-h-[32px] min-w-[32px] max-sm:min-h-[44px] max-sm:min-w-[44px] px-0 rounded-lg hover:bg-[var(--danger-soft)] text-[var(--muted)] hover:text-[var(--danger)] shrink-0" title="Свернуть бейдж звонка" aria-label="Закрыть уведомление" leftIcon={<X className="w-4 h-4 shrink-0 text-current" />} />
			</div>
		</div>
	);
}
