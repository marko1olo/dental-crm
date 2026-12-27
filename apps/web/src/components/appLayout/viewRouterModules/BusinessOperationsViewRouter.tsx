/**
 * BusinessOperationsViewRouter — Настройки, маркетинг, склад и сканер документов (Мандат 8b, <= 120 строк).
 */

import React, { Suspense } from "react";
import type { StaffMember } from "@dental/shared";
import type { SettingsStaffUser } from "../../../views/settingsView/types";
import { lazyWithRetry } from "../../../lib/lazyWithRetry";
import { viewLabels } from "../../../workspaceShell";
import { AppLoadingState } from "../../../AppBootState";
import { WorkspaceRouteErrorBoundary } from "../../../workspaceRouteErrorBoundary";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { hasCapability, resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { DenteButton } from "../../ui";
import { getLocalizedViewLabel, useTranslation } from "../../../i18n";
import type { AppViewRouterProps } from "../types";

const SettingsView = lazyWithRetry(() =>
	import("../../../SettingsView").then((m) => ({ default: m.SettingsView })),
);
const MarketingView = lazyWithRetry(() =>
	import("../../../MarketingView").then((m) => ({ default: m.MarketingView })),
);
const InventoryView = lazyWithRetry(() =>
	import("../../InventoryView").then((m) => ({ default: m.InventoryView })),
);
const ScannerView = lazyWithRetry(() =>
	import("../../../ScannerView").then((m) => ({ default: m.ScannerView })),
);

export function BusinessOperationsViewRouter({
	currentView,
	dashboard,
	activeStaffUser,
	activePatient,
	clinicProfileDraft,
	appLogicValue,
}: AppViewRouterProps) {
	const { t } = useTranslation("nav");
	const featureFlags = useWorkspaceProfile();
	const clinicMode = resolveClinicMode(dashboard?.clinicSettings?.profile?.mode);
	const allowMarketing = hasCapability(clinicMode, "marketingSection") && featureFlags.hasMarketingModule !== false;

	if (currentView === "settings") {
		const rawStaff =
			activeStaffUser ??
			dashboard?.clinicSettings?.staff?.find((s: StaffMember) => s.role === "owner") ??
			dashboard?.clinicSettings?.staff?.find((s: StaffMember) => s.role === "doctor") ??
			dashboard?.clinicSettings?.staff?.[0] ??
			null;
		const defaultStaff: SettingsStaffUser | null = rawStaff
			? {
					id: rawStaff.id,
					role: typeof rawStaff.role === "string" ? rawStaff.role : undefined,
					fullName: typeof rawStaff.fullName === "string" ? rawStaff.fullName : undefined,
					email: typeof rawStaff.email === "string" ? rawStaff.email : null,
					phone: typeof rawStaff.phone === "string" ? rawStaff.phone : null,
					active: typeof rawStaff.active === "boolean" ? rawStaff.active : undefined,
				}
			: null;

		return (
			<WorkspaceRouteErrorBoundary view="settings" label={getLocalizedViewLabel("settings", t) || viewLabels.settings} panelClassName="settings-zone max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:shadow-none" panelId="settings">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("settings", t) })} />}>
					<SettingsView activeStaffUser={defaultStaff} activePatient={activePatient} {...(appLogicValue ?? {})} />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "marketing") {
		if (!allowMarketing) {
			return (
				<div className="m-6 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs flex flex-col items-start gap-3 max-w-lg" role="alert">
					<h2 className="text-base font-semibold text-[var(--ink)]">{t("nav.marketingDisabledTitle")}</h2>
					<p className="text-sm text-[var(--ink-muted)]">{t("nav.marketingDisabledBody")}</p>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={() => useAppStore.getState().setCurrentView("schedule")}
					>
						{t("nav.goToScheduleBtn")}
					</DenteButton>
				</div>
			);
		}
		return (
			<WorkspaceRouteErrorBoundary view="marketing" label={getLocalizedViewLabel("marketing", t)} panelClassName="panel marketing-panel" panelId="marketing">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("marketing", t) })} />}>
					<MarketingView
						clinicName={dashboard?.clinicName || t("common.clinicFallback")}
						clinicPhone={typeof clinicProfileDraft?.phone === "string" ? clinicProfileDraft.phone : ""}
					/>
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "inventory") {
		return (
			<WorkspaceRouteErrorBoundary view="inventory" label={getLocalizedViewLabel("inventory", t) || viewLabels.inventory} panelClassName="inventory-panel border-0 bg-transparent p-0 shadow-none" panelId="inventory">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("inventory", t) })} />}>
					<InventoryView organizationId={dashboard?.clinicSettings?.profile?.organizationId ?? ""} />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "scanner" || (currentView as string) === "sterilization" || (currentView as string) === "sanpin") {
		return (
			<WorkspaceRouteErrorBoundary view="scanner" label={getLocalizedViewLabel("scanner", t) || viewLabels.scanner} panelClassName="panel scanner-panel" panelId="scanner">
				<Suspense fallback={<AppLoadingState message={t("nav.loadingNamedSection", { section: getLocalizedViewLabel("scanner", t) })} />}>
					<ScannerView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}
