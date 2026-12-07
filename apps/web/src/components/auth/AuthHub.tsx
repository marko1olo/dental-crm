import {
	Compass,
	KeyRound,
	UserPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ClinicBrandingProvider } from "../../providers/ClinicBrandingProvider";
import { DenteSegmented } from "../ui/DenteSegmented";
import { AcceptInvite } from "./AcceptInvite";
import { AuthArtBackground } from "./AuthArtBackground";
import { ClinicLogin } from "./ClinicLogin";
import { DemoTourSelector } from "./DemoTourSelector";
import { Register } from "./Register";
import { UserLogin } from "./UserLogin";

import type { StaffUser } from "./staffPinPad/staffPinPadTypes";
import type { ClinicLoginProfile } from "./userLogin/userLoginTypes";

interface AuthHubProps {
	onSuccess: (
		clinicProfile: ClinicLoginProfile | { organizationId?: string; [key: string]: unknown } | null,
		userProfile?: StaffUser | Record<string, unknown> | null,
	) => void;
}

export type AuthHubView =
	| "user_login"
	| "clinic_login"
	| "register"
	| "demo_tour"
	| "accept_invite";

export function AuthHub({ onSuccess }: AuthHubProps) {
	const [view, setView] = useState<AuthHubView>("user_login");
	const [inviteToken, setInviteToken] = useState<string | null>(null);

	useEffect(() => {
		const checkHash = () => {
			const hash = window.location.hash;
			if (hash.startsWith("#/auth/accept-invite")) {
				const urlParams = new URLSearchParams(hash.split("?")[1]);
				const token = urlParams.get("token");
				if (token) {
					setInviteToken(token);
					setView("accept_invite");
				}
			} else if (hash === "#/auth/register") {
				setView("register");
			} else if (hash === "#/auth/demo") {
				setView("demo_tour");
			}
		};
		checkHash();
		window.addEventListener("hashchange", checkHash);
		return () => window.removeEventListener("hashchange", checkHash);
	}, []);

	if (view === "accept_invite" && inviteToken) {
		return (
			<div style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
				<AuthArtBackground surfaceVariant="auth_split" />
				<AcceptInvite
					token={inviteToken}
					onSuccess={onSuccess}
					onCancel={() => {
						window.location.hash = "";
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
		<ClinicBrandingProvider mode="public" scopeToContainer>
		<div style={{ position: "fixed", inset: 0, overflow: "hidden" }}>
			<AuthArtBackground surfaceVariant="auth_split" />

			<div className="auth-overlay">
				<div className="auth-glow auth-glow--left" />
				<div className="auth-glow auth-glow--right" />

				<div
					className={`auth-modal auth-glass-surface ${view === "demo_tour" ? "auth-modal--demo-tour" : ""}`}
				>
					{/* Unified Segmented Navigation Tab Bar */}
					<div className="auth-segmented-nav">
						<DenteSegmented
							ariaLabel="Способ авторизации"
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
									label: "Вход",
									icon: <KeyRound size={14} className="auth-nav-icon" />,
								},
								{
									value: "register",
									label: "Регистрация",
									icon: <UserPlus size={14} className="auth-nav-icon" />,
								},
								{
									value: "demo",
									label: "Демо-тур",
									icon: <Compass size={14} className="auth-nav-icon" />,
								},
							]}
						/>
					</div>

					{/* Active View Container */}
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
