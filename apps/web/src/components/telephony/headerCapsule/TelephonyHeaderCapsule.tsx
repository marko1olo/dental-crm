import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Headphones, PhoneCall, PhoneIncoming, PhoneOff } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import { useTranslation } from "../../../i18n";
import { subscribeClinicHashRoute } from "../../../router/hashRouteBus";
import { formatDurationTimer, isTelephonyAtsConnected, useTelephonyStore, type IncomingCallPayload } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";
import { TelephonySoftphonePopover } from "./TelephonySoftphonePopover";

export interface TelephonyHeaderCapsuleProps {
	className?: string;
	id?: string;
	activeCall?: IncomingCallPayload | null;
	isPopupExpanded?: boolean;
}

export function TelephonyHeaderCapsule({
	className,
	id = "topbar-chairside-telephony-btn",
	activeCall: propActiveCall,
	isPopupExpanded: propIsPopupExpanded,
}: TelephonyHeaderCapsuleProps): React.JSX.Element | null {
	const { t } = useTranslation("nav");
	const [isOpen, setIsOpen] = useState(false);
	const [isMobile, setIsMobile] = useState(false);
	const [hash, setHash] = useState(() => (typeof window !== "undefined" ? window.location.hash : ""));
	const [popoverPos, setPopoverPos] = useState<{ top: number; right: number } | null>(null);
	const capsuleRef = useRef<HTMLDivElement | null>(null);
	const portalRef = useRef<HTMLDivElement | null>(null);

	const selectedWorkspaceRoleHook = useAppStore((s) => s.selectedWorkspaceRole);
	const selectedWorkspaceRole =
		typeof window === "undefined"
			? useAppStore.getState().selectedWorkspaceRole
			: selectedWorkspaceRoleHook;
	const currentViewHook = useAppStore((s) => s.currentView);
	const currentView =
		typeof window === "undefined"
			? useAppStore.getState().currentView
			: currentViewHook;

	const storeActiveCall = useTelephonyStore((s) => s.activeCall);
	const activeCall = propActiveCall !== undefined ? propActiveCall : storeActiveCall;
	const storeAgentState = useTelephonyStore((s) => s.agentState);
	const agentState =
		typeof window === "undefined"
			? useTelephonyStore.getState().agentState
			: storeAgentState;
	const storeSipStatus = useTelephonyStore((s) => s.sipStatus);
	const sipStatus =
		typeof window === "undefined"
			? useTelephonyStore.getState().sipStatus
			: storeSipStatus;
	const isAtsConnected = isTelephonyAtsConnected(sipStatus);
	const activeLineId = useTelephonyStore((s) => s.activeLineId);
	const answerCall = useTelephonyStore((s) => s.answerCall);
	const rejectCall = useTelephonyStore((s) => s.rejectCall);
	const endCall = useTelephonyStore((s) => s.endCall);

	useEffect(() => {
		return subscribeClinicHashRoute((snap) => setHash(snap.hash));
	}, []);

	useEffect(() => {
		const checkMobile = () => setIsMobile(window.innerWidth < 768);
		checkMobile();
		window.addEventListener("resize", checkMobile);
		return () => window.removeEventListener("resize", checkMobile);
	}, []);

	const updatePopoverPos = useCallback(() => {
		const el = capsuleRef.current;
		if (!el || typeof window === "undefined") return;
		const rect = el.getBoundingClientRect();
		setPopoverPos({
			top: Math.min(window.innerHeight - 16, Math.max(8, rect.bottom + 8)),
			right: Math.max(8, window.innerWidth - rect.right),
		});
	}, []);

	useLayoutEffect(() => {
		if (!isOpen || isMobile) return;
		updatePopoverPos();
	}, [isOpen, isMobile, updatePopoverPos]);

	useEffect(() => {
		if (!isOpen) return;
		const handleClickOutside = (e: MouseEvent) => {
			if (!(e.target instanceof Node)) return;
			if (capsuleRef.current?.contains(e.target) || portalRef.current?.contains(e.target)) {
				return;
			}
			setIsOpen(false);
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsOpen(false);
		};
		const handleReposition = () => {
			if (!isMobile) updatePopoverPos();
		};
		window.addEventListener("mousedown", handleClickOutside);
		window.addEventListener("keydown", handleKeyDown);
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, true);
		return () => {
			window.removeEventListener("mousedown", handleClickOutside);
			window.removeEventListener("keydown", handleKeyDown);
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
		};
	}, [isOpen, isMobile, updatePopoverPos]);

	// Streamline Header Capsule & Prevent UI competition:
	// When full-sized IncomingCallPopup banner is expanded on screen, do not duplicate
	// answer/reject buttons inside capsule and give caller name adequate breathing room.
	// Binds directly to reactive Zustand store without fragile DOM MutationObserver cargo cult.
	// Keep all hooks unconditional before any early return (React 19 Rules of Hooks / W15-UI-01).
	const isStorePopupExpanded = useTelephonyStore((s) => s.isIncomingCallPopupExpanded);
	const resolvedStorePopupExpanded =
		typeof window === "undefined"
			? useTelephonyStore.getState().isIncomingCallPopupExpanded
			: isStorePopupExpanded;

	// Mandate 8v & 8e: Doctor sterile zone & chairside chart immunity.
	// Telephony is completely silent and hidden for doctor role or during clinical visit screens.
	const sterileViews = new Set(["visit", "odontogram", "periodontics", "xray", "radiology", "cbct"]);
	const isSterileZone =
		selectedWorkspaceRole === "doctor" ||
		(Boolean(currentView) && sterileViews.has(String(currentView))) ||
		/#(visit|odontogram|periodontics|xray|radiology|cbct)/.test(hash);

	if (isSterileZone) {
		return null;
	}

	const isRinging = activeCall?.status === "ringing";
	const isAnswered = Boolean(activeCall && activeCall.status !== "ringing");
	const durationSeconds = activeCall?.callStartedAt ? Math.floor((Date.now() - activeCall.callStartedAt) / 1000) : 0;
	const isFullBannerActive = propIsPopupExpanded !== undefined ? propIsPopupExpanded : resolvedStorePopupExpanded;
	const shouldShowActionButtons = isRinging && !isFullBannerActive;

	const dotClass = activeCall
		? isRinging
			? isAtsConnected
				? "bg-[var(--ok-fg)]"
				: "bg-[var(--muted)] opacity-60"
			: "bg-[var(--primary-text)]"
		: !isAtsConnected
			? "bg-[var(--muted)] opacity-60"
			: agentState === "online"
				? "bg-[var(--ok-fg)]"
				: agentState === "dnd"
					? "bg-[var(--bad-fg)]"
					: "bg-[var(--warn-fg)]";

	const buttonStyle = activeCall
		? isAtsConnected
			? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-fg)] font-medium shadow-xs"
			: "border-[var(--line-strong)] bg-[var(--paper-soft)] text-[var(--ink)] font-medium shadow-xs"
		: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)]";

	const idleLabel = !isAtsConnected
		? t("nav.topbarPhoneLabel")
		: agentState === "online"
			? t("nav.topbarPhoneLabel")
			: agentState === "dnd"
				? t("nav.ccAgentBusy")
				: t("nav.ccAgentPause");

	const idleTitle = isAtsConnected
		? t("nav.topbarPhoneOnlineTitle")
		: "АТС не подключена";

	return (
		<div className="relative inline-flex items-center rounded-lg bg-[var(--paper)]" ref={capsuleRef}>
			<div
				id={id}
				data-testid="topbar-chairside-telephony-btn"
				data-telephony-header-capsule="true"
				data-ats-connected={isAtsConnected ? "true" : "false"}
				className={`hidden md:inline-flex h-8 min-h-[32px] ${shouldShowActionButtons || isAnswered ? "pe-1.5" : "pe-0"} ps-0 rounded-lg items-center gap-1.5 text-xs transition-all border select-none ${buttonStyle} ${className || ""}`}
				title={activeCall ? t("nav.topbarPhoneActiveTitle", { caller: activeCall.patientName || activeCall.phone }) : idleTitle}
			>
				<DenteButton
					variant="ghost"
					size="sm"
					type="button"
					onClick={() => setIsOpen((prev) => !prev)}
					aria-expanded={isOpen}
					aria-haspopup="dialog"
					aria-label={
						activeCall
							? t("nav.topbarPhoneActiveTitle", { caller: activeCall.patientName || activeCall.phone })
							: idleTitle
					}
					leftIcon={
						<span className="inline-flex items-center gap-1.5 shrink-0">
							<span className="relative flex h-2 w-2 shrink-0">
								<span className={`relative inline-flex rounded-full h-2 w-2 ${dotClass}`} />
							</span>
							{activeCall ? (
								isRinging ? (
									<PhoneIncoming className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
								) : (
									<PhoneCall className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								)
							) : (
								<Headphones className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
							)}
						</span>
					}
					className={`h-8 min-h-[32px] ${activeCall ? "px-2.5" : "max-[1559px]:px-2 min-[1560px]:px-2.5 max-[1559px]:gap-0"} rounded-lg bg-transparent border-none text-inherit font-inherit outline-hidden`}
				>
					<span
						className={`${activeCall ? "inline" : "hidden min-[1560px]:inline"} truncate font-medium transition-all ${
							isFullBannerActive
								? "max-w-[200px] sm:max-w-[300px]"
								: "max-w-[140px] sm:max-w-[190px]"
						}`}
					>
						{activeCall
							? isAnswered
								? `${activeCall.patientName ? `${activeCall.patientName} (${formatDurationTimer(durationSeconds)})` : formatDurationTimer(durationSeconds)}`
								: activeCall.patientName || activeCall.phone || t("nav.topbarPhoneIncomingFallback")
							: idleLabel}
					</span>
				</DenteButton>

				{/* 1-Click Fast Actions for Receptionist within the Top Ambient Event Capsule (hidden when full IncomingCallPopup is expanded on screen) */}
				{shouldShowActionButtons && (
					<div className="inline-flex items-center gap-1 ps-1 ms-0.5 border-s border-[var(--line)]">
						<DenteButton
							variant="primary"
							size="sm"
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								answerCall();
							}}
							data-testid="header-capsule-answer-btn"
							className="h-6 min-h-0 px-2 py-0.5 rounded-md text-[11px] font-semibold"
							title={t("nav.topbarPhoneAnswerTitle")}
						>
							{t("nav.topbarPhoneAnswerBtn")}
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								rejectCall();
							}}
							data-testid="header-capsule-reject-btn"
							leftIcon={<PhoneOff className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
							className="h-6 w-6 min-w-0 min-h-0 px-1 rounded-md text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]"
							title={t("nav.topbarPhoneRejectTitle")}
							aria-label={t("nav.topbarPhoneRejectTitle")}
						/>
					</div>
				)}

				{isAnswered && (
					<div className="inline-flex items-center ps-1 ms-0.5 border-s border-[var(--line)]">
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							onClick={(e) => {
								e.stopPropagation();
								endCall();
							}}
							data-testid="header-capsule-end-btn"
							leftIcon={<PhoneOff className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
							className="h-6 w-6 min-w-0 min-h-0 px-1 rounded-md text-[var(--bad-fg)] hover:bg-[var(--bad-bg)]"
							title={t("nav.topbarPhoneEndTitle")}
							aria-label={t("nav.topbarPhoneEndTitle")}
						/>
					</div>
				)}
			</div>

			{isOpen && typeof document !== "undefined" && createPortal(
				isMobile ? (
					<div ref={portalRef}>
						<TelephonySoftphonePopover
							onClose={() => setIsOpen(false)}
							isMobile={true}
						/>
					</div>
				) : (
					<div
						ref={portalRef}
						style={{
							position: "fixed",
							top: `${popoverPos?.top ?? 56}px`,
							right: `${popoverPos?.right ?? 16}px`,
							zIndex: 50,
						}}
					>
						<TelephonySoftphonePopover
							onClose={() => setIsOpen(false)}
							isMobile={false}
							isStandalone={true}
						/>
					</div>
				),
				document.body,
			)}
		</div>
	);
}
