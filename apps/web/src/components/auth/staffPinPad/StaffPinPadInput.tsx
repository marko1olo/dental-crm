import React, { useState } from "react";
import { Delete, Eye, EyeOff, KeyRound, Lock, UserCheck, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { useTranslation } from "../../../i18n";
import { DEMO_CHIEF_DOCTOR } from "../staffUnlockState";
import type { StaffUser } from "./staffPinPadTypes";

interface StaffPinPadInputProps {
	selectedUser: StaffUser | null;
	pin: string;
	loading: boolean;
	errorShake: boolean;
	errorText: string | null;
	listPhase: "loading" | "failed" | "empty" | "ready";
	onKeyPress: (num: string) => void;
	onBackspace: () => void;
	onReset: () => void;
	onDemoLogin: () => void;
	onPasswordUnlock?: ((identity: string, password: string) => Promise<void>) | undefined;
}

export function StaffPinPadInput({
	selectedUser,
	pin,
	loading,
	errorShake,
	errorText,
	listPhase,
	onKeyPress,
	onBackspace,
	onReset,
	onDemoLogin,
	onPasswordUnlock,
}: StaffPinPadInputProps) {
	const { t } = useTranslation("auth");
	const [usePasswordMode, setUsePasswordMode] = useState(false);
	const [identityInput, setIdentityInput] = useState("");
	const [passwordInput, setPasswordInput] = useState("");
	const [showPassword, setShowPassword] = useState(false);

	const effectiveIdentity =
		identityInput.trim() || selectedUser?.email?.trim() || selectedUser?.phone?.trim() || "";

	const handlePasswordFormSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (!onPasswordUnlock || !effectiveIdentity || !passwordInput) return;
		void onPasswordUnlock(effectiveIdentity, passwordInput);
	};

	if (usePasswordMode && onPasswordUnlock) {
		return (
			<div className="auth-modal-right" data-testid="staff-pinpad-password-mode">
				<div className="auth-pin-header">
					<div className="auth-pin-icon">
						<KeyRound size={24} />
					</div>
					<h4>{selectedUser ? String(selectedUser?.fullName || "") : t("auth.passwordUnlockTitle")}</h4>
					<div className="auth-pin-target" aria-live="polite">
						{t("auth.passwordUnlockSubtitle")}
					</div>
				</div>

				{errorText && (
					<div
						role="alert"
						className="rounded-lg bg-[var(--bad-bg)] text-[var(--bad-fg)] px-3 py-2 mb-3 w-full max-w-[280px] text-xs text-center"
					>
						{errorText}
					</div>
				)}

				<form onSubmit={handlePasswordFormSubmit} className="w-full max-w-[280px] space-y-3 text-start">
					<DenteInput
						type="text"
						dir="ltr"
						label={t("auth.emailOrPhoneLabel")}
						value={identityInput || selectedUser?.email || selectedUser?.phone || ""}
						onChange={(e) => setIdentityInput(e.target.value)}
						placeholder={t("auth.reauthLoginPlaceholder")}
						disabled={loading}
						autoComplete="username"
						data-testid="staff-pinpad-password-identity"
					/>
					<DenteInput
						type={showPassword ? "text" : "password"}
						dir="ltr"
						label={t("auth.personalPasswordLabel")}
						value={passwordInput}
						onChange={(e) => setPasswordInput(e.target.value)}
						placeholder={t("auth.enterPasswordPlaceholder")}
						disabled={loading}
						autoComplete="current-password"
						data-testid="staff-pinpad-password-input"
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
						loading={loading}
						disabled={loading || !effectiveIdentity || !passwordInput}
						className="max-md:min-h-[44px] max-md:h-11"
						data-testid="staff-pinpad-password-submit"
					>
						{t("auth.signInByPasswordBtn")}
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						disabled={loading}
						onClick={() => {
							setUsePasswordMode(false);
							setPasswordInput("");
						}}
						className="max-md:min-h-[44px] max-md:h-11"
						data-testid="staff-pinpad-back-to-pin"
					>
						{t("auth.backToPinBtn")}
					</DenteButton>
				</form>
			</div>
		);
	}
	return (
		<div className="auth-modal-right">
			<div className="auth-pin-header">
				<div className="auth-pin-icon">
					{selectedUser ? <UserCheck size={24} /> : <Lock size={24} />}
				</div>
				<h4>{selectedUser ? String(selectedUser?.fullName || "") : t("auth.selectProfileTitle")}</h4>
				<div className="auth-pin-target" aria-live="polite">
					{loading ? t("auth.checkingPin") : selectedUser ? t("auth.enterPinPrompt") : t("auth.tapStaffLeft")}
				</div>
			</div>

			<div className={`auth-pin-dots ${errorShake ? "animate-shake" : ""}`}>
				{[0, 1, 2, 3].map((slot) => (
					<div
						key={`pin-dot-slot-${slot}`}
						className={`auth-pin-dot ${pin.length > slot ? "filled" : ""}`}
					/>
				))}
			</div>

			{errorText && (
				<div
					role="alert"
					style={{
						background: "var(--bad-bg)",
						color: "var(--bad-fg)",
						borderRadius: "8px",
						padding: "8px 12px",
						marginBottom: "16px",
						maxWidth: "260px",
						fontSize: "12px",
						lineHeight: 1.4,
						textAlign: "center",
					}}
				>
					{errorText}
				</div>
			)}

			<div dir="ltr" className="auth-pin-grid">
				{["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((num) => (
					<DenteButton
						key={num}
						variant="secondary"
						size="lg"
						type="button"
						className="auth-pin-btn"
						disabled={loading}
						onClick={() => onKeyPress(num)}
					>
						{num}
					</DenteButton>
				))}
				<DenteButton
					variant="ghost"
					size="lg"
					type="button"
					className="auth-pin-btn auth-pin-btn--secondary"
					disabled={loading}
					onClick={onReset}
				>
					{t("common.resetShort")}
				</DenteButton>
				<DenteButton
					key="0"
					variant="secondary"
					size="lg"
					type="button"
					className="auth-pin-btn"
					disabled={loading}
					onClick={() => onKeyPress("0")}
				>
					0
				</DenteButton>
				<DenteButton
					variant="destructive-ghost"
					size="lg"
					type="button"
					className="auth-pin-btn auth-pin-btn--danger"
					disabled={loading}
					onClick={onBackspace}
					aria-label={t("auth.deleteDigitAria")}
					leftIcon={<Delete className="w-4 h-4 shrink-0 text-current" />}
				/>
			</div>

			{onPasswordUnlock ? (
				<div className="pt-2">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						multiline={true}
						disabled={loading}
						onClick={() => setUsePasswordMode(true)}
						className="auth-link-btn max-md:min-h-[44px] max-md:h-11 !text-xs"
						leftIcon={<KeyRound size={14} />}
						data-testid="staff-pinpad-forgot-pin-btn"
					>
						{t("auth.forgotPinUsePassword")}
					</DenteButton>
				</div>
			) : null}

			{isDemoShowcaseMode() && (selectedUser?.id === DEMO_CHIEF_DOCTOR.id || listPhase !== "ready") && (
				<DenteButton
					variant="secondary"
					size="md"
					type="button"
					className="auth-demo-btn"
					disabled={loading}
					onClick={onDemoLogin}
				>
					<Zap size={16} className="auth-demo-btn-icon" />
					<span>{t("auth.demoChiefLogin")}</span>
				</DenteButton>
			)}
		</div>
	);
}
