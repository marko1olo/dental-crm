import type { StaffRole } from "@dental/shared";
import { ChevronsLeft, Stethoscope, Tablet } from "lucide-react";
import React, { useMemo } from "react";
import { DenteButton } from "../components/ui/index.js";
import { ClinicControlPill } from "../components/headerModules/headerStatus/ClinicControlPill";
import { ThemeQuickAccessWidget } from "../components/workspace/ThemeQuickAccessWidget";
import { ProgressiveSetupChecklistWidget } from "../features/settings-onboarding/onboarding";
import { useWorkspaceProfile } from "../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { useInventoryStore } from "../store/inventoryStore";
import { useSettingsStore } from "../store/settingsStore";
import { type AppView, viewLabels } from "../utils/routeUtils";
import { clinicModeLabels } from "../workspaceUiLabels";
import { SidebarNavList } from "./SidebarNavList";
import {
	getRailViewsHiddenByMode,
	getVisibleRailViews,
	viewsHiddenByFeatureFlags,
} from "./sidebarNavigationData";
import type { WorkspaceSidebarProps } from "./types";

export {
	sidebarIcons,
	actionIcons,
	viewsHiddenByFeatureFlags,
	getVisibleRailViews,
	getRailViewsHiddenByMode,
	sidebarHints,
	collapsedNavLabels,
} from "./sidebarNavigationData";
export { SidebarIcon, ActionIcon } from "./SidebarNavList";

export function WorkspaceSidebar({
	currentView,
	onViewIntent,
	role,
	collapsed,
	onToggleCollapsed,
	onLockSession,
	onOpenTabletHandoff,
}: WorkspaceSidebarProps) {
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const featureFlags = useWorkspaceProfile();
	const hiddenByModules = viewsHiddenByFeatureFlags(featureFlags);
	const allowedViews = getVisibleRailViews(role, clinicMode).filter(
		(view) => !hiddenByModules.includes(view),
	);

	const hiddenByMode = getRailViewsHiddenByMode(role, clinicMode);
	const modeTitle = clinicMode ? clinicModeLabels[clinicMode].title : null;
	const hiddenSectionNames = hiddenByMode.map((v) => viewLabels[v]).join(", ");
	const modeExplanation = modeTitle && hiddenByMode.length > 0
		? `Режим «${modeTitle}» — скрыты: ${hiddenSectionNames}.`
		: null;

	const storeItems = useInventoryStore((s) => s.items);
	const inventoryItems = storeItems?.length ? storeItems : useInventoryStore.getState().items;
	const reorderItemsCount = useMemo(() => {
		const deficit = inventoryItems.filter(
			(i) => (Number(i.stockQuantity) || 0) <= (Number(i.criticalThreshold) || 0) || (Number(i.stockQuantity) || 0) < 0,
		).length;
		return deficit > 0 ? deficit : (isDemoShowcaseMode() ? 3 : 0);
	}, [inventoryItems]);

	return (
		<aside
			className="sidebar bg-[var(--side-bg,var(--paper))] text-[var(--ink)] border-r border-[var(--line)]"
			data-collapsed={collapsed}
		>
			<div className="brand-mark">
				<Stethoscope aria-hidden="true" strokeWidth={1.75} />
				<span>DENTE</span>
			</div>
			<SidebarNavList
				allowedViews={allowedViews}
				currentView={currentView}
				collapsed={collapsed}
				onViewIntent={onViewIntent}
				reorderItemsCount={reorderItemsCount}
			/>
			{modeExplanation && !collapsed && (
				<p className="mt-[0.5rem] px-2 text-[0.6875rem] leading-[1.35] text-[var(--ink-muted,var(--muted))] max-[1140px]:hidden font-medium">
					{modeExplanation}
				</p>
			)}
			<div className="sidebar-footer max-w-full shrink-0 mt-auto flex flex-col gap-1.5 pt-2 pb-1 border-t border-[var(--line)]">
				<div className={`sidebar-footer-tier sidebar-footer-tier--top w-full ${collapsed ? "flex flex-col items-center justify-center gap-1.5" : "flex items-center justify-between gap-1"}`}>
					<ThemeQuickAccessWidget variant="footer" collapsed={collapsed} />
					<DenteButton
						variant="ghost"
						size="sm"
						className="icon-button sidebar-collapse-button"
						type="button"
						aria-label={collapsed ? "Развернуть меню" : "Свернуть меню"}
						title={collapsed ? "Развернуть меню" : "Свернуть меню"}
						aria-pressed={collapsed}
						onClick={onToggleCollapsed}
						leftIcon={<ChevronsLeft aria-hidden="true" className={collapsed ? "rotate-180" : ""} />}
					/>
				</div>
				<div className="sidebar-footer-tier sidebar-footer-tier--bottom flex items-center justify-center w-full">
					<ClinicControlPill onLockSession={onLockSession} className="sidebar-control-pill" collapsed={collapsed} />
				</div>
				<ProgressiveSetupChecklistWidget variant="sidebar" role={role} collapsed={collapsed} />
				{onOpenTabletHandoff && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						data-testid="sidebar-tablet-handoff-btn"
						title="Передать планшет пациенту"
						aria-label="Передать планшет пациенту"
						onClick={onOpenTabletHandoff}
						className="w-full min-h-[44px] dente-tablet-touch-target"
						leftIcon={<Tablet className="w-4 h-4 shrink-0" />}
					>
						{!collapsed ? <span className="nav-copy">Планшет пациенту</span> : null}
					</DenteButton>
				)}
			</div>
		</aside>
	);
}
