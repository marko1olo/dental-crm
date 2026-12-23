/**
 * DENTE Dental CRM — Right Island: Primary CTA, Silent Statuses & User Profile Pill (Layer 4)
 * 
 * Mandate 8d (Apple HIG / Studio Clinical Standard), Mandate 8e (Solo Doctor Autonomy),
 * Mandate 8n (1-3 Chairs Sovereignty).
 */

import React, { useState } from "react";
import { formatKopecksToRub } from "@dental/shared/money";
import {
	Activity,
	AlertOctagon,
	ChevronDown,
	ClipboardCheck,
	HelpCircle,
	Lock,
	Moon,
	Plus,
	QrCode,
	Shield,
	Sparkles,
	TrendingUp,
	User,
	UserCheck,
} from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DentePopover } from "../../components/ui/DentePopover";
import { clientLogger } from "../../services/logging/clientLogger";
import { NotificationBell } from "../../components/notifications/NotificationBell";
import { useDoctorTodayEarnings } from "../../hooks/useDoctorTodayEarnings";
import { togglePatientPrivacyShield } from "../../lib/chairsideErgonomics";
import { workspaceTopbarLabels } from "../../workspaceUiLabels";
import type { WorkspaceTopBarActionsProps } from "./workspaceTopBarTypes";
import { useTelephonyStore } from "../../store/telephonyStore";
import { TelephonyHeaderCapsule } from "../../components/telephony/headerCapsule";
import { ChairsideQuickSwitchModal } from "../../components/auth/ChairsideQuickSwitchModal";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

function toggleTheme(): void {
	if (typeof document === "undefined") return;
	const isDark =
		document.documentElement.classList.contains("dark") ||
		document.documentElement.getAttribute("data-theme") === "dark";
	const next = isDark ? "light" : "dark";
	document.documentElement.setAttribute("data-theme", next);
	document.body.setAttribute("data-theme", next);
	if (next === "dark") {
		document.documentElement.classList.add("dark");
		document.documentElement.classList.remove("light");
		document.body.classList.add("dark");
		document.body.classList.remove("light");
	} else {
		document.documentElement.classList.remove("dark");
		document.documentElement.classList.add("light");
		document.body.classList.remove("dark");
		document.body.classList.add("light");
	}
	try {
		localStorage.setItem("dente_theme", next);
	} catch (storageErr: unknown) {
		clientLogger.warn("[WorkspaceTopBarActions] Failed to persist theme preference", storageErr, { module: "TopBar" });
	}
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
	const [isProfileOpen, setIsProfileOpen] = useState(false);
	const [isQuickSwitchOpen, setIsQuickSwitchOpen] = useState(false);
	const doctorTodayEarningsQuery = useDoctorTodayEarnings(
		selectedWorkspaceRole === "doctor",
	);
	const doctorTodaySummary = doctorTodayEarningsQuery.summary;

	const hashView =
		typeof window !== "undefined"
			? window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0]?.toLowerCase() ?? ""
			: "";
	const isScheduleView =
		String(effectiveView) === "schedule" || hashView === "schedule";

	return (
		<div className="top-actions">
			{/* 1. Глобальная кнопка записи: спокойный Secondary / Soft-Accent (h-9 / 36px ПК, >=44px моб.),
			    чтобы на каждом экране сохранялся строго 1 Primary CTA; скрыта на экране расписания */}
			<DenteButton
				variant="secondary"
				size="md"
				className={`border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--accent-text)] hover:bg-[var(--teal-soft)] hover:border-[var(--primary)] max-sm:px-0 max-sm:min-w-[44px] max-sm:gap-0 px-3 sm:px-3.5 ${isScheduleView ? "hidden" : ""}`}
				style={isScheduleView ? { display: "none" } : undefined}
				data-hidden={isScheduleView ? "true" : undefined}
				aria-hidden={isScheduleView ? true : undefined}
				tabIndex={isScheduleView ? -1 : undefined}
				type="button"
				id="topbar-booking-action-btn"
				data-tour="schedule-booking"
				aria-label={workspaceTopbarLabels.book.label}
				title={workspaceTopbarLabels.book.title}
				onPointerEnter={() => onViewIntent?.("schedule", "hover")}
				onPointerLeave={() => onViewIntent?.("schedule", "cancel")}
				onFocus={() => onViewIntent?.("schedule", "hover")}
				onBlur={() => onViewIntent?.("schedule", "cancel")}
				onTouchStart={() => onViewIntent?.("schedule", "hover")}
				onClick={onGoToSchedule}
				leftIcon={<Plus className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			>
				<span className="hidden sm:inline">{workspaceTopbarLabels.book.label}</span>
			</DenteButton>

			{/* 2. Быстрый переход в дневник приёма для врача у кресла (на мобилке есть в таб-баре) */}
			{showDoctorVisitShortcut ? (
				<DenteButton
					variant="secondary"
					size="sm"
					className="compact-top-button max-md:hidden"
					type="button"
					id="topbar-doctor-visit-btn"
					data-tour="visit-diary"
					title={workspaceTopbarLabels.visit.title}
					onPointerEnter={() => onViewIntent?.("visit", "hover")}
					onPointerLeave={() => onViewIntent?.("visit", "cancel")}
					onFocus={() => onViewIntent?.("visit", "hover")}
					onBlur={() => onViewIntent?.("visit", "cancel")}
					onTouchStart={() => onViewIntent?.("visit", "hover")}
					onClick={onGoToDictation}
					leftIcon={<ClipboardCheck aria-hidden="true" />}
				>
					<span>{workspaceTopbarLabels.visit.label}</span>
				</DenteButton>
			) : null}

			{/* 2.5. Вызов клинического ассистента у кресла */}
			<DenteButton
				variant="secondary"
				size="sm"
				className="max-sm:hidden max-xl:px-0 max-xl:min-w-[44px] max-xl:gap-0"
				type="button"
				id="topbar-ai-agent-btn"
				data-testid="topbar-ai-agent-btn"
				aria-label={workspaceTopbarLabels.copilot.label}
				title={workspaceTopbarLabels.copilot.title}
				onClick={() => {
					if (typeof window !== "undefined") {
						if (window.__denteCopilot) {
							window.__denteCopilot.toggle();
						} else {
							emitClinicEvent("copilot:toggle");
						}
						emitClinicEvent("copilot:open");
					}
				}}
				leftIcon={<Sparkles className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				<span className="hidden xl:inline">{workspaceTopbarLabels.copilot.label}</span>
			</DenteButton>

			{/* 2.55. SOS Экстренная помощь у кресла (Ctrl+Alt+E) */}
			<DenteButton
				variant="secondary"
				size="sm"
				className="max-sm:hidden max-xl:px-0 max-xl:min-w-[44px] max-xl:gap-0"
				type="button"
				id="topbar-emergency-rescue-btn"
				data-testid="topbar-emergency-rescue-btn"
				aria-label={workspaceTopbarLabels.emergency.label}
				title="Экстренная помощь у кресла (Ctrl+Alt+E)"
				onClick={() => {
					useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" });
				}}
				leftIcon={<AlertOctagon className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
			>
				<span className="hidden xl:inline">{workspaceTopbarLabels.emergency.label}</span>
			</DenteButton>

			{/* 2.58. Живой счётчик дневного заработка врача */}
			{selectedWorkspaceRole === "doctor" ? (
				<DenteButton
					variant="secondary"
					size="sm"
					className="compact-top-button max-sm:hidden font-mono tracking-tight tabular-nums"
					type="button"
					id="topbar-doctor-today-earnings-btn"
					data-testid="topbar-doctor-today-earnings-btn"
					title={workspaceTopbarLabels.todayEarnings.title}
					onClick={() => {
						onOpenDoctorShiftCockpit?.();
					}}
					leftIcon={<TrendingUp className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
				>
					<span>
						{workspaceTopbarLabels.todayEarnings.formatLabel(
							formatKopecksToRub(doctorTodaySummary?.earnedTodayKopecks ?? 0),
						)}
					</span>
				</DenteButton>
			) : null}

			{/* 2.6. Единая Ambient Header Capsule телефонии и софтфона (Zero Floating Blobs) */}
			{/* topbar-chairside-telephony-btn min-h-[32px] h-8 */}
			<TelephonyHeaderCapsule id="topbar-chairside-telephony-btn" className="h-8 min-h-[32px]" />

			{/* 3. Тихий статус уведомлений */}
			<NotificationBell />

			{/* 3.5. Контекстная База знаний с иллюстрациями (F1): на <640px доступна в меню профиля, чтобы не резать заголовок клиники */}
			<DenteButton
				variant="ghost"
				size="sm"
				className="max-sm:hidden w-8 h-8 min-h-[32px] px-0 max-md:w-11 max-md:h-11 max-md:min-w-[44px] max-md:min-h-[44px]"
				type="button"
				id="topbar-knowledge-base-btn"
				data-testid="topbar-knowledge-base-btn"
				aria-label="База знаний и справка (F1)"
				title="База знаний со схемами по текущему разделу (F1)"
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
					widthPx={220}
					ariaLabel="Меню профиля"
					trigger={
						<DenteButton
							variant="secondary"
							size="sm"
							className="max-xl:px-0 max-xl:min-w-[44px] max-xl:gap-0 xl:px-3"
							type="button"
							id="topbar-profile-btn"
							data-testid="topbar-profile-btn"
							aria-label={workspaceTopbarLabels.profile.label}
							title={workspaceTopbarLabels.profile.title}
							onClick={() => setIsProfileOpen((v) => !v)}
							aria-expanded={isProfileOpen}
							leftIcon={<User className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
							rightIcon={<ChevronDown className="w-3 h-3 opacity-60 hidden xl:inline" aria-hidden="true" />}
						>
							<span className="hidden xl:inline">{workspaceTopbarLabels.profile.label}</span>
						</DenteButton>
					}
				>
					<div className="flex flex-col gap-1" role="menu">
						{selectedWorkspaceRole === "doctor" ? (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start text-left"
								type="button"
								data-testid="topbar-doctor-cockpit-btn"
								title={workspaceTopbarLabels.doctorCockpit.title}
								onClick={() => {
									setIsProfileOpen(false);
									onOpenDoctorShiftCockpit?.();
								}}
								leftIcon={<Activity className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
							>
								{workspaceTopbarLabels.doctorCockpit.label}
							</DenteButton>
						) : null}

						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start text-left"
							type="button"
							id="topbar-patient-privacy-btn"
							data-testid="topbar-patient-privacy-btn"
							title={workspaceTopbarLabels.patientScreen.title}
							onClick={() => {
								setIsProfileOpen(false);
								togglePatientPrivacyShield();
							}}
							leftIcon={<Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							{workspaceTopbarLabels.patientScreen.label}
						</DenteButton>

						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start text-left"
							type="button"
							id="topbar-lan-qr-connect-btn"
							data-testid="topbar-lan-qr-connect-btn"
							title={workspaceTopbarLabels.lanQr.title}
							onClick={() => {
								setIsProfileOpen(false);
								onOpenLanQr();
							}}
							leftIcon={<QrCode className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
						>
							{workspaceTopbarLabels.lanQr.label}
						</DenteButton>

						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start text-left"
							type="button"
							id="topbar-profile-knowledge-base-btn"
							data-testid="topbar-profile-knowledge-base-btn"
							title="База знаний со схемами по текущему разделу (F1)"
							onClick={() => {
								setIsProfileOpen(false);
								useModalOrchestratorStore.getState().openStudio({
									kind: "knowledge_base",
									initialTab: String(effectiveView || "quick_start"),
								});
							}}
							leftIcon={<HelpCircle className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
						>
							База знаний и справка
						</DenteButton>

						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start text-left"
							type="button"
							title={workspaceTopbarLabels.theme.title}
							onClick={() => {
								setIsProfileOpen(false);
								toggleTheme();
							}}
							leftIcon={<Moon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							{workspaceTopbarLabels.theme.label}
						</DenteButton>

						{showAdministrationTopActions ? (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start text-left"
								type="button"
								title={workspaceTopbarLabels.setup.title}
								onClick={() => {
									setIsProfileOpen(false);
									onReopenOnboarding?.();
								}}
								leftIcon={<ClipboardCheck aria-hidden="true" />}
							>
								{workspaceTopbarLabels.setup.label}
							</DenteButton>
						) : null}

						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="justify-start text-left"
							type="button"
							id="topbar-switch-role-btn"
							data-testid="topbar-switch-role-btn"
							title={workspaceTopbarLabels.switchRole.title}
							onClick={() => {
								setIsProfileOpen(false);
								setIsQuickSwitchOpen(true);
							}}
							leftIcon={<UserCheck className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
						>
							{workspaceTopbarLabels.switchRole.label}
						</DenteButton>

						{onLockSession ? (
							<DenteButton
								variant="ghost"
								size="sm"
								fullWidth
								className="justify-start text-left"
								type="button"
								title={workspaceTopbarLabels.lock.title}
								onClick={() => {
									setIsProfileOpen(false);
									onLockSession();
								}}
								leftIcon={<Lock aria-hidden="true" />}
							>
								{workspaceTopbarLabels.lock.label}
							</DenteButton>
						) : null}
					</div>
				</DentePopover>
			</div>

			{/* Модальное окно быстрой смены врача по PIN */}
			<ChairsideQuickSwitchModal
				isOpen={isQuickSwitchOpen}
				onClose={() => setIsQuickSwitchOpen(false)}
			/>
		</div>
	);
}
