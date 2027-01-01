import React, { useRef, useState, useEffect } from "react";
import { Headphones, PhoneCall, PhoneOff, Volume2, VolumeX, X } from "lucide-react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { useTelephonyStore, formatDurationTimer, isTelephonyAtsConnected } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import { TelephonyPopoverDialer } from "./TelephonyPopoverDialer";
import { TelephonyPopoverHistory } from "./TelephonyPopoverHistory";
import { initiateOutboundCall } from "../initiateOutboundCall";
import { LiveCallAudioVisualizer } from "../LiveCallAudioVisualizer";
import { getSharedTelephonyAudioStreamManager } from "../../../store/telephonyModules/telephonyAudioStreamManager";
import { useShallow } from "zustand/react/shallow";

const AGENT_STATES = [
	{ id: "online" as const, label: "Онлайн", dot: "bg-[var(--ok-fg)]", active: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]" },
	{ id: "dnd" as const, label: "Занят", dot: "bg-[var(--bad-fg)]", active: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]" },
	{ id: "pause" as const, label: "Пауза", dot: "bg-[var(--warn-fg)]", active: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]" },
];

export interface TelephonySoftphonePopoverProps {
	onClose: () => void;
	isMobile?: boolean;
	isStandalone?: boolean;
	className?: string;
}

export function TelephonySoftphonePopover({ onClose, isMobile, isStandalone, className }: TelephonySoftphonePopoverProps): React.JSX.Element {
	const tel = useTelephonyStore(useShallow((s) => s));
	const effectiveSipStatus =
		typeof window === "undefined"
			? useTelephonyStore.getState().sipStatus
			: tel.sipStatus;
	const isAtsConnected = isTelephonyAtsConnected(effectiveSipStatus);
	const [activeTab, setActiveTab] = useState<"dialer" | "history">("dialer");
	const [dialNumber, setDialNumber] = useState("");
	const dialInputRef = useRef<HTMLInputElement | null>(null);

	const handleStartCall = (phone: string) => {
		void initiateOutboundCall({ phone, patientName: "Исходящий звонок" });
		showToast(`Набор номера: ${phone}`, "info");
	};

	useEffect(() => {
		if (tel.activeCall) {
			const streamMgr = getSharedTelephonyAudioStreamManager();
			void streamMgr.acquireLocalAudioStream();
			streamMgr.ensurePeerConnection();
		}
		return () => {
			if (!useTelephonyStore.getState().activeCall) {
				try {
					getSharedTelephonyAudioStreamManager().dispose();
				} catch (disposeErr: unknown) {
					clientLogger.warn("[TelephonySoftphonePopover] Failed to dispose audio stream manager", disposeErr);
				}
			}
		};
	}, [tel.activeCall]);

	const containerClass = isMobile
		? `fixed inset-x-0 bottom-0 rounded-t-[24px] bg-[var(--paper-strong)] border-t border-[var(--line-strong)] shadow-2xl z-[50] p-4 flex flex-col gap-3 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] animate-in slide-in-from-bottom duration-200 overflow-x-clip max-w-[100vw] ${className || ""}`
		: isStandalone
		? `relative w-84 sm:w-92 rounded-2xl bg-[var(--paper-strong)] border border-[var(--line-strong)] shadow-2xl backdrop-blur-xl p-3 z-50 flex flex-col gap-2.5 animate-in fade-in zoom-in-95 duration-150 ${className || ""}`
		: `absolute right-0 top-full mt-2 w-84 sm:w-92 rounded-2xl bg-[var(--paper-strong)] border border-[var(--line-strong)] shadow-2xl backdrop-blur-xl p-3 z-50 flex flex-col gap-2.5 animate-in fade-in slide-in-from-top-1 duration-150 ${className || ""}`;

	return (
		<div
			className={containerClass}
			role="dialog"
			aria-label="Софтфон телефонии"
			data-testid="telephony-softphone-popover"
			data-telephony-softphone-popover="true"
		>
			{isMobile && <div className="w-9 h-[5px] rounded-full bg-[var(--line-strong,var(--line))] mx-auto -mt-1 mb-1.5 shrink-0" aria-hidden="true" />}
			<div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--line)]">
				<div className="flex items-center gap-1.5">
					<span
						className={`inline-block w-2 h-2 rounded-full shrink-0 ${isAtsConnected ? "bg-[var(--ok-fg)]" : "bg-[var(--muted)] opacity-60"}`}
						title={isAtsConnected ? "АТС подключена" : "АТС не подключена"}
						data-testid="softphone-ats-status-dot"
					/>
					<Headphones size={15} className="text-[var(--primary-text)]" />
					<span className="text-xs font-bold text-[var(--ink)]">{isAtsConnected ? `АТС · Л${tel.activeLineId}` : "АТС не подключена"}</span>
				</div>
				<div className="flex items-center gap-1">
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => tel.switchLine(tel.activeLineId === 1 ? 2 : 1)} className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-[36px] md:h-8 md:w-auto px-2.5 py-0.5 text-[11px] font-mono shrink-0" title="Переключить линию">
						Л{tel.activeLineId}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={tel.toggleMute}
						leftIcon={tel.isMuted ? <VolumeX size={14} className="text-[var(--danger)]" /> : <Volume2 size={14} />}
						className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 px-0"
						title={tel.isMuted ? "Включить звук" : "Выключить звук"}
						aria-label={tel.isMuted ? "Включить звук" : "Выключить звук"}
					/>
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={onClose}
						leftIcon={<X size={16} />}
						className="min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 px-0 hover:bg-[var(--danger-soft)] text-[var(--ink-muted)] hover:text-[var(--danger)]"
						title="Закрыть софтфон"
						aria-label="Закрыть"
					/>
				</div>
			</div>

			<div className="grid grid-cols-3 gap-1">
				{AGENT_STATES.map((st) => {
					const dotClass =
						st.id === "online" && !isAtsConnected
							? "bg-[var(--muted)] opacity-60"
							: st.dot;
					const activeClass =
						st.id === "online" && !isAtsConnected
							? "bg-[var(--paper-soft)] text-[var(--ink)] border-[var(--line-strong)]"
							: st.active;
					return (
						<DenteButton
							key={st.id}
							variant="secondary"
							size="sm"
							type="button"
							onClick={() => tel.setAgentState(st.id)}
							leftIcon={<span className={`w-2 h-2 rounded-full ${dotClass}`} />}
							className={`min-h-[48px] md:min-h-[32px] px-2 py-1 text-xs font-bold ${
								tel.agentState === st.id
									? activeClass
									: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-subtle)]"
							}`}
						>
							{st.label}
						</DenteButton>
					);
				})}
			</div>

			{tel.activeCall && (
				<div className="flex flex-col gap-2 p-2.5 rounded-xl bg-[var(--teal-surface)] border border-[var(--teal-border)]">
					<div className="flex items-center justify-between gap-2">
						<div className="min-w-0">
							<p className="text-xs font-bold text-[var(--ink)] truncate">{tel.activeCall.patientName || tel.activeCall.phone}</p>
							<p className="text-[11px] font-mono text-[var(--primary-text)] font-bold">{formatDurationTimer(Math.floor((Date.now() - (tel.activeCall.callStartedAt || Date.now())) / 1000))}</p>
						</div>
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							type="button"
							leftIcon={<PhoneOff size={13} />}
							onClick={() => {
								const call = tel.activeCall;
								const isAnswered = Boolean(
									call && (call.status === "answered" || call.status === "connected" || ("isAnswered" in call && Boolean(call.isAnswered)))
								);
								if (isAnswered) {
									tel.endCall();
								} else {
									tel.rejectCall();
								}
								showToast("Вызов завершен", "info");
							}}
							className="min-h-[44px] md:min-h-[32px] px-3 bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs font-bold shrink-0"
							title="Завершить звонок"
							aria-label="Завершить звонок"
						>
							Завершить звонок
						</DenteButton>
					</div>
					<LiveCallAudioVisualizer isCallActive={Boolean(tel.activeCall)} isMuted={tel.isMuted} volume={1.0} />
				</div>
			)}

			<div className="flex border-b border-[var(--line)]">
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => setActiveTab("dialer")}
					className={`flex-1 min-h-[44px] md:min-h-[32px] rounded-none py-1.5 text-xs font-bold text-center border-b-2 ${
						activeTab === "dialer"
							? "border-[var(--primary)] text-[var(--primary-text)]"
							: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
					}`}
				>
					Набор
				</DenteButton>
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => setActiveTab("history")}
					className={`flex-1 min-h-[44px] md:min-h-[32px] rounded-none py-1.5 text-xs font-bold text-center border-b-2 ${
						activeTab === "history"
							? "border-[var(--primary)] text-[var(--primary-text)]"
							: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]"
					}`}
				>
					Журнал ({tel.callHistory.length})
				</DenteButton>
			</div>

			{activeTab === "dialer" ? (
				<TelephonyPopoverDialer dialNumber={dialNumber} onDialNumberChange={setDialNumber} onStartCall={handleStartCall} dialInputRef={dialInputRef} />
			) : (
				<TelephonyPopoverHistory history={tel.callHistory} onRedial={(p) => { setDialNumber(p); setActiveTab("dialer"); }} onOpenDrawer={() => { tel.openCallDrawer(); onClose(); }} />
			)}
		</div>
	);
}
