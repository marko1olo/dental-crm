import React from "react";
import { useShallow } from "zustand/react/shallow";
import { preloadWorkspaceView } from "../../workspacePreload";
import { WorkspaceSidebar, type AppView } from "../../workspaceShell";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { MobileTabBar, type MobileTabBarProps } from "../layout/MobileTabBar";
import { useTranslation } from "../../i18n";
import type { AppSidebarProps } from "./types";

export const AppSidebar = React.memo(function AppSidebar(props: AppSidebarProps) {
	const { t } = useTranslation("nav");
	const {
		shellCurrentView,
		shellSelectedWorkspaceRole,
		shellSidebarCollapsed,
		shellToggleSidebarCollapsed,
	} = useClinicShellStore(
		useShallow((s) => ({
			shellCurrentView: s.currentView,
			shellSelectedWorkspaceRole: s.selectedWorkspaceRole,
			shellSidebarCollapsed: s.sidebarCollapsed,
			shellToggleSidebarCollapsed: s.toggleSidebarCollapsed,
		})),
	);

	const {
		currentView = shellCurrentView,
		selectedWorkspaceRole = shellSelectedWorkspaceRole,
		sidebarCollapsed = shellSidebarCollapsed,
		toggleSidebarCollapsed = shellToggleSidebarCollapsed,
		handleLockSession,
		onOpenTabletHandoff,
	} = props;

	return (
		<>
			<a className="skip-link" href="#workspace-content">
				{t("nav.skipToWorkspace")}
			</a>
			<WorkspaceSidebar
				currentView={currentView as AppView}
				onViewIntent={preloadWorkspaceView}
				role={selectedWorkspaceRole}
				collapsed={sidebarCollapsed}
				onToggleCollapsed={toggleSidebarCollapsed}
				onLockSession={handleLockSession}
				onOpenTabletHandoff={onOpenTabletHandoff}
			/>
		</>
	);
});

export const AppMobileTabBar = React.memo(function AppMobileTabBar(props: MobileTabBarProps) {
	return <MobileTabBar {...props} />;
});

