/**
 * TopAmbientCallCapsule.tsx — Полоса активного звонка высотой 44px в потоке верхней шапки.
 * Без position: fixed и без перекрытий; скрыта в роли врача и стерильных клинических экранах.
 */

import React, { useEffect, useState } from "react";
import { Mic, MicOff, PhoneCall, PhoneIncoming, PhoneOff, UserRound } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import {
	formatDurationTimer,
	formatPhoneDisplay,
	useTelephonyStore,
	type IncomingCallPayload,
} from "../../../store/telephonyStore";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";

const STERILE_CLINICAL_VIEWS = new Set([
	"visit",
	"odontogram",
	"periodontics",
	"xray",
	"radiology",
	"cbct",
	"imaging",
]);

export interface TopAmbientCallCapsuleProps {
	readonly selectedWorkspaceRole?: string | undefined;
	readonly currentView?: string | undefined;
	readonly activeCallOverride?: IncomingCallPayload | null | undefined;
}

export const TopAmbientCallCapsule: React.FC<TopAmbientCallCapsuleProps> = ({
	selectedWorkspaceRole,
	currentView,
	activeCallOverride,
}) => {
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeView = useAppStore((s) => s.currentView);
	const storeCall = useTelephonyStore((s) => s.activeCall);
	const agentState = useTelephonyStore((s) => s.agentState);
	const isMuted = useTelephonyStore((s) => s.isMuted);
	const activeLineId = useTelephonyStore((s) => s.activeLineId);
	const answerCall = useTelephonyStore((s) => s.answerCall);
	const rejectCall = useTelephonyStore((s) => s.rejectCall);
	const endCall = useTelephonyStore((s) => s.endCall);
	const toggleMute = useTelephonyStore((s) => s.toggleMute);
	const openCallDrawer = useTelephonyStore((s) => s.openCallDrawer);

	const effectiveRole = selectedWorkspaceRole ?? storeRole;
	const effectiveView = currentView ?? storeView;
	const activeCall = activeCallOverride !== undefined ? activeCallOverride : storeCall;

	const [nowMs, setNowMs] = useState(() => Date.now());
	useEffect(() => {
		if (!activeCall) return;
		const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [activeCall]);

	if (effectiveRole === "doctor") return null;
	if (STERILE_CLINICAL_VIEWS.has(String(effectiveView))) return null;
	if (agentState === "dnd" || !activeCall) return null;

	const isRinging = activeCall.status === "ringing";
	const elapsedSec = activeCall.callStartedAt
		? Math.max(0, Math.floor((nowMs - activeCall.callStartedAt) / 1000))
		: 0;
	const callerTitle = activeCall.patientName?.trim() || formatPhoneDisplay(activeCall.phone);

	return (
		<div
			className="w-full h-11 min-h-[44px] px-3 sm:px-4 bg-[var(--paper-soft)] border-b border-[var(--line)] flex items-center justify-between gap-2 text-xs overflow-hidden"
			data-testid="top-ambient-call-capsule"
			role="region"
			aria-label="Активный звонок регистратуры"
		>
			<div className="flex items-center gap-2 min-w-0">
				<DenteBadge tone={isRinging ? "warning" : "success"} dot>
					{isRinging ? "Входящий звонок" : `Линия ${activeLineId} · Разговор`}
				</DenteBadge>
				<span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)] truncate">
					{isRinging ? (
						<PhoneIncoming className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0" />
					) : (
						<PhoneCall className="w-3.5 h-3.5 text-[var(--ok-fg)] shrink-0" />
					)}
					<span className="truncate">{callerTitle}</span>
				</span>
				<span className="hidden sm:inline text-[var(--ink-muted)] font-mono tabular-nums shrink-0">
					{formatPhoneDisplay(activeCall.phone)}
				</span>
				<span className="font-mono tabular-nums text-[var(--ink-muted)] shrink-0">
					{formatDurationTimer(elapsedSec)}
				</span>
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				{isRinging ? (
					<>
						<DenteButton
							variant="primary"
							size="sm"
							type="button"
							onClick={answerCall}
							data-testid="ambient-capsule-answer-btn"
						>
							Ответить
						</DenteButton>
						<DenteButton
							variant="destructive"
							size="sm"
							type="button"
							onClick={rejectCall}
							data-testid="ambient-capsule-reject-btn"
						>
							Сбросить
						</DenteButton>
					</>
				) : (
					<>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={toggleMute}
							aria-label={isMuted ? "Включить микрофон" : "Выключить микрофон"}
						>
							{isMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
						</DenteButton>
						<DenteButton
							variant="destructive"
							size="sm"
							type="button"
							leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
							onClick={() => endCall()}
							data-testid="ambient-capsule-end-btn"
						>
							Завершить
						</DenteButton>
					</>
				)}
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					leftIcon={<UserRound className="w-3.5 h-3.5" />}
					onClick={openCallDrawer}
				>
					Карточка
				</DenteButton>
			</div>
		</div>
	);
};
