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
			<WorkspaceRouteErrorBoundary view="settings" label={viewLabels.settings} panelClassName="settings-zone max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:shadow-none" panelId="settings">
				<Suspense fallback={<AppLoadingState message="Загрузка настроек..." />}>
					<SettingsView activeStaffUser={defaultStaff} activePatient={activePatient} {...(appLogicValue ?? {})} />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "marketing") {
		if (!allowMarketing) {
			return (
				<div className="m-6 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 shadow-xs flex flex-col items-start gap-3 max-w-lg" role="alert">
					<h2 className="text-base font-semibold text-[var(--ink)]">Раздел маркетинга отключён</h2>
					<p className="text-sm text-[var(--ink-muted)]">Продвижение и массовые кампании скрыты в режиме соло-врача или настройках модулей.</p>
					<button
						type="button"
						onClick={() => useAppStore.getState().setCurrentView("schedule")}
						className="h-9 px-3.5 rounded-lg text-sm font-medium bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] shadow-sm inline-flex items-center justify-center shrink-0 cursor-pointer"
					>
						Перейти в расписание
					</button>
				</div>
			);
		}
		return (
			<WorkspaceRouteErrorBoundary view="marketing" label="Маркетинг/SEO" panelClassName="panel marketing-panel" panelId="marketing">
				<Suspense fallback={<AppLoadingState message="Загрузка маркетинга..." />}>
					<MarketingView
						clinicName={dashboard?.clinicName || "Стоматология ДЕНТЕ Премиум"}
						clinicPhone={typeof clinicProfileDraft?.phone === "string" ? clinicProfileDraft.phone : ""}
					/>
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "inventory") {
		return (
			<WorkspaceRouteErrorBoundary view="inventory" label={viewLabels.inventory} panelClassName="inventory-panel border-0 bg-transparent p-0 shadow-none" panelId="inventory">
				<Suspense fallback={<AppLoadingState message="Загрузка склада..." />}>
					<InventoryView organizationId={dashboard?.clinicSettings?.profile?.organizationId ?? ""} />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	if (currentView === "scanner" || (currentView as string) === "sterilization" || (currentView as string) === "sanpin") {
		return (
			<WorkspaceRouteErrorBoundary view="scanner" label={viewLabels.scanner} panelClassName="panel scanner-panel" panelId="scanner">
				<Suspense fallback={<AppLoadingState message="Загрузка журналов стерилизации и автоклавирования..." />}>
					<ScannerView />
				</Suspense>
			</WorkspaceRouteErrorBoundary>
		);
	}

	return null;
}
