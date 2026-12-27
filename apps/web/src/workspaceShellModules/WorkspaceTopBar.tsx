/**
 * DENTE Dental CRM — Workspace TopBar Master Facade (Layer 5)
 * 
 * Mandate 8s (SSOT Componentization), Mandate 8d (Apple HIG 3-Island Shell Standard),
 * Mandate 8e & 8n (Solo Doctor Autonomy & Zero Dead-Ends).
 */

import React, { Suspense, useEffect, useState } from "react";
import { LanQrConnectionModal } from "../components/network/LanQrConnectionModal";
import { LanCitoEmergencyBanner } from "../components/sync/LanCitoEmergencyBanner";
import {
	IncomingCallPopup,
	resolveTelephonyWsUrl,
} from "../components/telephony/IncomingCallPopup";
import { useLanP2P } from "../hooks/useLanP2P";
import { useClinicLocale } from "../i18n";
import { staffRoleChoices } from "../lib/clinicCapabilities";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import { useTelephonyStore } from "../store/telephonyStore";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";
import {
	BranchSelector,
	formatDisplayClinicName,
	formatTopBarDateSentenceCase,
	PerspectiveSwitcher,
	WorkspaceTopBarActions,
	WorkspaceTopBarCommandHub,
	WorkspaceTopBarStatusAndSearch,
	type WorkspaceTopbarProps,
} from "./topBarModules";
import { onClinicEvent } from "../lib/clinicEventBus";

export {
	BranchSelector,
	formatDisplayClinicName,
	IncomingCallPopup,
	PerspectiveSwitcher,
	resolveTelephonyWsUrl,
};

export function WorkspaceTopbar({
	clinicName,
	onGoToDictation,
	onGoToSchedule,
	onReopenOnboarding,
	onRoleChange,
	onViewIntent,
	roleFocusOrder,
	selectedWorkspaceRole,
	showAdministrationTopActions,
	showDoctorVisitShortcut,
	staffRoleLabels,
	todayIso,
	onLockSession,
	onOpenDoctorShiftCockpit,
	onOpenCbctDemo,
	currentView: propCurrentView,
	rightUtilitySlot,
}: WorkspaceTopbarProps) {
	const { staffUiLocale, clinicTimeZone } = useClinicLocale();
	const validDate = (() => {
		if (todayIso && !Number.isNaN(Date.parse(`${todayIso}T12:00:00`))) {
			return new Date(`${todayIso}T12:00:00`);
		}
		return new Date();
	})();
	const rawFormattedDate = new Intl.DateTimeFormat(staffUiLocale, {
		day: "numeric",
		month: "long",
		year: "numeric",
		weekday: "long",
		timeZone: clinicTimeZone,
	}).format(validDate);
	const formattedDate = formatTopBarDateSentenceCase(rawFormattedDate);

	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const availableRoles = staffRoleChoices(
		roleFocusOrder,
		clinicMode,
		selectedWorkspaceRole,
	);
	const activeCall = useTelephonyStore((s) => s.activeCall);
	const isCallDrawerOpen = useTelephonyStore((s) => s.isCallDrawerOpen);
	const agentState = useTelephonyStore((s) => s.agentState);
	const storeCurrentView = useAppStore((s) => s.currentView);
	const effectiveView = propCurrentView ?? storeCurrentView;
	const isFullScreenStudioActive = useUiSurfaceStore(
		(s) => s.isFullScreenStudioActive,
	);

	const [isLanQrOpen, setIsLanQrOpen] = useState(false);
	const { activeCitoAlerts, dismissCitoAlert } = useLanP2P();

	useEffect(() => {
		return onClinicEvent("ui:open-lan-qr", () => {
			setIsLanQrOpen(true);
		});
	}, []);

	const hash = typeof window !== "undefined" ? window.location.hash : "";
	const isSterileZone =
		selectedWorkspaceRole === "doctor" ||
		["visit", "odontogram", "periodontics", "xray", "radiology", "cbct"].includes(String(effectiveView)) ||
		/#(visit|odontogram|periodontics|xray|radiology|cbct)/.test(hash);
	const isDndActive = agentState === "dnd";
	const hideMobileGlobalTopBar = String(effectiveView) === "visit";
	const isIncomingCall = Boolean(
		!isSterileZone &&
			(activeCall || isCallDrawerOpen) &&
			!isDndActive &&
			!isFullScreenStudioActive,
	);

	return (
		<header
			data-active-view={String(effectiveView)}
			data-mobile-hidden={hideMobileGlobalTopBar ? "true" : undefined}
			className={`topbar h-12 min-h-[48px] max-h-[48px] px-2 sm:px-3 min-[1380px]:px-4 ${hideMobileGlobalTopBar ? "hidden md:flex" : "flex"} items-center justify-between gap-1.5 sm:gap-2 min-[1380px]:gap-3 overflow-x-clip overflow-y-visible max-w-full min-w-0 border-b border-[var(--line)] bg-[var(--glass-bg)] backdrop-blur-md sticky top-0 z-25`}
		>
			{/* ОСТРОВ 1: Левый остров — Клинический контекст, Бренд и Кабинет */}
			<WorkspaceTopBarStatusAndSearch
				clinicName={clinicName}
				formattedDate={formattedDate}
				selectedWorkspaceRole={selectedWorkspaceRole}
				staffRoleLabels={staffRoleLabels}
				availableRoles={availableRoles}
				onRoleChange={onRoleChange}
			/>

			{/* ОСТРОВ 2: Центральный остров — Единый Spotlight Command Hub (Ctrl+K) */}
			<WorkspaceTopBarCommandHub />

			{/* ОСТРОВ 3: Правый остров — 1 Primary CTA «+ Запись», Статусы и Меню Профиля */}
			<WorkspaceTopBarActions
				effectiveView={effectiveView}
				onGoToSchedule={onGoToSchedule}
				onGoToDictation={onGoToDictation}
				onViewIntent={onViewIntent}
				showDoctorVisitShortcut={showDoctorVisitShortcut}
				selectedWorkspaceRole={selectedWorkspaceRole}
				onOpenDoctorShiftCockpit={onOpenDoctorShiftCockpit}
				onOpenCbctDemo={onOpenCbctDemo}
				showAdministrationTopActions={showAdministrationTopActions}
				onReopenOnboarding={onReopenOnboarding}
				onOpenLanQr={() => setIsLanQrOpen(true)}
				onLockSession={onLockSession}
			/>

			{rightUtilitySlot ? (
				<div className="hidden md:flex items-center shrink-0">
					{rightUtilitySlot}
				</div>
			) : null}

			{/* Модальное окно подключения смартфона / ассистента */}
			<LanQrConnectionModal
				isOpen={isLanQrOpen}
				onClose={() => setIsLanQrOpen(false)}
				initialRole={selectedWorkspaceRole === "assistant" ? "assistant" : "doctor"}
			/>

			{/* Всплывающий звонок (в режиме врача деликатно сворачивается в капсулу) */}
			{!isFullScreenStudioActive && isIncomingCall ? (
				<Suspense fallback={null}>
					<IncomingCallPopup hideCollapsedCapsule />
				</Suspense>
			) : null}

			{/* Экстренные CITO-вызовы по локальной сети */}
			{activeCitoAlerts.length > 0 ? (
				<LanCitoEmergencyBanner
					alerts={activeCitoAlerts}
					onDismiss={dismissCitoAlert}
					onAcknowledge={dismissCitoAlert}
				/>
			) : null}
		</header>
	);
}

export const WorkspaceTopBar = WorkspaceTopbar;
