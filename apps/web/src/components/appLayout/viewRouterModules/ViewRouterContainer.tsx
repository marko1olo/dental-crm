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
import { getVisibleRailViews, viewsHiddenByFeatureFlags } from "../../../workspaceShellModules/sidebarNavigationData";
import {
	type AppView,
	getFallbackAppView,
	viewLabels,
} from "../../../utils/routeUtils";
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
}): boolean {
	if (params.isAllowedView) return false;
	// Do not prematurely bounce module-gated deep links (e.g. #leads) to #shift
	// before /api/workspace/profile has finished hydrating tenant feature flags.
	if (params.isHiddenByClinicModule && !params.workspaceProfileLoaded) {
		return false;
	}
	return true;
}

export function ViewRouterContainer(props: AppViewRouterProps) {
	const { currentView, dashboard, topBar, toastPortal, activeStaffUser } = props;
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const parsedUserRole = staffRoleSchema.safeParse(activeStaffUser?.role);
	const effectiveRole = parsedUserRole.success ? parsedUserRole.data : selectedWorkspaceRole;
	const clinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode);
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
	});

	useEffect(() => {
		if (!featureFlags.loaded) {
			void ensureWorkspaceProfileLoaded();
		}
	}, [featureFlags.loaded]);

	useEffect(() => {
		if (shouldRedirect) {
			useAppStore.getState().setCurrentView(fallbackView);
		}
	}, [shouldRedirect, fallbackView]);

	const isGridView = isAllowedView && GRID_VIEWS.has(currentView);

	return (
		<section
			className={`workspace view-${currentView}${currentView === "settings" ? " w-full" : ""}`}
			data-active-view={currentView}
			id="workspace-content"
			tabIndex={-1}
			aria-label="Рабочая область"
		>
			{topBar}
			<TrainingSandboxBanner />
			<div id="workspace-inline-notices" className="w-full shrink-0" />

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
							? `Модуль «${viewLabels[currentView as AppView] ?? currentView}» отключён в настройках клиники`
							: "Раздел недоступен для выбранной роли"}
					</h2>
					<p className="text-sm text-[var(--ink-muted)]">
						{isHiddenByClinicModule
							? `У вашей роли есть доступ к разделу «${viewLabels[currentView as AppView] ?? currentView}», но модуль сейчас выключен в параметрах клиники.`
							: `У текущей роли нет прав для просмотра раздела «${viewLabels[currentView as AppView] ?? currentView}».`}
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={() => useAppStore.getState().setCurrentView(fallbackView)}
						>
							{`Перейти в раздел «${viewLabels[fallbackView]}»`}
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
								Настройки модулей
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
