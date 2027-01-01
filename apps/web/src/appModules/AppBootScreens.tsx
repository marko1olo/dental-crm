/**
 * DENTE Dental CRM — Application Boot & Auth Screens (Layer 4)
 * Mandate 8b (Layer 4 UI Subcomponents), Mandate 8e (Doctor Autonomy).
 */

import React, { Suspense } from "react";
import { staffRoleSchema } from "@dental/shared";
import { AppLoadingState, AppUnlockState } from "../AppBootState";
import { operatorWorkflowFailureMessage } from "../AppHelpers";
import { lazyWithRetry } from "../lib/lazyWithRetry";
import { globalCircuitBreaker } from "../lib/resilience/apiClientResilience";
import { cacheActiveStaffUser, getCachedStaffList } from "../services/offline/offlineStorage";
import { invalidateClinicDomains, useSafeClinicQueryClient } from "../lib/query/index";
import { useClinicShellStore } from "../store/useClinicShellStore";
import type { StaffUser } from "../components/auth/staffPinPad/staffPinPadTypes";
import type { AppSessionAuthState } from "./appStateTypes";
import type { AdminSecretUnlockDomain } from "../helpers/types";
import { navigateClinicHash } from "../router/hashRouteBus";
import { consumeAuthReturnTo, resolveAuthReturnToHash } from "../router/routeResolver";
import { useTranslation } from "../i18n";

export function syncWorkspaceRoleFromStaff(user: { role?: unknown } | null | undefined): boolean {
	const parsed = staffRoleSchema.safeParse(user?.role);
	if (!parsed.success) return false;
	useClinicShellStore.getState().setSelectedWorkspaceRole(parsed.data);
	return true;
}

const AuthHub = lazyWithRetry(() =>
	import("../components/auth/AuthHub").then((m) => ({ default: m.AuthHub })),
);
const StaffPinPad = lazyWithRetry(() =>
	import("../components/auth/StaffPinPad").then((m) => ({ default: m.StaffPinPad })),
);

export interface AppBootScreensLogic {
	dashboard: {
		clinicSettings?: {
			staff?: unknown;
		};
		[key: string]: unknown;
	} | null;
	error: string | null;
	setError: (error: string | null) => void;
	accessUnlockRequired: boolean;
	accessUnlockMessage?: string | null;
	clinicalAdminSecretDraft: string;
	setClinicalAdminSecretDraft: (secret: string) => void;
	unlockTelegramAdminSession: (domainOverride?: AdminSecretUnlockDomain) => void | Promise<void>;
	loadDashboard?: () => Promise<unknown> | void;
	hydrateInitialDashboard?: () => Promise<unknown> | void;
}

interface AppBootScreensProps {
	sessionAuth: AppSessionAuthState;
	appLogic: AppBootScreensLogic;
}

export function AppBootScreens({ sessionAuth, appLogic }: AppBootScreensProps) {
	const { t } = useTranslation("nav");
	const queryClient = useSafeClinicQueryClient();
	const {
		dashboard,
		error,
		setError,
		accessUnlockRequired,
		accessUnlockMessage,
		clinicalAdminSecretDraft,
		setClinicalAdminSecretDraft,
		unlockTelegramAdminSession,
		hydrateInitialDashboard,
	} = appLogic;
	const triggerInitialBootstrap = () => {
		globalCircuitBreaker.reset();
		void invalidateClinicDomains(queryClient, ["bootstrap", "staffSettings", "dashboard"]);
		return hydrateInitialDashboard?.();
	};

	if (!sessionAuth.clinicAuthed) {
		return (
			<Suspense fallback={<AppLoadingState message={t("nav.loadingAuth")} />}>
				<AuthHub
					onSuccess={(_cp, up) => {
						const loggedInOrgId =
							(up && typeof up === "object" && "organizationId" in up && typeof up.organizationId === "string"
								? up.organizationId
								: null) ??
							(_cp && typeof _cp === "object" && "organizationId" in _cp && typeof _cp.organizationId === "string"
								? _cp.organizationId
								: null);
						const returnHash =
							consumeAuthReturnTo(loggedInOrgId) ??
							(typeof window !== "undefined"
								? resolveAuthReturnToHash(window.location.search ?? "", window.location.hash ?? "")
								: null);
						sessionAuth.setClinicAuthed(true);
						if (up && typeof up === "object" && "id" in up && typeof up.id === "string") {
							const staffUser: StaffUser = {
								id: up.id,
								...(typeof up.fullName === "string" ? { fullName: up.fullName } : {}),
								...(typeof up.role === "string" ? { role: up.role } : {}),
								...(typeof up.organizationId === "string" ? { organizationId: up.organizationId } : {}),
								...(typeof up.email === "string" ? { email: up.email } : {}),
								...(typeof up.phone === "string" ? { phone: up.phone } : {}),
								...(up.mustChangePassword === true ? { mustChangePassword: true } : {}),
							};
							sessionAuth.setStaffAuthed(true);
							sessionAuth.setActiveStaffUser(staffUser);
							syncWorkspaceRoleFromStaff(staffUser);
							cacheActiveStaffUser(staffUser);
						}
						if (returnHash) {
							navigateClinicHash(returnHash, { replace: true });
						}
						void triggerInitialBootstrap();
					}}
				/>
			</Suspense>
		);
	}

	if (!sessionAuth.staffAuthed || sessionAuth.showStaffPinPad) {
		const cachedStaff = getCachedStaffList() ?? undefined;
		return (
			<Suspense fallback={<AppLoadingState message={t("nav.loadingAuth")} />}>
				<StaffPinPad
					staffMembers={dashboard ? dashboard.clinicSettings?.staff : cachedStaff}
					staffListLoading={!dashboard && !cachedStaff && !error && !accessUnlockRequired}
					staffListStatus={accessUnlockRequired ? 401 : dashboard || cachedStaff ? 200 : null}
					onUnlockSuccess={(user) => {
						cacheActiveStaffUser(user);
						sessionAuth.setActiveStaffUser(user);
						syncWorkspaceRoleFromStaff(user);
						sessionAuth.setStaffAuthed(true);
						sessionAuth.setShowStaffPinPad(false);
					}}
					onClinicLogout={sessionAuth.handleClinicLogout}
					onRetryStaffList={() => {
						setError(null);
						void triggerInitialBootstrap();
					}}
				/>
			</Suspense>
		);
	}

	if (accessUnlockRequired && !dashboard) {
		return (
			<AppUnlockState
				accessMessage={accessUnlockMessage ?? ""}
				adminSecretDraft={clinicalAdminSecretDraft}
				onAdminSecretChange={setClinicalAdminSecretDraft}
				onUnlock={() => unlockTelegramAdminSession("all")}
			/>
		);
	}

	if (error && !dashboard) {
		return (
			<AppLoadingState
				message={t("nav.serverUnavailable", { error })}
				actionLabel={t("nav.retryLoad")}
				onAction={() => {
					setError(null);
					void Promise.resolve(triggerInitialBootstrap()).catch((e: unknown) => {
						setError(operatorWorkflowFailureMessage(t("nav.loadClinicError"), e));
					});
				}}
			/>
		);
	}

	return <AppLoadingState message={t("nav.loadingShift")} />;
}
