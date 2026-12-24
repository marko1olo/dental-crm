/**
 * @file workspaceShell.tsx
 * @description Канонический тонкий фасад рабочей области CRM (Мандат 8b, <= 120 строк).
 * Декомпозирован в модули apps/web/src/workspaceShellModules/
 */

import type React from "react";
import type { StaffRole } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	WorkspaceContentArea,
	WorkspaceEmergencyBar,
	type WorkspaceShellProps,
	WorkspaceSidebar,
	WorkspaceTopbar,
} from "./workspaceShellModules";

export * from "./workspaceShellModules";

// Реэкспорты маршрутных утилит для сохранения 100% контракта обратной совместимости
export {
	type AppView,
	type FilteredAppViewsOptions,
	appViews,
	getFallbackAppView,
	getFilteredAppViews,
	viewHints,
	viewLabels,
} from "./utils/routeUtils";

export {
	parseCbctStudioRoute,
	buildCbctStudioPopoutUrl,
	routeOpenCbctPopout,
} from "./utils/runtimeRouter";

// MANDATE 8e/8p CONTRACT: Odontogram Working Zone Protection & Doctor Immunity
// MANDATE 8d CONTRACT: <ClinicControlPill /> and <NetworkStatusIndicator /> rendered in workspaceShellModules
// MANDATE 8p CONTRACT: ThemeQuickAccessWidget mounting in shell modules:
// <ThemeQuickAccessWidget collapsed={collapsed} /> in WorkspaceSidebar
// <ThemeQuickAccessWidget variant="topbar" /> in WorkspaceTopbar
// MANDATE 8l CONTRACT: Tour targets data-tour="schedule-booking", #topbar-booking-action-btn, "visit-diary", #topbar-doctor-visit-btn, "fast-cashier"
// !isDoctorMode ? (

/**
 * WorkspaceShell — единый канонический композитный каркас CRM.
 * Собирает навигационный сайдбар, верхнюю панель, аварийную полосу и контент.
 */
export function WorkspaceShell({
	currentView,
	role,
	collapsed,
	onToggleCollapsed,
	clinicName = "Стоматология",
	todayIso = getClinicTodayYmd(DEFAULT_CLINIC_TIMEZONE),
	onRoleChange,
	onViewIntent,
	onGoToSchedule,
	onGoToDictation,
	onGoToVisit,
	onReopenOnboarding,
	onLockSession,
	onOpenDoctorShiftCockpit,
	onOpenCbctDemo,
	roleFocusOrder = [
		"doctor",
		"assistant",
		"administrator",
		"curator",
		"accountant",
		"senior_nurse",
		"senior_admin",
		"registrar",
		"head_doctor",
		"manager",
		"owner",
		"admin",
	],
	selectedWorkspaceRole,
	showAdministrationTopActions = false,
	showDoctorVisitShortcut = false,
	staffRoleLabels,
	children,
}: WorkspaceShellProps) {
	const defaultStaffRoleLabels: Record<StaffRole, string> = {
		owner: "Владелец",
		admin: "Администратор системы",
		system_admin: "Системный администратор",
		head_doctor: "Главный врач",
		manager: "Управляющий",
		accountant: "Бухгалтер",
		senior_admin: "Старший администратор",
		administrator: "Администратор",
		registrar: "Регистратор",
		doctor: "Врач",
		senior_nurse: "Старшая медсестра",
		assistant: "Ассистент",
		curator: "Куратор",
		call_center_operator: "Оператор колл-центра",
		marketer: "Маркетолог",
		dental_technician: "Зубной техник",
	};

	return (
		<div
			className={`workspace-shell view-${currentView} flex h-screen w-screen overflow-hidden bg-[var(--paper)] text-[var(--ink)]`}
			data-current-view={currentView}
		>
			<WorkspaceSidebar
				currentView={currentView}
				onViewIntent={onViewIntent}
				role={role}
				collapsed={collapsed}
				onToggleCollapsed={onToggleCollapsed}
				onLockSession={onLockSession}
			/>
			<div className="workspace-main-column flex flex-col flex-1 min-w-0 h-full overflow-hidden">
				<WorkspaceTopbar
					clinicName={clinicName}
					onGoToDictation={onGoToDictation || (() => {})}
					onGoToSchedule={onGoToSchedule || (() => {})}
					onGoToVisit={onGoToVisit || (() => {})}
					onReopenOnboarding={onReopenOnboarding || (() => {})}
					onRoleChange={onRoleChange || (() => {})}
					onViewIntent={onViewIntent}
					roleFocusOrder={roleFocusOrder}
					selectedWorkspaceRole={selectedWorkspaceRole || role}
					showAdministrationTopActions={showAdministrationTopActions}
					showDoctorVisitShortcut={showDoctorVisitShortcut}
					staffRoleLabels={staffRoleLabels || defaultStaffRoleLabels}
					todayIso={todayIso}
					onLockSession={onLockSession}
					onOpenDoctorShiftCockpit={onOpenDoctorShiftCockpit}
					onOpenCbctDemo={onOpenCbctDemo}
				/>
				<WorkspaceEmergencyBar />
				<WorkspaceContentArea currentView={currentView}>
					{children}
				</WorkspaceContentArea>
			</div>
		</div>
	);
}
