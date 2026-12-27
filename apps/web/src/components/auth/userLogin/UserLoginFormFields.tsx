import React from "react";
import { ArrowRight, Building2, Compass, Eye, EyeOff, KeyRound, Mail, Phone } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { getSamplePhoneForCountry, useClinicLocale } from "../../../i18n";
import type { IdentityType } from "../authSmartIdentity";

interface UserLoginFormFieldsProps {
	identity: string;
	setIdentity: (val: string) => void;
	password: string;
	setPassword: (val: string) => void;
	showPassword: boolean;
	setShowPassword: React.Dispatch<React.SetStateAction<boolean>>;
	loading: boolean;
	detectedType: IdentityType;
	onSwitchToDemoTour?: (() => void) | undefined;
	onForgotPassword?: (() => void) | undefined;
	onSubmit: (e: React.FormEvent) => void;
}

export function UserLoginFormFields({
	identity, setIdentity, password, setPassword, showPassword, setShowPassword,
	loading, detectedType, onSwitchToDemoTour, onForgotPassword, onSubmit,
}: UserLoginFormFieldsProps) {
	const { t, countryCode } = useClinicLocale();
	const phoneExample = getSamplePhoneForCountry(countryCode);
	const renderIdentityIcon = () => {
		switch (detectedType) {
			case "phone": return <Phone size={15} className="auth-icon-inline" />;
			case "clinic_id": return <Building2 size={15} className="auth-icon-inline" />;
			default: return <Mail size={15} className="auth-icon-inline" />;
		}
	};

	const getIdentityPlaceholder = () => {
		switch (detectedType) {
			case "phone": return phoneExample;
			case "clinic_id": return t("auth.identityPlaceholderClinicId");
			default: return t("auth.identityPlaceholderAll");
		}
	};

	const getIdentityHint = () => {
		switch (detectedType) {
			case "phone": return t("auth.identityHintPhone");
			case "clinic_id": return t("auth.identityHintClinicId");
			default: return t("auth.identityHintAll");
		}
	};

	return (
		<form onSubmit={onSubmit} className="auth-form">
			<div className="auth-form-group">
				<div className="auth-label-row">
					<label htmlFor="universal-login-identity" className="auth-label">
						{renderIdentityIcon()} {t("auth.loginLabel")}
					</label>
					<span className="auth-input-type-tag">{getIdentityHint()}</span>
				</div>
				<DenteInput
					id="universal-login-identity"
					type={detectedType === "phone" ? "tel" : "text"}
					dir="ltr"
					value={identity}
					onChange={(e) => setIdentity(e.target.value)}
					placeholder={getIdentityPlaceholder()}
					className="auth-input"
					disabled={loading}
					autoComplete="username"
				/>
			</div>

			<div className="auth-form-group">
				<div className="auth-label-row">
					<label htmlFor="universal-login-password" className="auth-label">
						<KeyRound size={15} className="auth-icon-inline" /> {t("auth.passwordLabel")}
					</label>
					<span className="auth-input-subhint">{t("auth.passwordMinHint")}</span>
				</div>
				<DenteInput
					id="universal-login-password"
					type={showPassword ? "text" : "password"}
					dir="ltr"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					placeholder="••••••••"
					className="auth-input auth-input--with-icon"
					disabled={loading}
					autoComplete="current-password"
					rightSlot={
						<DenteButton
							variant="ghost"
							size="sm"
							type="button"
							className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
							onClick={() => setShowPassword((v) => !v)}
							tabIndex={-1}
							aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
							leftIcon={showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
						/>
					}
				/>
				{onForgotPassword ? (
					<div className="flex justify-end pt-1">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onForgotPassword}
							className="auth-link-btn !h-7 !min-h-0 max-md:!min-h-[44px] max-md:!h-11 !px-2 !text-xs"
							data-testid="user-login-forgot-password-btn"
						>
							{t("auth.forgotPassword")}
						</DenteButton>
					</div>
				) : null}
			</div>

			<DenteButton
				variant="primary"
				size="lg"
				type="submit"
				loading={loading}
				disabled={loading}
				className="auth-submit-btn auth-submit-btn--glow"
				rightIcon={<ArrowRight size={18} />}
			>
				{t("auth.signInSystem")}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				type="button"
				onClick={onSwitchToDemoTour}
				disabled={loading}
				className="auth-demo-btn"
				leftIcon={<Compass size={16} />}
			>
				{t("auth.demoTourNoPassword")}
			</DenteButton>
		</form>
	);
}
