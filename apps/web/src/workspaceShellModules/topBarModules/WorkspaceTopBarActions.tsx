/**
 * DENTE Dental CRM — Right Island: Primary CTA, Silent Statuses & User Profile Pill (Layer 4)
 * 
 * Mandate 8d (Apple HIG / Studio Clinical Standard), Mandate 8e (Solo Doctor Autonomy),
 * Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { useEffect, useRef, useState } from "react";
import {
	Activity,
	AlertCircle,
	CalendarPlus,
	ChevronDown,
	ClipboardCheck,
	HelpCircle,
	Lock,
	Moon,
	Plus,
	QrCode,
	Shield,
	ShieldAlert,
	Sparkles,
	SlidersHorizontal,
	TrendingUp,
	User,
	UserCheck,
	Volume2,
	VolumeX,
} from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DentePopover } from "../../components/ui/DentePopover";
import { ClinicControlCenterPopover } from "../../components/headerModules/headerStatus/ClinicControlCenterPopover";
import { useClinicSystemStatus } from "../../components/headerModules/headerStatus/useClinicSystemStatus";
import { toggleTheme } from "../../components/appLayout/topBarModules/themeToggleHelper";
import { NotificationBell } from "../../components/notifications/NotificationBell";
import { useDoctorTodayEarnings } from "../../hooks/useDoctorTodayEarnings";
import { useAudioFeedback } from "../../hooks/useAudioFeedback";
import type { DoctorTodayEarningsSummary, StaffRole } from "@dental/shared";
import { useClinicLocale } from "../../i18n";
import { isPatientPrivacyShieldActive, togglePatientPrivacyShield } from "../../lib/chairsideErgonomics";
import type { WorkspaceTopBarActionsProps } from "./workspaceTopBarTypes";
import { useTelephonyStore } from "../../store/telephonyStore";
import { TelephonyHeaderCapsule } from "../../components/telephony/headerCapsule";
import { ChairsideQuickSwitchModal } from "../../components/auth/ChairsideQuickSwitchModal";
import { emitClinicEvent, onClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

function MobileClinicControlCenterSheet({
	onClose,
	onLockSession,
}: {
	readonly onClose: () => void;
	readonly onLockSession?: (() => void) | undefined;
}) {
	const popoverRef = useRef<HTMLElement | null>(null);
	const mobileSystemStatus = useClinicSystemStatus();
	return (
		<ClinicControlCenterPopover
			isOpen={true}
			status={mobileSystemStatus}
			onClose={onClose}
			onLockSession={onLockSession}
			popoverRef={popoverRef}
		/>
	);
}

export function openGlobalCopilot(): void {
	if (typeof window === "undefined") return;
	if (window.__denteCopilot) {
		window.__denteCopilot.toggle();
	} else {
		emitClinicEvent("copilot:toggle");
	}
	emitClinicEvent("copilot:open");
}

export interface WorkspaceTopBarProfileMenuProps {
	readonly effectiveView: WorkspaceTopBarActionsProps["effectiveView"];
	readonly selectedWorkspaceRole: StaffRole;
	readonly showAdministrationTopActions: boolean;
	readonly onOpenDoctorShiftCockpit?: (() => void) | undefined;
	readonly onOpenMobileControl: () => void;
	readonly onOpenLanQr: () => void;
	readonly onReopenOnboarding?: (() => void) | undefined;
	readonly onOpenQuickSwitch: () => void;
	readonly onLockSession?: (() => void) | undefined;
	readonly isPrivacyShieldActive?: boolean | undefined;
	readonly isSoundEnabled?: boolean | undefined;
	readonly onToggleSound?: (() => void) | undefined;
	readonly onClose: () => void;
	readonly t: ReturnType<typeof useClinicLocale>["t"];
}

export function WorkspaceTopBarProfileMenu({
	effectiveView,
	selectedWorkspaceRole,
	showAdministrationTopActions,
	onOpenDoctorShiftCockpit,
	onOpenMobileControl,
	onOpenLanQr,
	onReopenOnboarding,
	onOpenQuickSwitch,
	onLockSession,
	isPrivacyShieldActive = false,
	isSoundEnabled = true,
	onToggleSound,
	onClose,
	t,
}: WorkspaceTopBarProfileMenuProps) {
	return (
		<div className="flex flex-col gap-1" role="menu">
			{selectedWorkspaceRole === "doctor" ? (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-start"
					type="button"
					data-testid="topbar-doctor-cockpit-btn"
					title={t("nav.topbarDoctorCockpitTitle")}
					onClick={() => {
						onClose();
						onOpenDoctorShiftCockpit?.();
					}}
					leftIcon={<Activity className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
				>
					{t("nav.topbarDoctorCockpit")}
				</DenteButton>
			) : null}

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start md:hidden"
				type="button"
				id="topbar-mobile-control-center-btn"
				data-testid="mobile-clinic-control-center-trigger"
				title={t("nav.topbarControlCenterTitle")}
				onClick={() => {
					onClose();
					onOpenMobileControl();
				}}
				leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarControlCenter")}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start sm:hidden"
				type="button"
				id="topbar-mobile-ai-agent-btn"
				data-testid="topbar-mobile-ai-agent-btn"
				title={t("nav.topbarCopilotTitle")}
				onClick={() => {
					onClose();
					openGlobalCopilot();
				}}
				leftIcon={<Sparkles className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarCopilot")}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start sm:hidden"
				type="button"
				id="topbar-mobile-emergency-btn"
				data-testid="topbar-mobile-emergency-btn"
				title={t("nav.topbarSosTitle")}
				onClick={() => {
					onClose();
					useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" });
				}}
				leftIcon={<AlertCircle className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarSos")}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className={`justify-start text-start ${isPrivacyShieldActive ? "bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold" : ""}`}
				type="button"
				id="topbar-patient-privacy-btn"
				data-testid="topbar-patient-privacy-btn"
				aria-pressed={isPrivacyShieldActive}
				title={t("nav.topbarPatientScreenTitle")}
				onClick={() => {
					onClose();
					togglePatientPrivacyShield();
				}}
				leftIcon={<Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarPatientScreen")}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start"
				type="button"
				id="topbar-lan-qr-connect-btn"
				data-testid="topbar-lan-qr-connect-btn"
				title={t("nav.topbarLanQrTitle")}
				onClick={() => {
					onClose();
					onOpenLanQr();
				}}
				leftIcon={<QrCode className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarLanQr")}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start"
				type="button"
				id="topbar-profile-knowledge-base-btn"
				data-testid="topbar-profile-knowledge-base-btn"
				title={t("nav.topbarKnowledgeBaseTitle")}
				onClick={() => {
					onClose();
					useModalOrchestratorStore.getState().openStudio({
						kind: "knowledge_base",
						initialTab: String(effectiveView || "quick_start"),
					});
				}}
				leftIcon={<HelpCircle className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarKnowledgeBase")}
			</DenteButton>

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start"
				type="button"
				title={t("nav.topbarThemeTitle")}
				onClick={() => {
					onClose();
					toggleTheme();
				}}
				leftIcon={<Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
			>
				{t("common.themeLabel")}
			</DenteButton>

			{onToggleSound ? (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-start"
					type="button"
					aria-pressed={!isSoundEnabled}
					aria-label={isSoundEnabled ? t("nav.topbarSoundMute") : t("nav.topbarSoundUnmute")}
					title={isSoundEnabled ? t("nav.topbarSoundOnTitle") : t("nav.topbarSoundOffTitle")}
					data-testid="topbar-sound-mute-btn"
					onClick={() => {
						onToggleSound();
					}}
					leftIcon={
						isSoundEnabled ? (
							<Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						) : (
							<VolumeX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
						)
					}
				>
					{isSoundEnabled ? t("nav.topbarSoundOnTitle") : t("nav.topbarSoundOffTitle")}
				</DenteButton>
			) : null}

			{showAdministrationTopActions ? (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-start"
					type="button"
					title={t("nav.topbarSetupTitle")}
					onClick={() => {
						onClose();
						onReopenOnboarding?.();
					}}
					leftIcon={<ClipboardCheck aria-hidden="true" />}
				>
					{t("nav.topbarSetup")}
				</DenteButton>
			) : null}

			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-start"
				type="button"
				id="topbar-switch-role-btn"
				data-testid="topbar-switch-role-btn"
				title={t("nav.topbarSwitchRoleTitle")}
				onClick={() => {
					onClose();
					onOpenQuickSwitch();
				}}
				leftIcon={<UserCheck className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				{t("nav.topbarSwitchRole")}
			</DenteButton>

			{onLockSession ? (
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					className="justify-start text-start"
					type="button"
					title={t("nav.topbarLockTitle")}
					onClick={() => {
						onClose();
						onLockSession();
					}}
					leftIcon={<Lock aria-hidden="true" />}
				>
					{t("nav.topbarLock")}
				</DenteButton>
			) : null}
		</div>
	);
}

export type DoctorTodayEarningsBadgeState =
	| { readonly kind: "amount"; readonly label: string }
	| { readonly kind: "error"; readonly label: string };

export function resolveDoctorTodayEarningsBadge(params: {
	readonly role: StaffRole;
	readonly summary: DoctorTodayEarningsSummary | null;
	readonly commissionRateConfigured: boolean | null;
	readonly error?: string | null | undefined;
	readonly formatMoney: (kopecks: number) => string;
}): DoctorTodayEarningsBadgeState | null {
	if (params.role !== "doctor") {
		return null;
	}
	if (params.error) {
		return { kind: "error", label: "—" };
	}
	if (params.summary === null) {
		return null;
	}
	const earned = params.summary.earnedTodayKopecks;
	// 0 kopecks is shown honestly only when a commission rate is explicitly configured on server;
	// unconfigured/missing-rate doctors stay silent (0px noise, 8bi/8ba).
	if (earned <= 0 && params.commissionRateConfigured !== true) {
		return null;
	}
	const formatted = params.formatMoney(earned).replace(/\u200F/g, "");
	return { kind: "amount", label: earned > 0 ? `+${formatted}` : formatted };
}

export function WorkspaceTopBarActions({
	effectiveView,
	onGoToSchedule,
	onGoToDictation,
	onViewIntent,
	showDoctorVisitShortcut,
	selectedWorkspaceRole,
	onOpenDoctorShiftCockpit,
	showAdministrationTopActions,
	onReopenOnboarding,
	onOpenLanQr,
	onLockSession,
}: WorkspaceTopBarActionsProps) {
	const { t, formatMoney } = useClinicLocale();
	const [isProfileOpen, setIsProfileOpen] = useState(false);
	const [isQuickSwitchOpen, setIsQuickSwitchOpen] = useState(false);
	const [isMobileControlOpen, setIsMobileControlOpen] = useState(false);
	const [isPrivacyShieldActive, setIsPrivacyShieldActive] = useState<boolean>(() => isPatientPrivacyShieldActive());
	const { isEnabled: isSoundEnabled, toggleEnabled: toggleSoundEnabled } = useAudioFeedback();

	useEffect(() => {
		return onClinicEvent("ui:privacy-shield-toggled", (detail) => {
			if (detail && typeof detail === "object" && "active" in detail && typeof detail.active === "boolean") {
				setIsPrivacyShieldActive(detail.active);
			}
		});
	}, []);
	const doctorTodayEarningsQuery = useDoctorTodayEarnings(
		selectedWorkspaceRole === "doctor",
	);
	const earnedTodayBadge = resolveDoctorTodayEarningsBadge({
		role: selectedWorkspaceRole,
		summary: doctorTodayEarningsQuery.summary,
		commissionRateConfigured: doctorTodayEarningsQuery.commissionRateConfigured,
		error: doctorTodayEarningsQuery.error,
		formatMoney,
	});

	const hashView =
		typeof window !== "undefined"
			? window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0]?.toLowerCase() ?? ""
			: "";
	const isScheduleView =
		String(effectiveView) === "schedule" || hashView === "schedule";

	return (
		<div className="top-actions shrink-0">
			{/* 1. Глобальная кнопка записи: спокойный Secondary / Soft-Accent (h-9 / 36px ПК, >=44px моб.),
			    чтобы на каждом экране сохранялся строго 1 Primary CTA; скрыта на экране расписания */}
			<DenteButton
				variant="secondary"
				size="md"
				className={`border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--accent-text)] hover:bg-[var(--teal-soft)] hover:border-[var(--primary)] max-sm:border-[var(--line)] max-sm:bg-[var(--paper)] max-sm:text-[var(--ink-muted)] max-sm:hover:text-[var(--ink)] max-sm:px-0 max-sm:min-w-[44px] max-sm:gap-0 px-3 sm:px-3.5 ${isScheduleView ? "hidden" : ""}`}
				style={isScheduleView ? { display: "none" } : undefined}
				data-hidden={isScheduleView ? "true" : undefined}
				aria-hidden={isScheduleView ? true : undefined}
				tabIndex={isScheduleView ? -1 : undefined}
				type="button"
				id="topbar-booking-action-btn"
				data-tour="schedule-booking"
				aria-label={t("nav.topbarBook")}
				title={t("nav.topbarBookTitle")}
				onPointerEnter={() => onViewIntent?.("schedule", "hover")}
				onPointerLeave={() => onViewIntent?.("schedule", "cancel")}
				onFocus={() => onViewIntent?.("schedule", "hover")}
				onBlur={() => onViewIntent?.("schedule", "cancel")}
				onTouchStart={() => onViewIntent?.("schedule", "hover")}
				onClick={onGoToSchedule}
				leftIcon={
					String(effectiveView) === "patients" ? (
						<CalendarPlus className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
					) : (
						<Plus className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
					)
				}
			>
				<span className="hidden sm:inline">{t("nav.topbarBook")}</span>
			</DenteButton>

			{/* 2. Быстрый переход в дневник приёма для врача у кресла (на мобилке есть в таб-баре) */}
			{showDoctorVisitShortcut ? (
				<DenteButton
					variant="secondary"
					size="sm"
					className="compact-top-button max-md:hidden max-[1379px]:w-8 max-[1379px]:min-w-[32px] max-[1379px]:px-0 max-[1379px]:gap-0 max-[1180px]:min-w-[44px] min-[1380px]:px-2.5"
					type="button"
					id="topbar-doctor-visit-btn"
					data-tour="visit-diary"
					aria-label={t("nav.topbarVisit")}
					title={t("nav.topbarVisitTitle")}
					onPointerEnter={() => onViewIntent?.("visit", "hover")}
					onPointerLeave={() => onViewIntent?.("visit", "cancel")}
					onFocus={() => onViewIntent?.("visit", "hover")}
					onBlur={() => onViewIntent?.("visit", "cancel")}
					onTouchStart={() => onViewIntent?.("visit", "hover")}
					onClick={onGoToDictation}
					leftIcon={<ClipboardCheck aria-hidden="true" />}
				>
					<span className="hidden min-[1380px]:inline">{t("nav.topbarVisit")}</span>
				</DenteButton>
			) : null}

			{/* 2.5. Вызов клинического ассистента у кресла */}
			<DenteButton
				variant="secondary"
				size="sm"
				className="max-sm:hidden max-[1379px]:w-8 max-[1379px]:min-w-[32px] max-[1379px]:px-0 max-[1379px]:gap-0 max-[1180px]:min-w-[44px] min-[1380px]:px-2.5"
				type="button"
				id="topbar-ai-agent-btn"
				data-testid="topbar-ai-agent-btn"
				aria-label={t("nav.topbarCopilot")}
				title={t("nav.topbarCopilotTitle")}
				onClick={openGlobalCopilot}
				leftIcon={<Sparkles className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				<span className="hidden min-[1380px]:inline">{t("nav.topbarCopilot")}</span>
			</DenteButton>

			{/* 2.55. SOS Экстренная помощь у кресла (Ctrl+Alt+E) */}
			<DenteButton
				variant="ghost"
				size="sm"
				className="max-sm:hidden max-[1559px]:w-8 max-[1559px]:min-w-[32px] max-[1559px]:px-0 max-[1559px]:gap-0 max-[1180px]:min-w-[44px] min-[1560px]:px-2.5 text-[var(--ink-muted)] hover:text-[var(--ink)]"
				type="button"
				id="topbar-emergency-rescue-btn"
				data-testid="topbar-emergency-rescue-btn"
				aria-label={t("nav.topbarSos")}
				title={t("nav.topbarSosTitle")}
				onClick={() => {
					useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" });
				}}
				leftIcon={<ShieldAlert className="w-4 h-4 text-current shrink-0" aria-hidden="true" />}
			>
				<span className="hidden min-[1560px]:inline">{t("nav.topbarSos")}</span>
			</DenteButton>

			{/* 2.58. Живой счётчик дневного заработка врача (3 состояния: сумма / честный прочерк с повтором при сбое / 0px при null/демо/403) */}
			{earnedTodayBadge !== null ? (
				<DenteButton
					variant="secondary"
					size="sm"
					className="compact-top-button max-sm:hidden font-mono tracking-tight tabular-nums"
					type="button"
					id="topbar-doctor-today-earnings-btn"
					data-testid="topbar-doctor-today-earnings-btn"
					data-earnings-state={earnedTodayBadge.kind}
					title={
						earnedTodayBadge.kind === "error"
							? t("nav.retryLoad")
							: t("nav.topbarTodayEarningsTitle")
					}
					aria-label={
						earnedTodayBadge.kind === "error"
							? t("nav.retryLoad")
							: undefined
					}
					onClick={() => {
						if (earnedTodayBadge.kind === "error") {
							void doctorTodayEarningsQuery.refresh();
							return;
						}
						onOpenDoctorShiftCockpit?.();
					}}
					leftIcon={<TrendingUp className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
				>
					<span>
						<bdi dir="ltr">{earnedTodayBadge.label}</bdi>{" "}
						{t("nav.topbarTodayWord")}
					</span>
				</DenteButton>
			) : null}

			{/* 2.6. Единая Ambient Header Capsule телефонии и софтфона (Zero Floating Blobs) */}
			{/* topbar-chairside-telephony-btn min-h-[32px] h-8 */}
			<TelephonyHeaderCapsule id="topbar-telephony-btn" className="h-8 min-h-[32px]" />

			{/* 3. Тихий статус уведомлений */}
			<NotificationBell staffRole={selectedWorkspaceRole} />

			{/* 3.5. Индикатор активного режима «Экран пациента» (0px в обычном режиме, никогда не размывается) */}
			{isPrivacyShieldActive ? (
				<DenteButton
					variant="secondary"
					size="sm"
					className="max-sm:hidden w-8 min-w-[32px] px-0 gap-0 border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--primary-text)]"
					type="button"
					id="privacy-shield-active-indicator"
					data-testid="privacy-shield-active-indicator"
					aria-pressed={true}
					aria-label={t("nav.topbarPatientScreenTitle")}
					title={t("nav.topbarPatientScreenTitle")}
					onClick={() => togglePatientPrivacyShield(false)}
					leftIcon={<Shield className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
				/>
			) : null}

			{/* 3.6. Контекстная База знаний с иллюстрациями (F1): на <640px доступна в меню профиля, чтобы не резать заголовок клиники */}
			<DenteButton
				variant="ghost"
				size="sm"
				className="max-sm:hidden w-8 h-8 min-h-[32px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px]"
				type="button"
				id="topbar-knowledge-base-btn"
				data-testid="topbar-knowledge-base-btn"
				aria-label={t("nav.topbarKnowledgeBaseAria")}
				title={t("nav.topbarKnowledgeBaseTitle")}
				onClick={() => {
					useModalOrchestratorStore.getState().openStudio({
						kind: "knowledge_base",
						initialTab: String(effectiveView || "quick_start"),
					});
				}}
				leftIcon={<HelpCircle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />}
			/>

			{/* 4. Меню Профиля (User Profile Pill): на мобилке сенсорная иконка 44x44px */}
			<div className="relative inline-block">
				<DentePopover
					open={isProfileOpen}
					onOpenChange={setIsProfileOpen}
					align="end"
					widthPx={268}
					className="min-w-[232px] max-w-[calc(100vw-24px)] bg-[var(--paper-strong)]"
					ariaLabel={t("nav.topbarProfileMenu")}
					trigger={
						<DenteButton
							variant="secondary"
							size="sm"
							className="max-[1559px]:w-8 max-[1559px]:min-w-[32px] max-[1559px]:px-0 max-[1559px]:gap-0 max-[1180px]:min-w-[44px] min-[1560px]:px-3"
							type="button"
							id="topbar-profile-btn"
							data-testid="topbar-profile-btn"
							aria-label={t("nav.topbarProfile")}
							title={t("nav.topbarProfileTitle")}
							onClick={() => setIsProfileOpen((v) => !v)}
							aria-expanded={isProfileOpen}
							leftIcon={<User className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
							rightIcon={<ChevronDown className="w-3 h-3 opacity-60 hidden min-[1560px]:inline" aria-hidden="true" />}
						>
							<span className="hidden min-[1560px]:inline">{t("nav.topbarProfile")}</span>
						</DenteButton>
					}
				>
					<WorkspaceTopBarProfileMenu
						effectiveView={effectiveView}
						selectedWorkspaceRole={selectedWorkspaceRole}
						showAdministrationTopActions={Boolean(showAdministrationTopActions)}
						onOpenDoctorShiftCockpit={onOpenDoctorShiftCockpit}
						onOpenMobileControl={() => setIsMobileControlOpen(true)}
						onOpenLanQr={onOpenLanQr}
						onReopenOnboarding={onReopenOnboarding}
						onOpenQuickSwitch={() => setIsQuickSwitchOpen(true)}
						onLockSession={onLockSession}
						isPrivacyShieldActive={isPrivacyShieldActive}
						isSoundEnabled={isSoundEnabled}
						onToggleSound={toggleSoundEnabled}
						onClose={() => setIsProfileOpen(false)}
						t={t}
					/>
				</DentePopover>
			</div>

			{/* Мобильный лист пульта клиники (на <=840px сайдбар скрыт; опрос сети стартует только при открытии) */}
			{isMobileControlOpen ? (
				<div className="md:hidden">
					<MobileClinicControlCenterSheet
						onClose={() => setIsMobileControlOpen(false)}
						onLockSession={onLockSession}
					/>
				</div>
			) : null}

			{/* Модальное окно быстрой смены врача по PIN */}
			<ChairsideQuickSwitchModal
				isOpen={isQuickSwitchOpen}
				onClose={() => setIsQuickSwitchOpen(false)}
			/>
		</div>
	);
}
