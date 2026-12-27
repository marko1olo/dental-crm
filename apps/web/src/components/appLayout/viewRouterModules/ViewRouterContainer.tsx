/**
 * ViewRouterContainer — Контейнер рабочей области и маршрутизации представлений CRM (Мандат 8b, <= 120 строк).
 */

import React, { useEffect } from "react";
import { staffRoleSchema } from "@dental/shared";
import { ClinicalViewRouter } from "./ClinicalViewRouter";
import { AdministrativeViewRouter } from "./AdministrativeViewRouter";
import { ManagementViewRouter } from "./ManagementViewRouter";
import { useAppStore } from "../../../store/appStore";
import { ensureWorkspaceProfileLoaded, useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { getVisibleRailViews, viewsHiddenByFeatureFlags } from "../../../workspaceShellModules/sidebarNavigationData";
import {
	type AppView,
	getFallbackAppView,
	isAppView,
} from "../../../utils/routeUtils";
import { getLocalizedViewLabel, useTranslation } from "../../../i18n";
import { TrainingSandboxBanner } from "../../../features/settings-onboarding/onboarding";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteButton } from "../../ui";
import type { AppViewRouterProps } from "../types";

const GRID_VIEWS = new Set([
	"schedule",
	"patients",
	"visit",
	"documents",
	"finance",
	"analytics",
	"communications",
]);

export function shouldRedirectDisallowedView(params: {
	readonly isAllowedView: boolean;
	readonly isHiddenByClinicModule: boolean;
	readonly workspaceProfileLoaded: boolean;
	readonly workspaceProfileLoadFailed?: boolean | undefined;
	readonly isRoleHydrated?: boolean | undefined;
	readonly isClinicModeHydrated?: boolean | undefined;
}): boolean {
	if (params.isAllowedView) return false;
	const profileSettled =
		params.workspaceProfileLoaded || Boolean(params.workspaceProfileLoadFailed);
	// Do not prematurely bounce module-gated deep links (e.g. #leads) to #shift
	// before /api/workspace/profile settles (either loaded or failed).
	if (params.isHiddenByClinicModule && !profileSettled) {
		return false;
	}
	// Do not prematurely bounce role/mode-gated deep links (#cashbox, #finance, #warehouse,
	// #settings, #pricelist) while activeStaffUser role or clinicSettings.profile.mode is still hydrating.
	if (
		!profileSettled &&
		(params.isRoleHydrated === false || params.isClinicModeHydrated === false)
	) {
		return false;
	}
	return true;
}

export function ViewRouterContainer(props: AppViewRouterProps) {
	const { t } = useTranslation("nav");
	const { currentView, dashboard, topBar, toastPortal, activeStaffUser } = props;
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const parsedUserRole = staffRoleSchema.safeParse(activeStaffUser?.role);
	const effectiveRole = parsedUserRole.success ? parsedUserRole.data : selectedWorkspaceRole;
	const clinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode);
	const isRoleHydrated = parsedUserRole.success || isDemoShowcaseMode();
	const isClinicModeHydrated = clinicMode !== null;
	const featureFlags = useWorkspaceProfile();
	const hiddenByModules = viewsHiddenByFeatureFlags(featureFlags);
	const roleViews = getVisibleRailViews(effectiveRole, clinicMode);
	const allowedViews = roleViews.filter(
		(v) => !hiddenByModules.includes(v),
	);
	const isHiddenByClinicModule =
		roleViews.includes(currentView as AppView) &&
		hiddenByModules.includes(currentView as AppView);
	const isAllowedView = allowedViews.includes(currentView as AppView);
	const fallbackView = allowedViews[0] ?? getFallbackAppView(effectiveRole, { clinicMode });

	const shouldRedirect = shouldRedirectDisallowedView({
		isAllowedView,
		isHiddenByClinicModule,
		workspaceProfileLoaded: featureFlags.loaded,
		workspaceProfileLoadFailed: featureFlags.loadFailed,
		isRoleHydrated,
		isClinicModeHydrated,
	});

	useEffect(() => {
		if (!featureFlags.loaded && !featureFlags.loadFailed) {
			void ensureWorkspaceProfileLoaded();
		}
	}, [featureFlags.loaded, featureFlags.loadFailed]);

	useEffect(() => {
		if (shouldRedirect) {
			useAppStore.getState().setCurrentView(fallbackView);
		}
	}, [shouldRedirect, fallbackView]);

	const isGridView = isAllowedView && GRID_VIEWS.has(currentView);
	const currentViewLabel = isAppView(currentView)
		? getLocalizedViewLabel(currentView, t)
		: currentView;
	const fallbackViewLabel = getLocalizedViewLabel(fallbackView, t);

	return (
		<section
			className={`workspace view-${currentView}${currentView === "settings" ? " w-full" : ""}`}
			data-active-view={currentView}
			id="workspace-content"
			tabIndex={-1}
			aria-label={t("nav.workspaceArea")}
		>
			{topBar}
			<TrainingSandboxBanner />
			<div id="workspace-inline-notices" className="w-full shrink-0 empty:hidden" />

			{!isAllowedView ? (
				<div
					className="m-6 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs flex flex-col items-start gap-3 max-w-lg"
					role="alert"
					data-testid={
						isHiddenByClinicModule
							? "view-router-module-disabled-card"
							: "view-router-role-restricted-card"
					}
				>
					<h2 className="text-base font-semibold text-[var(--ink)]">
						{isHiddenByClinicModule
							? t("nav.moduleDisabledTitle", { module: currentViewLabel })
							: t("nav.roleRestrictedTitle")}
					</h2>
					<p className="text-sm text-[var(--ink-muted)]">
						{isHiddenByClinicModule
							? t("nav.moduleDisabledBody", { module: currentViewLabel })
							: t("nav.roleRestrictedBody", { module: currentViewLabel })}
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={() => useAppStore.getState().setCurrentView(fallbackView)}
						>
							{t("nav.goToSection", { section: fallbackViewLabel })}
						</DenteButton>
						{isHiddenByClinicModule && allowedViews.includes("settings") ? (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => {
									useAppStore.getState().setCurrentView("settings");
									navigateClinicHash({
										view: "settings",
										subTab: "clinic",
										preserveParams: true,
									});
								}}
							>
								{t("nav.moduleSettingsBtn")}
							</DenteButton>
						) : null}
					</div>
				</div>
			) : (
				<>
					{/* Вне сеточной структуры: смена и снимки */}
					{(currentView === "shift" || currentView === "imaging") && (
						<ClinicalViewRouter {...props} />
					)}

					{/* Рабочая сетка основных клинических и административных экранов */}
					{isGridView && (
						<section className="work-grid page-grid">
							{currentView === "visit" && <ClinicalViewRouter {...props} />}
							<AdministrativeViewRouter {...props} />
							{currentView === "analytics" && <ManagementViewRouter {...props} />}
						</section>
					)}

					{/* Управленческие и сервисные экраны (настройки, склад, маркетинг, лаборатория) */}
					{!isGridView && currentView !== "shift" && currentView !== "imaging" && (
						<ManagementViewRouter {...props} />
					)}
				</>
			)}

			{toastPortal ?? null}
		</section>
	);
}
