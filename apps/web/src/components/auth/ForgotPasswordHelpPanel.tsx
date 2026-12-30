import {
	AlertCircle,
	ArrowLeft,
	Building2,
	CheckCircle2,
	Eye,
	EyeOff,
	KeyRound,
	Laptop,
	ShieldAlert,
	UserCheck,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	confirmPasswordRecoveryApi,
	localPhysicalOwnerResetApi,
	requestPasswordRecoveryApi,
	resetOwnerPasswordByRecoveryKeyApi,
} from "../../services/authApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteRadioGroup } from "../ui/DenteRadioGroup";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteTextarea } from "../ui/DenteTextarea";
import { getSamplePhoneForCountry, useClinicLocale } from "../../i18n";

export type RecoveryPanelTab = "request" | "confirm" | "owner_bip39";

export interface ForgotPasswordHelpPanelProps {
	readonly mode: "user" | "clinic";
	readonly onBack: () => void;
	readonly initialTab?: RecoveryPanelTab | undefined;
	readonly initialToken?: string | undefined;
	readonly onResetCompleted?: (() => void) | undefined;
}

/**
 * Встроенная панель восстановления доступа (Depth = 1, без модалок-матрёшек).
 * Без технического жаргона, с рабочими сценариями для сотрудника и владельца клиники:
 * - запрос сброса (всегда нейтральный ответ против перебора адресов),
 * - ввод одноразового кода или переход по ссылке от администратора,
 * - сброс пароля владельца по 12 словам с бумажного листа восстановления,
 * - локальный сброс на главном компьютере клиники (только настольное приложение).
 */
export const ForgotPasswordHelpPanel: React.FC<ForgotPasswordHelpPanelProps> = ({
	mode,
	onBack,
	initialTab = "request",
	initialToken = "",
	onResetCompleted,
}) => {
	const { t, countryCode } = useClinicLocale();
	const phoneExample = getSamplePhoneForCountry(countryCode);
	const [activeTab, setActiveTab] = useState<RecoveryPanelTab>(() =>
		initialToken.trim() ? "confirm" : initialTab,
	);
	const [identifier, setIdentifier] = useState("");
	const [requestChannel, setRequestChannel] = useState<"auto" | "admin_request">("auto");
	const [token, setToken] = useState(initialToken);
	const [recoveryPhrase, setRecoveryPhrase] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);

	const [isDesktopShell, setIsDesktopShell] = useState(false);
	const [showLocalReset, setShowLocalReset] = useState(false);
	const [localChallenge, setLocalChallenge] = useState("");
	const [localSignature, setLocalSignature] = useState("");

	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [successMessage, setSuccessMessage] = useState<string | null>(null);

	useEffect(() => {
		setIsDesktopShell(
			typeof window !== "undefined" && Boolean(window.denteDesktopNative),
		);
	}, []);

	useEffect(() => {
		if (initialToken.trim()) {
			setToken(initialToken.trim());
			setActiveTab("confirm");
		}
	}, [initialToken]);

	const switchTab = (nextTab: RecoveryPanelTab) => {
		setActiveTab(nextTab);
		setError(null);
		setSuccessMessage(null);
	};

	const handleRequestSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		setSuccessMessage(null);
		const trimmed = identifier.trim();
		if (!trimmed) {
			setError(t("auth.recoveryErrEnterEmailPhone"));
			return;
		}
		setSubmitting(true);
		try {
			const res = await requestPasswordRecoveryApi({
				identifier: trimmed,
				channel: requestChannel,
			});
			setSuccessMessage(res.message);
			showToast(t("auth.recoveryToastAccepted"), "success");
		} catch (err: unknown) {
			clientLogger.warn("[ForgotPasswordHelpPanel] Recovery request failed", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: t("auth.recoveryErrRequestFailed");
			setError(msg);
		} finally {
			setSubmitting(false);
		}
	};

	const handleConfirmSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		setSuccessMessage(null);
		if (token.trim().length < 16) {
			setError(t("auth.recoveryErrCodeShort"));
			return;
		}
		if (newPassword.length < 8) {
			setError(t("auth.toastPasswordMin8"));
			return;
		}
		setSubmitting(true);
		try {
			const res = await confirmPasswordRecoveryApi({
				token: token.trim(),
				newPassword,
			});
			setSuccessMessage(res.message);
			setToken("");
			setNewPassword("");
			showToast(t("auth.recoveryToastUpdated"), "success");
			onResetCompleted?.();
		} catch (err: unknown) {
			clientLogger.warn("[ForgotPasswordHelpPanel] Recovery confirm failed", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: t("auth.recoveryErrCodeInvalid");
			setError(msg);
		} finally {
			setSubmitting(false);
		}
	};

	const handleOwnerBip39Submit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		setSuccessMessage(null);
		const words = recoveryPhrase.trim().split(/\s+/).filter(Boolean);
		if (!identifier.trim()) {
			setError(t("auth.recoveryErrEnterOwnerLogin"));
			return;
		}
		if (words.length !== 12) {
			setError(t("auth.recoveryErrNeed12Words"));
			return;
		}
		if (newPassword.length < 8) {
			setError(t("auth.toastPasswordMin8"));
			return;
		}
		setSubmitting(true);
		try {
			const res = await resetOwnerPasswordByRecoveryKeyApi({
				identifier: identifier.trim(),
				recoveryPhrase: words.join(" "),
				newPassword,
			});
			setSuccessMessage(res.message);
			setRecoveryPhrase("");
			setNewPassword("");
			showToast(t("auth.recoveryToastOwnerUpdated"), "success");
			onResetCompleted?.();
		} catch (err: unknown) {
			clientLogger.warn("[ForgotPasswordHelpPanel] Owner BIP-39 reset failed", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: t("auth.recoveryErrBip39Failed");
			setError(msg);
		} finally {
			setSubmitting(false);
		}
	};

	const handleLocalPhysicalResetSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		setSuccessMessage(null);
		if (!identifier.trim() || newPassword.length < 8) {
			setError(t("auth.recoveryErrLocalCreds"));
			return;
		}
		if (!localChallenge.trim() || !localSignature.trim()) {
			setError(t("auth.recoveryErrLocalChallenge"));
			return;
		}
		setSubmitting(true);
		try {
			const res = await localPhysicalOwnerResetApi({
				identifier: identifier.trim(),
				newPassword,
				hwAgentChallenge: localChallenge.trim(),
				hwAgentSignature: localSignature.trim(),
			});
			setSuccessMessage(res.message);
			setLocalChallenge("");
			setLocalSignature("");
			setNewPassword("");
			showToast(t("auth.recoveryToastLocalReset"), "success");
			onResetCompleted?.();
		} catch (err: unknown) {
			clientLogger.warn("[ForgotPasswordHelpPanel] Local physical reset failed", err);
			const msg =
				err instanceof HttpResponseError && err.message.trim()
					? err.message
					: t("auth.recoveryErrLocalDesktopOnly");
			setError(msg);
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div
			className="space-y-3 animate-fade-in"
			data-testid={`forgot-password-panel-${mode}`}
		>
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 p-3.5 space-y-3">
				<div className="flex items-start gap-2.5">
					<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0 mt-0.5">
						<KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">
							{t("auth.recoveryTitle")}
						</h3>
						<p className="m-0 mt-0.5 text-xs leading-snug text-[var(--ink-muted)]">
							{t("auth.recoverySubtitle")}
						</p>
					</div>
				</div>

				<DenteSegmented
					ariaLabel={t("auth.recoveryMethodAria")}
					fullWidth
					size="sm"
					value={activeTab}
					onChange={(val) => switchTab(val)}
					options={[
						{ value: "request", label: t("auth.recoveryTabRequest") },
						{ value: "confirm", label: t("auth.recoveryTabConfirm") },
						{ value: "owner_bip39", label: t("auth.recoveryTabBip39") },
					]}
				/>

				{error ? (
					<div
						role="alert"
						className="rounded-lg border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3 py-2 flex items-start gap-2 text-xs text-[var(--bad-fg)]"
						data-testid="forgot-password-error"
					>
						<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
						<span className="break-words">{error}</span>
					</div>
				) : null}

				{successMessage ? (
					<div
						role="status"
						className="rounded-lg border border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] px-3 py-2.5 flex items-start gap-2 text-xs text-[var(--ink)]"
						data-testid="forgot-password-success"
					>
						<CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--ok-fg)] mt-0.5" aria-hidden="true" />
						<span className="break-words">{successMessage}</span>
					</div>
				) : null}

				{activeTab === "request" ? (
					<form onSubmit={(e) => void handleRequestSubmit(e)} className="space-y-2.5">
						<DenteInput
							label={t("auth.emailOrPhoneLabel")}
							type="text"
							dir="ltr"
							value={identifier}
							onChange={(e) => setIdentifier(e.target.value)}
							placeholder={t("auth.recoveryEmailPhonePlaceholder", { phoneExample })}
							disabled={submitting}
							autoComplete="username"
							data-testid="recovery-request-identifier"
						/>
						<DenteRadioGroup
							name={`recovery-channel-${mode}`}
							orientation="horizontal"
							value={requestChannel}
							onChange={(val) => setRequestChannel(val)}
							options={[
								{ value: "auto", label: t("auth.recoveryChannelAuto") },
								{ value: "admin_request", label: t("auth.recoveryChannelAdmin") },
							]}
						/>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							fullWidth
							loading={submitting}
							className="max-md:min-h-[44px] max-md:h-11"
							data-testid="recovery-request-submit"
						>
							{t("auth.recoverySendRequestBtn")}
						</DenteButton>
					</form>
				) : null}

				{activeTab === "confirm" ? (
					<form onSubmit={(e) => void handleConfirmSubmit(e)} className="space-y-2.5">
						<DenteInput
							label={t("auth.recoveryCodeLabel")}
							type="text"
							dir="ltr"
							value={token}
							onChange={(e) => setToken(e.target.value)}
							placeholder={t("auth.recoveryCodePlaceholder")}
							disabled={submitting}
							autoComplete="one-time-code"
							data-testid="recovery-confirm-token"
						/>
						<DenteInput
							label={t("auth.recoveryNewPasswordLabel")}
							type={showPassword ? "text" : "password"}
							dir="ltr"
							value={newPassword}
							onChange={(e) => setNewPassword(e.target.value)}
							placeholder={t("auth.passwordMinHint")}
							disabled={submitting}
							autoComplete="new-password"
							data-testid="recovery-confirm-password"
							rightSlot={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowPassword((v) => !v)}
									aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
									className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
								>
									{showPassword ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
								</DenteButton>
							}
						/>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							fullWidth
							loading={submitting}
							className="max-md:min-h-[44px] max-md:h-11"
							data-testid="recovery-confirm-submit"
						>
							{t("auth.recoverySetPasswordBtn")}
						</DenteButton>
					</form>
				) : null}

				{activeTab === "owner_bip39" ? (
					<form onSubmit={(e) => void handleOwnerBip39Submit(e)} className="space-y-2.5">
						<DenteInput
							label={t("auth.recoveryOwnerLoginLabel")}
							type="text"
							dir="ltr"
							value={identifier}
							onChange={(e) => setIdentifier(e.target.value)}
							placeholder={t("auth.recoveryOwnerLoginPlaceholder")}
							disabled={submitting}
							autoComplete="username"
							data-testid="recovery-bip39-identifier"
						/>
						<DenteTextarea
							id={`recovery-phrase-${mode}`}
							label={t("auth.recoveryBip39Label")}
							dir="ltr"
							rows={3}
							value={recoveryPhrase}
							onChange={(e) => setRecoveryPhrase(e.target.value)}
							placeholder={t("auth.recoveryBip39Placeholder")}
							disabled={submitting}
							className="font-mono text-xs resize-none"
							data-testid="recovery-bip39-phrase"
						/>
						<DenteInput
							label={t("auth.recoveryOwnerNewPasswordLabel")}
							type={showPassword ? "text" : "password"}
							dir="ltr"
							value={newPassword}
							onChange={(e) => setNewPassword(e.target.value)}
							placeholder={t("auth.passwordMinHint")}
							disabled={submitting}
							autoComplete="new-password"
							data-testid="recovery-bip39-password"
							rightSlot={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowPassword((v) => !v)}
									aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
									className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
								>
									{showPassword ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
								</DenteButton>
							}
						/>
						<DenteButton
							type="submit"
							variant="primary"
							size="md"
							fullWidth
							loading={submitting}
							className="max-md:min-h-[44px] max-md:h-11"
							data-testid="recovery-bip39-submit"
						>
							{t("auth.recoveryResetOwnerBtn")}
						</DenteButton>
					</form>
				) : null}

				{isDesktopShell ? (
					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-2">
						<div className="flex items-center justify-between gap-2">
							<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink)]">
								<Laptop className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
								{t("auth.recoveryLocalResetTitle")}
							</span>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowLocalReset((v) => !v)}
								className="max-md:min-h-[44px] max-md:h-11"
								data-testid="toggle-local-physical-reset"
							>
								{showLocalReset ? t("common.hide") : t("common.open")}
							</DenteButton>
						</div>
						{showLocalReset ? (
							<form
								onSubmit={(e) => void handleLocalPhysicalResetSubmit(e)}
								className="space-y-2 pt-1"
							>
								<DenteInput
									label={t("auth.recoveryLocalOwnerLoginLabel")}
									type="text"
									dir="ltr"
									value={identifier}
									onChange={(e) => setIdentifier(e.target.value)}
									disabled={submitting}
									data-testid="local-reset-identifier"
								/>
								<DenteInput
									label={t("auth.recoveryNewPasswordLabel")}
									type="password"
									dir="ltr"
									value={newPassword}
									onChange={(e) => setNewPassword(e.target.value)}
									disabled={submitting}
									data-testid="local-reset-password"
								/>
								<DenteInput
									label={t("auth.recoveryLocalChallengeLabel")}
									type="text"
									dir="ltr"
									value={localChallenge}
									onChange={(e) => setLocalChallenge(e.target.value)}
									disabled={submitting}
									data-testid="local-reset-challenge"
								/>
								<DenteInput
									label={t("auth.recoveryLocalSignatureLabel")}
									type="password"
									dir="ltr"
									value={localSignature}
									onChange={(e) => setLocalSignature(e.target.value)}
									disabled={submitting}
									data-testid="local-reset-signature"
								/>
								<DenteButton
									type="submit"
									variant="secondary"
									size="sm"
									fullWidth
									loading={submitting}
									className="max-md:min-h-[44px] max-md:h-11"
									data-testid="local-reset-submit"
								>
									{t("auth.recoveryLocalSubmitBtn")}
								</DenteButton>
							</form>
						) : null}
					</div>
				) : null}

				<div className="space-y-2 pt-1 border-t border-[var(--line-subtle)]">
					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-1">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<UserCheck className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<span>{t("auth.recoveryStaffHelpTitle")}</span>
						</div>
						<p className="m-0 text-xs leading-snug text-[var(--ink-muted)]">
							{t("auth.recoveryStaffHelpBody")}
						</p>
					</div>

					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-1">
						<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
							<Building2 className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
							<span>{t("auth.recoveryOwnerHelpTitle")}</span>
						</div>
						<p className="m-0 text-xs leading-snug text-[var(--ink-muted)]">
							{mode === "clinic"
								? t("auth.recoveryOwnerHelpClinicBody")
								: t("auth.recoveryOwnerHelpUserBody")}
						</p>
					</div>

					<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5 flex items-start gap-2">
						<ShieldAlert className="w-4 h-4 shrink-0 text-[var(--ink-muted)] mt-0.5" aria-hidden="true" />
						<p className="m-0 text-xs leading-snug text-[var(--ink-muted)]">
							{t("auth.recoverySessionsRevokedNote")}
						</p>
					</div>
				</div>
			</div>

			<DenteButton
				type="button"
				variant="secondary"
				size="md"
				fullWidth
				onClick={onBack}
				leftIcon={<ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
				className="max-md:min-h-[44px] max-md:h-11"
				data-testid={`forgot-password-back-btn-${mode}`}
			>
				{t("auth.recoveryBackToLogin")}
			</DenteButton>
		</div>
	);
};
