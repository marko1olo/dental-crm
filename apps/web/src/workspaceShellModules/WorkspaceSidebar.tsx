import type { StaffRole } from "@dental/shared";
import { ChevronsLeft, Stethoscope, Tablet } from "lucide-react";
import React, { useMemo } from "react";
import { DenteButton } from "../components/ui/DenteButton";
import { ClinicControlPill } from "../components/headerModules/headerStatus/ClinicControlPill";
import { ThemeQuickAccessWidget } from "../components/workspace/ThemeQuickAccessWidget";
import { ProgressiveSetupChecklistWidget } from "../features/settings-onboarding/onboarding";
import { useWorkspaceProfile } from "../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../lib/demoMode";
import { clientLogger } from "../services/logging/clientLogger";
import { useInventoryStore } from "../store/inventoryStore";
import { useSettingsStore } from "../store/settingsStore";
import { parseStrictFiniteNumber } from "../utils/strictNumberParsing";
import {
	getLocalizedClinicModeTitle,
	getLocalizedViewLabel,
	useTranslation,
} from "../i18n";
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

export function countInventoryDeficitItems(
	items: readonly {
		readonly id?: string | number | undefined;
		readonly stockQuantity?: unknown;
		readonly criticalThreshold?: unknown;
	}[],
): number {
	let deficitCount = 0;
	for (const item of items) {
		const stock = parseStrictFiniteNumber(item.stockQuantity);
		if (stock === null) {
			if (item.stockQuantity !== null && item.stockQuantity !== undefined && item.stockQuantity !== "") {
				clientLogger.warn("[WorkspaceSidebar] Invalid stockQuantity in inventory item", {
					itemId: item.id,
					rawValue: item.stockQuantity,
				});
			}
			continue;
		}
		// Soft Negative Stock (Mandate 8v): negative balance is always deficit even if threshold is missing/corrupt.
		if (stock < 0) {
			deficitCount += 1;
			continue;
		}
		const threshold = parseStrictFiniteNumber(item.criticalThreshold);
		if (threshold === null) {
			if (item.criticalThreshold !== null && item.criticalThreshold !== undefined && item.criticalThreshold !== "") {
				clientLogger.warn("[WorkspaceSidebar] Invalid criticalThreshold in inventory item", {
					itemId: item.id,
					rawValue: item.criticalThreshold,
				});
			}
			continue;
		}
		if (stock <= threshold) {
			deficitCount += 1;
		}
	}
	return deficitCount;
}

export function WorkspaceSidebar({
	currentView,
	onViewIntent,
	role,
	collapsed,
	onToggleCollapsed,
	onLockSession,
	onOpenTabletHandoff,
}: WorkspaceSidebarProps) {
	const { t } = useTranslation("nav");
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const featureFlags = useWorkspaceProfile();
	const hiddenByModules = viewsHiddenByFeatureFlags(featureFlags);
	const allowedViews = getVisibleRailViews(role, clinicMode).filter(
		(view) => !hiddenByModules.includes(view),
	);

	const hiddenByMode = getRailViewsHiddenByMode(role, clinicMode);
	const modeTitle = clinicMode ? getLocalizedClinicModeTitle(clinicMode, t) : null;
	const hiddenSectionNames = hiddenByMode.map((v) => getLocalizedViewLabel(v, t)).join(", ");
	const modeExplanation = modeTitle && hiddenByMode.length > 0
		? t("nav.modeHiddenSections", { mode: modeTitle, sections: hiddenSectionNames })
		: null;

	const storeItems = useInventoryStore((s) => s.items);
	const inventoryItems = storeItems?.length ? storeItems : useInventoryStore.getState().items;
	const reorderItemsCount = useMemo(() => {
		const deficit = countInventoryDeficitItems(inventoryItems);
		return deficit > 0 ? deficit : (isDemoShowcaseMode() ? 3 : 0);
	}, [inventoryItems]);

	return (
		<aside
			className="sidebar bg-[var(--side-bg,var(--paper))] text-[var(--ink)] border-e border-[var(--line)]"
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
				<div className={`sidebar-footer-tier sidebar-footer-tier--top w-full ${collapsed ? "flex flex-col items-center justify-center gap-1.5" : "flex items-center justify-between gap-1.5"}`}>
					<ThemeQuickAccessWidget variant="footer" collapsed={collapsed} />
					<DenteButton
						variant="secondary"
						size="sm"
						className={`sidebar-collapse-button shrink-0 dente-tablet-touch-target ${collapsed ? "w-8 h-8" : ""}`}
						type="button"
						aria-label={collapsed ? t("nav.expandMenu") : t("nav.collapseMenu")}
						title={collapsed ? t("nav.expandMenu") : t("nav.collapseMenu")}
						aria-pressed={collapsed}
						onClick={onToggleCollapsed}
						leftIcon={
							<ChevronsLeft
								aria-hidden="true"
								className={collapsed ? "rotate-180 dente-rtl-mirror-icon dente-rtl-unflip" : "dente-rtl-mirror-icon"}
							/>
						}
					/>
				</div>
				<div className="sidebar-footer-tier sidebar-footer-tier--bottom flex items-center justify-center w-full">
					<ClinicControlPill onLockSession={onLockSession} className="sidebar-control-pill" collapsed={collapsed} />
				</div>
				<ProgressiveSetupChecklistWidget variant="sidebar" role={role} collapsed={collapsed} />
				{onOpenTabletHandoff &&
					!["accountant", "marketer", "dental_technician", "call_center", "call_center_operator"].includes(
						String(role ?? ""),
					) && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						fullWidth={!collapsed}
						data-testid="sidebar-tablet-handoff-btn"
						title={t("nav.tabletHandoffTitle")}
						aria-label={t("nav.tabletHandoffTitle")}
						onClick={onOpenTabletHandoff}
						className={
							collapsed
								? "sidebar-tablet-handoff-btn w-8 h-8 mx-auto dente-tablet-touch-target"
								: "sidebar-tablet-handoff-btn justify-start px-2.5 gap-2 [&>span.truncate]:flex-1 [&>span.truncate]:text-start dente-tablet-touch-target"
						}
						leftIcon={<Tablet className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
					>
						{!collapsed ? t("nav.tabletHandoff") : undefined}
					</DenteButton>
				)}
			</div>
		</aside>
	);
}
