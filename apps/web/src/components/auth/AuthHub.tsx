import {
	Compass,
	KeyRound,
	Laptop,
	UserPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { PreLoginTopologyProfile } from "@dental/shared";
import { ClinicBrandingProvider } from "../../providers/ClinicBrandingProvider";
import { PreLoginTopologyStep } from "../../features/settings-onboarding/onboarding/PreLoginTopologyStep";
import {
	getTopologyModeLabel,
	readSavedBranchCachePreference,
	readSavedDesktopTopologyRole,
	readSavedTopologyProfile,
	syncTopologyProfileFromDesktopIdentity,
} from "../../features/settings-onboarding/onboarding/preLoginTopologyStorage";
import {
	fetchDesktopWorkstationIdentity,
	getWorkstationTopologyRoleLabel,
} from "../../native/workstation/workstationStandbyAndLeaseClient";
import { clientLogger } from "../../services/logging/clientLogger";
import { navigateClinicHash, subscribeClinicHashRoute } from "../../router/hashRouteBus";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { useTranslation } from "../../i18n";
import { AcceptInvite } from "./AcceptInvite";
import { AuthArtBackground } from "./AuthArtBackground";
import { ClinicLogin } from "./ClinicLogin";
import { DemoTourSelector } from "./DemoTourSelector";
import { ForgotPasswordHelpPanel } from "./ForgotPasswordHelpPanel";
import { Register } from "./Register";
import { UserLogin } from "./UserLogin";

import type { StaffUser } from "./staffPinPad/staffPinPadTypes";
import type { ClinicLoginProfile } from "./userLogin/userLoginTypes";

export const AUTH_INVITE_TOKEN_SESSION_KEY = "dente_auth_invite_token";

export function persistInviteTokenInSession(token: string | null | undefined): string | null {
	const trimmed = typeof token === "string" ? token.trim() : "";
	if (!trimmed) return null;
	if (typeof window !== "undefined" && window.sessionStorage) {
		try {
			window.sessionStorage.setItem(AUTH_INVITE_TOKEN_SESSION_KEY, trimmed);
		} catch (err: unknown) {
			clientLogger.warn("[AuthHub] Failed to store invite token in sessionStorage", err);
		}
	}
	return trimmed;
}

export function readInviteTokenFromSession(): string | null {
	if (typeof window === "undefined" || !window.sessionStorage) return null;
	try {
		const raw = window.sessionStorage.getItem(AUTH_INVITE_TOKEN_SESSION_KEY);
		const trimmed = typeof raw === "string" ? raw.trim() : "";
		return trimmed || null;
	} catch (err: unknown) {
		clientLogger.warn("[AuthHub] Failed to read invite token from sessionStorage", err);
		return null;
	}
}

export function clearInviteTokenFromSession(): void {
	if (typeof window === "undefined" || !window.sessionStorage) return;
	try {
		window.sessionStorage.removeItem(AUTH_INVITE_TOKEN_SESSION_KEY);
	} catch (err: unknown) {
		clientLogger.warn("[AuthHub] Failed to clear invite token from sessionStorage", err);
	}
}

export function resolveAcceptInviteBootToken(
	rawHash: string | null | undefined,
): string | null {
	const hash = typeof rawHash === "string" ? rawHash : "";
	if (!hash.startsWith("#/auth/accept-invite") && !hash.startsWith("#auth/accept-invite")) {
		return null;
	}
	const queryPart = hash.includes("?") ? hash.slice(hash.indexOf("?") + 1) : "";
	const tokenFromHash = new URLSearchParams(queryPart).get("token")?.trim();
	if (tokenFromHash) {
		return persistInviteTokenInSession(tokenFromHash);
	}
	return readInviteTokenFromSession();
}

interface AuthHubProps {
	onSuccess: (
		clinicProfile: ClinicLoginProfile | { organizationId?: string; [key: string]: unknown } | null,
		userProfile?: StaffUser | Record<string, unknown> | null,
	) => void;
}

export type AuthHubView =
	| "topology_step0"
	| "user_login"
	| "clinic_login"
	| "register"
	| "demo_tour"
	| "accept_invite"
	| "reset_password";

export function AuthHub({ onSuccess }: AuthHubProps) {
	const { t } = useTranslation("auth");
	const isDesktopShell = typeof window !== "undefined" && Boolean(window.denteDesktopNative);
	const [savedTopology, setSavedTopology] = useState<PreLoginTopologyProfile | null>(() =>
		readSavedTopologyProfile(),
	);
	const [savedDesktopRole, setSavedDesktopRole] = useState(() => readSavedDesktopTopologyRole());
	const [needsDesktopTopologySetup, setNeedsDesktopTopologySetup] = useState<boolean>(false);
	const [view, setView] = useState<AuthHubView>(() => {
		if (typeof window !== "undefined") {
			if (window.location.hash === "#/auth/topology") {
				return "topology_step0";
			}
			// On clean desktop first launch without saved topology profile, show Step 0 before login
			if (Boolean(window.denteDesktopNative) && !readSavedTopologyProfile()) {
				return "topology_step0";
			}
		}
		return "user_login";
	});
	// B573 / B560 seam: keep invite token & subroute intact across AuthHub tab toggles / F5 reload until activation, cancel, or terminal 404/409/410.
	const [inviteToken, setInviteToken] = useState<string | null>(() =>
		typeof window !== "undefined" ? resolveAcceptInviteBootToken(window.location.hash) : null,
	);
	const [recoveryToken, setRecoveryToken] = useState<string | null>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const bridge = window.denteDesktopNative;
		if (!bridge || typeof bridge.getWorkstationIdentity !== "function") return;
		let cancelled = false;

		void fetchDesktopWorkstationIdentity()
			.then((identity) => {
				if (cancelled || !identity) return;
				if (identity.needsTopologySetup === true) {
					setNeedsDesktopTopologySetup(true);
					const hash = window.location.hash;
					if (
						!hash.startsWith("#/auth/accept-invite") &&
						!hash.startsWith("#/auth/reset-password") &&
						!hash.startsWith("#/reset-password") &&
						hash !== "#/auth/register" &&
						hash !== "#/auth/demo"
					) {
						setView("topology_step0");
					}
					return;
				}
				setNeedsDesktopTopologySetup(false);
				if (identity.nodeRole) {
					setSavedDesktopRole(identity.nodeRole);
				}
				const synced = syncTopologyProfileFromDesktopIdentity(identity);
				if (synced) {
					setSavedTopology(synced);
				}
			})
			.catch((err: unknown) => {
				clientLogger.warn("[AuthHub] Failed to inspect desktop workstation identity", err);
			});

		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		return subscribeClinicHashRoute(
			({ hash }) => {
				if (hash.startsWith("#/auth/accept-invite") || hash.startsWith("#auth/accept-invite")) {
					const resolvedToken = resolveAcceptInviteBootToken(hash);
					if (resolvedToken) {
						setInviteToken(resolvedToken);
						setView("accept_invite");
					} else {
						setInviteToken(null);
						setView("user_login");
					}
				} else if (
					hash.startsWith("#/auth/reset-password") ||
					hash.startsWith("#/reset-password")
				) {
					const urlParams = new URLSearchParams(hash.split("?")[1]);
					const token = urlParams.get("token")?.trim() ?? "";
					// Immediately strip secret recovery token from address bar / browser history.
					if (typeof window !== "undefined" && typeof window.history?.replaceState === "function") {
						window.history.replaceState(
							null,
							"",
							`${window.location.pathname}${window.location.search}#/auth/reset-password`,
						);
					}
					setRecoveryToken(token || null);
					setView("reset_password");
				} else if (hash === "#/auth/topology") {
					setView("topology_step0");
				} else if (hash === "#/auth/register") {
					setView("register");
				} else if (hash === "#/auth/demo") {
					setView("demo_tour");
				}
			},
			{ immediate: true },
		);
	}, []);

	if (view === "accept_invite" && inviteToken) {
		return (
			<div style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
				<AuthArtBackground surfaceVariant="auth_split" />
				<AcceptInvite
					token={inviteToken}
					onSuccess={(cp, up) => {
						clearInviteTokenFromSession();
						setInviteToken(null);
						onSuccess(cp, up);
					}}
					onCancel={() => {
						clearInviteTokenFromSession();
						setInviteToken(null);
						navigateClinicHash("");
						setView("user_login");
					}}
				/>
			</div>
		);
	}

	const activeTab =
		view === "register"
			? "register"
			: view === "demo_tour"
				? "demo"
				: "login";

	return (
		<ClinicBrandingProvider mode="standalone" scopeToContainer>
		<div style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
			<AuthArtBackground surfaceVariant="auth_split" />

			<div className="auth-overlay overflow-y-auto py-4 px-2 sm:px-4">
				<div className="auth-glow auth-glow--left" />
				<div className="auth-glow auth-glow--right" />

				<div
					className={`auth-modal auth-glass-surface !my-auto ${view === "demo_tour" || view === "topology_step0" ? "auth-modal--demo-tour" : ""} ${view === "topology_step0" ? "max-h-[calc(100dvh-24px)] overflow-hidden flex flex-col max-sm:!p-4" : "max-h-[calc(100dvh-32px)] overflow-y-auto"}`}
				>
					{/* Unified Segmented Navigation Tab Bar */}
					{view !== "topology_step0" ? (
						<div className="auth-segmented-nav space-y-2">
							<DenteSegmented
								ariaLabel={t("auth.authMethodAria")}
								fullWidth
								size="md"
								className="[&_[role=tab]]:max-sm:flex-auto [&_[role=tab]]:max-sm:px-2 [&_[role=tab]]:max-sm:text-xs [&_[role=tab]]:max-sm:gap-1"
								value={activeTab}
								onChange={(tab) => {
									if (tab === "register") setView("register");
									else if (tab === "demo") setView("demo_tour");
									else setView("user_login");
								}}
								options={[
									{
										value: "login",
										label: t("auth.tabLogin"),
										icon: <KeyRound size={14} className="auth-nav-icon" />,
									},
									{
										value: "register",
										label: t("auth.tabRegister"),
										icon: <UserPlus size={14} className="auth-nav-icon" />,
									},
									{
										value: "demo",
										label: t("auth.tabDemo"),
										icon: <Compass size={14} className="auth-nav-icon" />,
									},
								]}
							/>
							<div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs">
								<span className="inline-flex items-center gap-1.5 text-[var(--ink-muted)] truncate">
									<Laptop className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
									<span className="truncate">
										{t("auth.modeLabel")}{" "}
										<strong className="font-medium text-[var(--ink)]">
											{savedDesktopRole
												? getWorkstationTopologyRoleLabel(savedDesktopRole)
												: savedTopology
													? getTopologyModeLabel(savedTopology.mode)
													: isDesktopShell
														? t("auth.modeNotSelected")
														: t("auth.modeCloud")}
										</strong>
									</span>
								</span>
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => setView("topology_step0")}
									data-testid="auth-open-topology-step0-btn"
									className="shrink-0"
								>
									{t("common.change")}
								</DenteButton>
							</div>
						</div>
					) : null}

					{/* Active View Container */}
					{view === "topology_step0" && (
						<PreLoginTopologyStep
							initialMode={savedTopology?.mode}
							initialStandbyEnabled={savedTopology?.standbyEnabled}
							initialBranchCacheEnabled={
								savedDesktopRole === "cloud_saas"
									? false
									: savedDesktopRole === "branch_cache"
										? true
										: readSavedBranchCachePreference()
							}
							onComplete={(profile) => {
								setSavedTopology(profile);
								setSavedDesktopRole(readSavedDesktopTopologyRole());
								setNeedsDesktopTopologySetup(false);
								if (typeof window !== "undefined" && window.location.hash === "#/auth/topology") {
									navigateClinicHash("");
								}
								setView("user_login");
							}}
							onBack={
								needsDesktopTopologySetup && !savedTopology
									? undefined
									: () => {
											if (typeof window !== "undefined" && window.location.hash === "#/auth/topology") {
												navigateClinicHash("");
											}
											setView("user_login");
										}
							}
						/>
					)}
					{view === "register" && (
						<Register
							onSuccess={onSuccess}
							onSwitchToLogin={() => setView("user_login")}
							onSwitchToDemoTour={() => setView("demo_tour")}
						/>
					)}

					{view === "demo_tour" && (
						<DemoTourSelector
							onSuccess={onSuccess}
							onBackToLogin={() => setView("user_login")}
						/>
					)}

					{view === "clinic_login" && (
						<ClinicLogin
							onLoginSuccess={(cp) => onSuccess(cp, null)}
							onSwitchToUserLogin={() => setView("user_login")}
							onSwitchToDemoTour={() => setView("demo_tour")}
						/>
					)}

					{view === "reset_password" && (
						<ForgotPasswordHelpPanel
							mode="user"
							initialTab={recoveryToken ? "confirm" : "request"}
							initialToken={recoveryToken ?? ""}
							onBack={() => {
								setRecoveryToken(null);
								navigateClinicHash("");
								setView("user_login");
							}}
							onResetCompleted={() => {
								setRecoveryToken(null);
								navigateClinicHash("");
								setView("user_login");
							}}
						/>
					)}

					{view === "user_login" && (
						<UserLogin
							onSuccess={onSuccess}
							onSwitchToRegister={() => setView("register")}
							onSwitchToClinicMode={() => setView("clinic_login")}
							onSwitchToDemoTour={() => setView("demo_tour")}
						/>
					)}
				</div>
			</div>
		</div>
		</ClinicBrandingProvider>
	);
}
