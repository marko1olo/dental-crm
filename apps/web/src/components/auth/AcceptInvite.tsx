import {
	AlertCircle,
	ArrowRight,
	CheckCircle2,
	Clock,
	Eye,
	EyeOff,
	KeyRound,
	RefreshCw,
	Shield,
	ShieldOff,
	User,
} from "lucide-react";
import type { InvitePreviewResult } from "../../services/invitationsApi";
import { getLocalizedStaffRole, useTranslation } from "../../i18n";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import type { StaffUser } from "./staffPinPad/staffPinPadTypes";
import {
	getInviteTerminalStateCopy,
	useAcceptInvite,
	validateAcceptInviteForm,
} from "./useAcceptInvite";

export { validateAcceptInviteForm };

export interface AcceptInviteProps {
	token: string;
	onSuccess: (
		clinicProfile: { organizationId?: string; [key: string]: unknown },
		userProfile?: StaffUser | Record<string, unknown> | null,
	) => void;
	onCancel: () => void;
	/** Инъекция предзагруженного статуса для юнит-тестов и предпросмотра. */
	initialPreview?: InvitePreviewResult | null | undefined;
}

export function AcceptInvite({
	token,
	onSuccess,
	onCancel,
	initialPreview,
}: AcceptInviteProps) {
	const { t } = useTranslation("auth");
	const {
		preview,
		checking,
		checkError,
		fullName,
		setFullName,
		password,
		setPassword,
		showPassword,
		setShowPassword,
		pinCode,
		setPinCode,
		loading,
		formError,
		reloadPreview,
		handleSubmit,
	} = useAcceptInvite({ token, onSuccess, initialPreview });

	const renderBody = () => {
		if (checking) {
			return (
				<div
					className="py-6 text-center space-y-2"
					data-testid="accept-invite-checking"
				>
					<p className="text-sm font-medium text-[var(--ink)] m-0">
						{t("auth.inviteCheckingTitle")}
					</p>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						{t("auth.inviteCheckingSubtitle")}
					</p>
				</div>
			);
		}

		if (checkError) {
			return (
				<div
					role="alert"
					data-testid="accept-invite-check-error"
					className="space-y-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-4 text-sm text-[var(--ink)]"
				>
					<div className="flex items-start gap-2.5">
						<AlertCircle
							size={18}
							className="text-[var(--danger)] shrink-0 mt-0.5"
						/>
						<p className="m-0 text-xs leading-relaxed text-[var(--danger)] font-medium">
							{checkError}
						</p>
					</div>
					<div className="flex flex-col sm:flex-row gap-2">
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							fullWidth
							onClick={reloadPreview}
							leftIcon={<RefreshCw size={15} />}
						>
							{t("auth.inviteRetryCheck")}
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							fullWidth
							onClick={onCancel}
						>
							{t("auth.inviteGoToLogin")}
						</DenteButton>
					</div>
				</div>
			);
		}

		if (preview && preview.status !== "valid") {
			const copy = getInviteTerminalStateCopy(preview.status, preview.message, t);
			const StatusIcon =
				preview.status === "accepted"
					? CheckCircle2
					: preview.status === "expired"
						? Clock
						: ShieldOff;

			return (
				<div
					className="space-y-4 text-center"
					data-testid={`accept-invite-state-${preview.status}`}
				>
					<div className="flex justify-center">
						<DenteBadge
							tone={copy.badgeTone}
							icon={<StatusIcon size={13} />}
						>
							{copy.badgeLabel}
						</DenteBadge>
					</div>
					<div className="space-y-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 text-start">
						<h3 className="text-base font-semibold text-[var(--ink)] m-0">
							{copy.title}
						</h3>
						{preview.clinicName && (
							<p className="text-xs font-medium text-[var(--ink-2)] m-0">
								{t("auth.clinicLabel", { clinicName: preview.clinicName })}
							</p>
						)}
						<p className="text-sm text-[var(--ink-muted)] leading-relaxed m-0">
							{copy.description}
						</p>
					</div>
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						fullWidth
						onClick={onCancel}
						className="auth-submit-btn"
						rightIcon={<ArrowRight size={16} />}
					>
						{copy.primaryLabel}
					</DenteButton>
				</div>
			);
		}

		return (
			<>
				{(preview?.clinicName || preview?.role || preview?.email) && (
					<div
						className="mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3.5 py-3 space-y-1.5"
						data-testid="accept-invite-context"
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-sm font-semibold text-[var(--ink)]">
								{preview.clinicName || t("auth.inviteClinicFallback")}
							</span>
							{preview.role && (
								<DenteBadge tone="accent">
									{getLocalizedStaffRole(preview.role, t)}
								</DenteBadge>
							)}
						</div>
						{preview.email && (
							<p className="text-xs text-[var(--ink-muted)] m-0 break-words">
								{t("auth.inviteLoginEmailLabel")}{" "}
								<strong dir="ltr" className="text-[var(--ink)] break-all">{preview.email}</strong>
							</p>
						)}
					</div>
				)}

				<form onSubmit={handleSubmit} className="auth-form" noValidate>
					<div className="auth-form-group">
						<label htmlFor="accept-invite-fullname" className="auth-label">
							<User size={14} className="auth-icon-inline" /> {t("auth.inviteFullNameLabel")}
						</label>
						<DenteInput
							id="accept-invite-fullname"
							type="text"
							value={fullName}
							onChange={(e) => setFullName(e.target.value)}
							placeholder={t("auth.inviteFullNamePlaceholder")}
							className="auth-input"
							disabled={loading}
							autoComplete="name"
						/>
					</div>

					<div className="auth-form-group">
						<div className="flex items-center justify-between gap-2">
							<label htmlFor="accept-invite-password" className="auth-label">
								<KeyRound size={14} className="auth-icon-inline" /> {t("auth.invitePasswordLabel")}
							</label>
							<span className="text-xs text-[var(--ink-muted)]">{t("auth.passwordMinHint")}</span>
						</div>
						<DenteInput
							id="accept-invite-password"
							type={showPassword ? "text" : "password"}
							dir="ltr"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							placeholder={t("auth.invitePasswordMinPlaceholder")}
							className="auth-input auth-input--with-icon"
							disabled={loading}
							autoComplete="new-password"
							rightSlot={
								<DenteButton
									variant="ghost"
									size="sm"
									type="button"
									className="text-[var(--ink-muted)] hover:text-[var(--ink)]"
									onClick={() => setShowPassword((v) => !v)}
									tabIndex={-1}
									aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
									leftIcon={
										showPassword ? (
											<EyeOff aria-hidden="true" />
										) : (
											<Eye aria-hidden="true" />
										)
									}
								/>
							}
						/>
					</div>

					<div className="auth-form-group">
						<div className="flex items-center justify-between gap-2">
							<label htmlFor="accept-invite-pincode" className="auth-label">
								<KeyRound size={14} className="auth-icon-inline" /> {t("auth.invitePinOptionalLabel")}
							</label>
							<span className="text-xs text-[var(--ink-muted)]">{t("auth.invitePinRangeHint")}</span>
						</div>
						<DenteInput
							id="accept-invite-pincode"
							type="text"
							dir="ltr"
							inputMode="numeric"
							maxLength={12}
							value={pinCode}
							onChange={(e) =>
								setPinCode(e.target.value.replace(/\D/g, "").slice(0, 12))
							}
							placeholder={t("auth.invitePinExamplePlaceholder")}
							className="auth-input"
							disabled={loading}
						/>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							{t("auth.invitePinLaterHint")}
						</p>
					</div>

					{formError && (
						<div
							role="alert"
							data-testid="accept-invite-error-banner"
							className="flex flex-col gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2.5 text-xs font-medium text-[var(--danger)]"
						>
							<span>{formError}</span>
						</div>
					)}

					<DenteButton
						type="submit"
						variant="primary"
						size="lg"
						fullWidth
						loading={loading}
						className="auth-submit-btn"
						rightIcon={!loading ? <ArrowRight size={16} /> : undefined}
					>
						{t("auth.inviteActivateBtn")}
					</DenteButton>
				</form>

				<div className="auth-footer-hints auth-footer-hints--border">
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onCancel}
						className="auth-link-btn"
					>
						{t("auth.recoveryBackToLogin")}
					</DenteButton>
				</div>
			</>
		);
	};

	return (
		<div className="auth-overlay">
			<div className="auth-glow auth-glow--left" />
			<div className="auth-glow auth-glow--right" />
			<div className="auth-modal animate-fade-in-up">
				<div className="auth-header-center">
					<div className="auth-logo-box">
						<Shield size={34} />
					</div>
					<h2 className="auth-logo-title">DENTE</h2>
					<p className="auth-logo-subtitle">{t("auth.inviteSubtitle")}</p>
				</div>

				{renderBody()}
			</div>
		</div>
	);
}
