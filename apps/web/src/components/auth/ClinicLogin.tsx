import {
	ArrowRight,
	Building,
	Eye,
	EyeOff,
	KeyRound,
	Shield,
	Sparkles,
	Zap,
} from "lucide-react";
import type React from "react";
import { useState } from "react";
import {
	DEMO_SHOWCASE_ORG_ID,
	enableDemoShowcaseMode,
	isDemoShowcaseMode,
} from "../../lib/demoMode";
import {
	DENTE_CLINIC_TOKEN_KEY,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { clinicLoginApi } from "../../services/authApi";
import { useTranslation } from "../../i18n";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { ForgotPasswordHelpPanel } from "./ForgotPasswordHelpPanel";

interface ClinicLoginProps {
	onLoginSuccess: (clinicProfile: {
		id?: string | undefined;
		organizationId?: string | undefined;
		name?: string | undefined;
		email?: string | undefined;
		[key: string]: unknown;
	}) => void;
	onSwitchToUserLogin?: (() => void) | undefined;
	onSwitchToDemoTour?: (() => void) | undefined;
}

export function ClinicLogin({
	onLoginSuccess,
	onSwitchToUserLogin,
	onSwitchToDemoTour,
}: ClinicLoginProps) {
	const { t } = useTranslation("auth");
	const [email, setEmail] = useState(() =>
		isDemoShowcaseMode() ? "clinic@example.com" : "",
	);
	const [password, setPassword] = useState(() =>
		isDemoShowcaseMode() ? "dente2026" : "",
	);
	const [showPassword, setShowPassword] = useState(false);
	const [showForgotHelp, setShowForgotHelp] = useState(false);
	const [loading, setLoading] = useState(false);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!email || !password) {
			showToast(t("auth.toastFillClinicCredentials"), "warning");
			return;
		}

		if (password.length < 8) {
			showToast(t("auth.toastPasswordMin8"), "warning");
			return;
		}

		setLoading(true);
		try {
			const data = await clinicLoginApi(email.trim(), password);

			safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, data.clinicToken);
			showToast(t("auth.toastClinicSignedIn"), "success");
			onLoginSuccess(data.clinicProfile);
		} catch (err: unknown) {
			logger.error(err);
			const message = err instanceof Error ? err.message : t("auth.toastClinicInvalidCredentials");
			showToast(message, "error");
		} finally {
			setLoading(false);
		}
	};

	const handleDemoLogin = async () => {
		setLoading(true);
		try {
			enableDemoShowcaseMode();
			const demoClinicToken = "demo-showcase-clinic-token";
			safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, demoClinicToken);
			showToast(t("auth.toastDemoClinicActive"), "success");
			onLoginSuccess({
				id: DEMO_SHOWCASE_ORG_ID,
				name: t("auth.demoClinicName"),
				email: "clinic@example.com",
			});
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className="auth-view-content animate-fade-in-up">
			<div className="auth-header-center">
				<div className="auth-logo-box">
					<Shield size={34} />
				</div>
				<h2 className="auth-logo-title">DENTE</h2>
				<p className="auth-logo-subtitle">{t("auth.terminalSubtitle")}</p>
				<div className="auth-role-badge">
					<Building size={14} /> {t("auth.sharedShiftBadge")}
				</div>
			</div>

			{showForgotHelp ? (
				<ForgotPasswordHelpPanel
					mode="clinic"
					onBack={() => setShowForgotHelp(false)}
				/>
			) : (
			<form onSubmit={handleSubmit} className="auth-form">
				<div className="auth-form-group">
					<label htmlFor="clinic-login-email" className="auth-label">
						<Building size={15} className="auth-icon-inline" /> {t("auth.clinicEmailOrIdLabel")}
					</label>
					<DenteInput
						id="clinic-login-email"
						type="text"
						dir="ltr"
						value={email}
						onChange={(e) => setEmail(e.target.value)}
						placeholder={t("auth.clinicEmailOrIdPlaceholder")}
						className="auth-input"
						disabled={loading}
						autoComplete="username"
					/>
				</div>

				<div className="auth-form-group">
					<div className="auth-label-row">
						<label htmlFor="clinic-login-password" className="auth-label">
							<KeyRound size={15} className="auth-icon-inline" /> {t("auth.passwordLabel")}
						</label>
						<span className="auth-input-subhint">{t("auth.passwordMinHint")}</span>
					</div>
					<DenteInput
						id="clinic-login-password"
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
					<div className="flex justify-end pt-1">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowForgotHelp(true)}
							className="auth-link-btn !h-7 !min-h-0 max-md:!min-h-[44px] max-md:!h-11 !px-2 !text-xs"
							data-testid="clinic-login-forgot-password-btn"
						>
							{t("auth.forgotPassword")}
						</DenteButton>
					</div>
				</div>

				<DenteButton type="submit" variant="primary" size="lg" fullWidth loading={loading} className="auth-submit-btn auth-submit-btn--glow" rightIcon={!loading ? <ArrowRight size={18} /> : undefined}>
					{t("auth.signInClinicBtn")}
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="md"
					fullWidth
					onClick={handleDemoLogin}
					disabled={loading}
					className="auth-demo-btn"
					leftIcon={<Zap size={18} />}
				>
					{t("auth.quickDemoClinicBtn")}
				</DenteButton>
			</form>
			)}

			<div className="auth-footer-hints auth-footer-hints--border">
				{onSwitchToUserLogin && (
					<div style={{ marginBottom: "8px" }}>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onSwitchToUserLogin}
							className="auth-link-btn"
						>
							{t("auth.personalLoginLink")}
						</DenteButton>
					</div>
				)}
				{onSwitchToDemoTour && (
					<div>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onSwitchToDemoTour}
							className="auth-link-btn"
							leftIcon={<Sparkles size={13} />}
						>
							{t("auth.chooseDemoRoleLongLink")}
						</DenteButton>
					</div>
				)}
			</div>
		</div>
	);
}
