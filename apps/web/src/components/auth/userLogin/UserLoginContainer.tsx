import React, { useState } from "react";
import { Shield } from "lucide-react";
import { DEFAULT_CLINIC_BRANDING, useClinicBranding } from "../../../providers/ClinicBrandingProvider";
import { ForgotPasswordHelpPanel } from "../ForgotPasswordHelpPanel";
import { useTranslation } from "../../../i18n";
import { UserLoginFooter } from "./UserLoginFooter";
import { UserLoginFormFields } from "./UserLoginFormFields";
import { UserLoginQuickResume } from "./UserLoginQuickResume";
import { UserLoginTelemetry } from "./UserLoginTelemetry";
import type { UserLoginProps } from "./userLoginTypes";
import { useUserLogin } from "./useUserLogin";

export function UserLogin({
	onSuccess,
	onSwitchToRegister,
	onSwitchToClinicMode,
	onSwitchToDemoTour,
}: UserLoginProps) {
	const { t } = useTranslation("auth");
	const [showForgotHelp, setShowForgotHelp] = useState(false);
	const {
		identity, setIdentity, password, setPassword, showPassword, setShowPassword,
		loading, isOnline, greeting, quickResume, detectedType, handleSubmit, handleQuickResumeLogin,
	} = useUserLogin(onSuccess);

	const { branding } = useClinicBranding();
	const hasCustomClinic =
		Boolean(branding.logoUrl) || branding.clinicName !== DEFAULT_CLINIC_BRANDING.clinicName;

	return (
		<div className="auth-view-content animate-fade-in-up">
			<UserLoginTelemetry isOnline={isOnline} greeting={greeting} />

			<div className="auth-header-center">
				<div className="auth-logo-box">
					{branding.showClinicLogo && branding.logoUrl ? (
						<img
							src={branding.logoUrl}
							alt={branding.clinicName}
							className="w-9 h-9 object-contain rounded-lg"
						/>
					) : (
						<Shield size={34} />
					)}
				</div>
				<h2 className="auth-logo-title">{hasCustomClinic ? branding.clinicName : "DENTE"}</h2>
				<p className="auth-logo-subtitle">
					{hasCustomClinic && branding.slogan
						? branding.slogan
						: t("auth.platformSubtitle")}
				</p>
			</div>

			{showForgotHelp ? (
				<ForgotPasswordHelpPanel
					mode="user"
					onBack={() => setShowForgotHelp(false)}
				/>
			) : (
				<>
					<UserLoginQuickResume quickResume={quickResume} onResume={handleQuickResumeLogin} />

					<UserLoginFormFields
						identity={identity}
						setIdentity={setIdentity}
						password={password}
						setPassword={setPassword}
						showPassword={showPassword}
						setShowPassword={setShowPassword}
						loading={loading}
						detectedType={detectedType}
						onSwitchToDemoTour={onSwitchToDemoTour}
						onForgotPassword={() => setShowForgotHelp(true)}
						onSubmit={handleSubmit}
					/>
				</>
			)}

			<UserLoginFooter
				onSwitchToRegister={onSwitchToRegister}
				onSwitchToClinicMode={onSwitchToClinicMode}
				onSwitchToDemoTour={onSwitchToDemoTour}
			/>
		</div>
	);
}
