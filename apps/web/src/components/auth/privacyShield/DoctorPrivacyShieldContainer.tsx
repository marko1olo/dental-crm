import React, { useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_PRIVACY_SHIELD_LOCKED_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageRemoveItem, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { staffLoginApi } from "../../../services/authApi";
import { showToast } from "../../GlobalToast";
import { useTranslation } from "../../../i18n";
import { AuthArtBackground } from "../AuthArtBackground";
import { DoctorPrivacyShieldPinPad } from "../DoctorPrivacyShieldPinPad";
import type { DoctorPrivacyShieldProps } from "../doctorPrivacyShieldHelpers";
import { PrivacyShieldCardHeader } from "./PrivacyShieldCardHeader";
import { PrivacyShieldDotsAndError } from "./PrivacyShieldDotsAndError";
import { PrivacyShieldFooter } from "./PrivacyShieldFooter";
import { usePrivacyShieldPin } from "./usePrivacyShieldPin";

export function DoctorPrivacyShield({
	isOpen,
	doctor,
	onUnlock,
	onClinicLogout,
	onFullLock,
	className = "",
}: DoctorPrivacyShieldProps) {
	const { t } = useTranslation("auth");
	const [passwordMode, setPasswordMode] = useState(false);
	const [identityDraft, setIdentityDraft] = useState("");
	const [passwordDraft, setPasswordDraft] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [passwordLoading, setPasswordLoading] = useState(false);
	const [passwordError, setPasswordError] = useState<string | null>(null);

	const { pin, errorShake, loading, errorText, handleKeyPress, handleBackspace, handleClear } =
		usePrivacyShieldPin(isOpen && !passwordMode, doctor, onUnlock);

	if (!isOpen) return null;

	const defaultIdentity =
		typeof doctor?.email === "string" && doctor.email.trim()
			? doctor.email.trim()
			: typeof doctor?.phone === "string" && doctor.phone.trim()
				? doctor.phone.trim()
				: "";
	const effectiveIdentity = identityDraft.trim() || defaultIdentity;

	const handlePasswordUnlockSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!effectiveIdentity || !passwordDraft) {
			setPasswordError(t("auth.errEnterCredentials"));
			return;
		}
		setPasswordLoading(true);
		setPasswordError(null);
		try {
			const res = await staffLoginApi(effectiveIdentity, passwordDraft);
			if (!res.ok) {
				const msg = res.message || t("auth.toastInvalidCredentials");
				setPasswordError(msg);
				showToast(msg, "error");
				return;
			}
			if (res.data.clinicToken) {
				safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, res.data.clinicToken);
			}
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, res.data.staffToken);
			safeLocalStorageRemoveItem(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
			setPasswordDraft("");
			setPasswordMode(false);
			showToast(t("auth.privacyToastResumedPassword"), "success");
			onUnlock(res.data.user);
		} catch (err: unknown) {
			const msg = err instanceof Error && err.message.trim()
				? err.message
				: t("auth.privacyErrNetworkPassword");
			setPasswordError(msg);
			showToast(msg, "error");
		} finally {
			setPasswordLoading(false);
		}
	};

	return (
		<div
			data-testid="doctor-privacy-shield"
			className={`dnt-doctor-privacy-shield fixed inset-0 z-[200] flex items-center justify-center bg-[var(--bg)] transition-opacity duration-200 ${className}`}
		>
			<AuthArtBackground surfaceVariant="privacy_shield" overlayAlpha={0.32} />

			{/* Центрированная карточка врача на семантических токенах темы */}
			<div
				className={`relative z-10 w-[min(388px,92vw)] px-5 pt-6 pb-5 rounded-[22px] border border-[var(--glass-border,var(--line))] bg-[var(--glass-panel,var(--paper-strong))] text-[var(--ink)] backdrop-blur-xl shadow-2xl flex flex-col items-center text-center ${
					errorShake ? "animate-shake" : ""
				}`}
			>
				<PrivacyShieldCardHeader doctor={doctor} />
				{passwordMode ? (
					<form
						onSubmit={handlePasswordUnlockSubmit}
						className="w-full space-y-3 text-left mt-3 mb-3"
						data-testid="privacy-shield-password-form"
					>
						{passwordError ? (
							<div
								role="alert"
								className="rounded-lg bg-[var(--bad-bg)] text-[var(--bad-fg)] px-3 py-2 text-xs text-center"
							>
								{passwordError}
							</div>
						) : null}
						<DenteInput
							type="text"
							dir="ltr"
							label={t("auth.emailOrPhoneLabel")}
							value={identityDraft || defaultIdentity}
							onChange={(e) => setIdentityDraft(e.target.value)}
							placeholder={t("auth.reauthLoginPlaceholder")}
							disabled={passwordLoading}
							autoComplete="username"
							data-testid="privacy-shield-password-identity"
						/>
						<DenteInput
							type={showPassword ? "text" : "password"}
							dir="ltr"
							label={t("auth.personalPasswordLabel")}
							value={passwordDraft}
							onChange={(e) => setPasswordDraft(e.target.value)}
							placeholder={t("auth.enterPasswordPlaceholder")}
							disabled={passwordLoading}
							autoComplete="current-password"
							data-testid="privacy-shield-password-input"
							rightSlot={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowPassword((v) => !v)}
									aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
									className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
								>
									{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
								</DenteButton>
							}
						/>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							fullWidth
							loading={passwordLoading}
							disabled={passwordLoading || !effectiveIdentity || !passwordDraft}
							className="max-md:min-h-[44px] max-md:h-11"
							data-testid="privacy-shield-password-submit"
						>
							{t("auth.privacyUnlockByPasswordBtn")}
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							disabled={passwordLoading}
							onClick={() => {
								setPasswordMode(false);
								setPasswordDraft("");
								setPasswordError(null);
							}}
							className="max-md:min-h-[44px] max-md:h-11"
						>
							{t("auth.privacyBackToPinBtn")}
						</DenteButton>
					</form>
				) : (
					<>
						<PrivacyShieldDotsAndError pin={pin} errorText={errorText} />
						<DoctorPrivacyShieldPinPad
							pin={pin}
							loading={loading}
							onKeyPress={handleKeyPress}
							onClear={handleClear}
							onBackspace={handleBackspace}
						/>
						<div className="pt-2 pb-1">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								multiline={true}
								disabled={loading}
								onClick={() => setPasswordMode(true)}
								className="text-[var(--ink-muted)] hover:text-[var(--ink)] text-xs max-md:min-h-[44px] max-md:h-11"
								leftIcon={<KeyRound className="w-3.5 h-3.5 shrink-0" />}
								data-testid="privacy-shield-forgot-pin-btn"
							>
								{t("auth.forgotPinUsePassword")}
							</DenteButton>
						</div>
					</>
				)}
				<PrivacyShieldFooter onFullLock={onFullLock} onClinicLogout={onClinicLogout} />
			</div>
		</div>
	);
}
