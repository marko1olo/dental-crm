import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider, type AppLogicContextType } from "../../../contexts/AppLogicContext";
import {
	ViewRouterContainer,
	shouldRedirectDisallowedView,
} from "../viewRouterModules/ViewRouterContainer";
import {
	ensureWorkspaceProfileLoaded,
	useWorkspaceProfileStore,
} from "../../../hooks/useWorkspaceProfile";
import { useAppStore } from "../../../store/appStore";
import { useClinicShellStore } from "../../../store/useClinicShellStore";
import { syncWorkspaceRoleFromStaff } from "../../../appModules/AppBootScreens";
import { getVisibleRailViews } from "../../../workspaceShellModules/sidebarNavigationData";
import { createOfflineFallbackDashboard } from "../../../services/offline/offlineStorage";

const mockAppLogic: Partial<AppLogicContextType> = {
	dashboard: null,
	sortedAppointments: [],
	filteredPatients: [],
	patientInsightById: new Map(),
	patientInsightRiskLabels: new Map(),
	query: "",
	selectedPatient: null,
	money: (amount: number) => `${amount} ₽`,
	patientName: () => "Пациент",
	appointmentLabels: () => "Приём",
	shiftWarnings: new Map(),
	toDateTimeLocalValue: () => "2026-12-01T09:00",
};

const origFetch = globalThis.fetch;
const origRole = useAppStore.getState().selectedWorkspaceRole;

afterEach(() => {
	globalThis.fetch = origFetch;
	useWorkspaceProfileStore.getState().reset();
	useAppStore.setState({ selectedWorkspaceRole: origRole });
});

describe("ViewRouterContainer deep-link hydration guard", () => {
	it("1. loading state holds off redirecting role/mode/module-gated deep links", () => {
		// Unsettled profile + unhydrated role (cold #cashbox/#finance/#warehouse/#settings/#pricelist)
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: false,
				workspaceProfileLoaded: false,
				workspaceProfileLoadFailed: false,
				isRoleHydrated: false,
				isClinicModeHydrated: true,
			}),
			false,
		);
		// Unsettled profile + unhydrated clinicMode
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: false,
				workspaceProfileLoaded: false,
				workspaceProfileLoadFailed: false,
				isRoleHydrated: true,
				isClinicModeHydrated: false,
			}),
			false,
		);
		// Unsettled profile + module-gated view (#leads)
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: true,
				workspaceProfileLoaded: false,
				workspaceProfileLoadFailed: false,
				isRoleHydrated: true,
				isClinicModeHydrated: true,
			}),
			false,
		);
	});

	it("2. loaded + forbidden (and loadFailed fail-safe) redirects cleanly without hanging forever", () => {
		// Loaded and genuinely disallowed by role -> redirect
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: false,
				workspaceProfileLoaded: true,
				workspaceProfileLoadFailed: false,
				isRoleHydrated: false,
				isClinicModeHydrated: false,
			}),
			true,
		);
		// Loaded and disabled module -> redirect
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: true,
				workspaceProfileLoaded: true,
				workspaceProfileLoadFailed: false,
				isRoleHydrated: true,
				isClinicModeHydrated: true,
			}),
			true,
		);
		// Profile request failed -> MUST settle and fall back safely (never infinite wait)
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: false,
				workspaceProfileLoaded: false,
				workspaceProfileLoadFailed: true,
				isRoleHydrated: false,
				isClinicModeHydrated: false,
			}),
			true,
		);
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: false,
				isHiddenByClinicModule: true,
				workspaceProfileLoaded: false,
				workspaceProfileLoadFailed: true,
				isRoleHydrated: true,
				isClinicModeHydrated: true,
			}),
			true,
		);
	});

	it("3. loaded + allowed stays on the deep-linked view", () => {
		assert.equal(
			shouldRedirectDisallowedView({
				isAllowedView: true,
				isHiddenByClinicModule: false,
				workspaceProfileLoaded: true,
				workspaceProfileLoadFailed: false,
				isRoleHydrated: true,
				isClinicModeHydrated: true,
			}),
			false,
		);

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 } },
		});
		useWorkspaceProfileStore.getState().hydrate({
			...useWorkspaceProfileStore.getState(),
			hasInventoryModule: true,
		});
		useAppStore.setState({ selectedWorkspaceRole: "owner" });
		const dashboard = createOfflineFallbackDashboard();
		const html = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<AppLogicProvider value={mockAppLogic}>
					<ViewRouterContainer
						currentView="inventory"
						dashboard={dashboard}
						activeStaffUser={{ id: "u-owner", fullName: "Владелец", role: "owner" }}
						activeVisitPatient={null}
						activePatient={null}
						activePatientInsight={null}
						activeCommunicationTasks={null}
						activeImagingStudies={null}
						activeUsableDocuments={null}
						patientId={null}
						clinicProfileDraft={null}
						appLogicValue={null}
					/>
				</AppLogicProvider>
			</QueryClientProvider>,
		);
		queryClient.clear();

		assert.ok(html.includes('data-active-view="inventory"'));
		assert.equal(html.includes('data-testid="view-router-role-restricted-card"'), false);
		assert.equal(html.includes('data-testid="view-router-module-disabled-card"'), false);
	});

	it("4. ensureWorkspaceProfileLoaded marks loadFailed on HTTP error and prevents infinite retry loop", async () => {
		let calls = 0;
		globalThis.fetch = (async () => {
			calls += 1;
			return new Response(JSON.stringify({ message: "Unavailable" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		useWorkspaceProfileStore.getState().reset();
		await ensureWorkspaceProfileLoaded();
		assert.equal(calls, 1);
		assert.equal(useWorkspaceProfileStore.getState().loaded, false);
		assert.equal(useWorkspaceProfileStore.getState().loadFailed, true);

		// Subsequent call must short-circuit cleanly without hammering the failing endpoint
		await ensureWorkspaceProfileLoaded();
		assert.equal(calls, 1);
	});

	it("5. syncWorkspaceRoleFromStaff aligns sidebar role from owner default to doctor (small_clinic vs solo_doctor vs owner)", () => {
		const prevShellRole = useClinicShellStore.getState().selectedWorkspaceRole;
		try {
			useClinicShellStore.getState().setSelectedWorkspaceRole("owner");
			assert.equal(syncWorkspaceRoleFromStaff({ role: "doctor" }), true);
			assert.equal(useClinicShellStore.getState().selectedWorkspaceRole, "doctor");

			const nonSoloDoctorViews = getVisibleRailViews("doctor", "small_clinic");
			assert.equal(nonSoloDoctorViews.includes("analytics"), false);
			assert.equal(nonSoloDoctorViews.includes("settings"), false);
			assert.equal(nonSoloDoctorViews.includes("finance"), false);
			assert.equal(nonSoloDoctorViews.includes("leads"), false);
			assert.equal(nonSoloDoctorViews.includes("marketing"), false);
			assert.equal(nonSoloDoctorViews.includes("visit"), true);

			const soloDoctorViews = getVisibleRailViews("doctor", "solo_doctor");
			assert.equal(soloDoctorViews.includes("finance"), true);
			assert.equal(soloDoctorViews.includes("analytics"), true);
			assert.equal(soloDoctorViews.includes("settings"), true);
			assert.equal(soloDoctorViews.includes("documents"), true);
			assert.equal(soloDoctorViews.includes("inventory"), true);
			assert.equal(soloDoctorViews.includes("scanner"), true);
			assert.equal(soloDoctorViews.includes("pipeline"), false);
			assert.equal(soloDoctorViews.includes("marketing"), false);
			assert.equal(soloDoctorViews.includes("leads"), false);

			const ownerViews = getVisibleRailViews("owner", "small_clinic");
			assert.equal(ownerViews.includes("analytics"), true);
			assert.equal(ownerViews.includes("settings"), true);
			assert.equal(ownerViews.includes("finance"), true);

			assert.equal(syncWorkspaceRoleFromStaff({ role: "unknown_bogus_role" }), false);
			assert.equal(useClinicShellStore.getState().selectedWorkspaceRole, "doctor");
		} finally {
			useClinicShellStore.getState().setSelectedWorkspaceRole(prevShellRole);
		}
	});
});
