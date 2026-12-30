import { AlertCircle, Eye, EyeOff, ShieldCheck } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import { updateMyPasswordApi } from "../../services/authApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput, ResponsiveModalSurface } from "../ui";
import { useTranslation } from "../../i18n";

export interface MustChangePasswordModalProps {
	readonly isOpen: boolean;
	readonly userFullName?: string | undefined;
	readonly onCompleted: () => void;
}

/**
 * Компактный шаг обязательной смены временного пароля на личный (`users.must_change_password = true`, 08W-B).
 * Построен на `ResponsiveModalSurface`, без технического жаргона, Primary CTA не блокируется (`8e`).
 */
export const MustChangePasswordModal: React.FC<MustChangePasswordModalProps> = ({
	isOpen,
	userFullName,
	onCompleted,
}) => {
	const { t } = useTranslation("auth");
	const [currentPassword, setCurrentPassword] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [showCurrent, setShowCurrent] = useState(false);
	const [showNew, setShowNew] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const resetDraft = () => {
		setCurrentPassword("");
		setNewPassword("");
		setConfirmPassword("");
		setShowCurrent(false);
		setShowNew(false);
		setError(null);
	};

	const handleSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		setError(null);

		if (!currentPassword || !newPassword || !confirmPassword) {
			setError(t("auth.mustChangeErrEmpty"));
			return;
		}
		if (newPassword.length < 8) {
			setError(t("auth.toastPasswordMin8"));
			return;
		}
		if (newPassword !== confirmPassword) {
			setError(t("auth.mustChangeErrMismatch"));
			return;
		}
		if (newPassword === currentPassword) {
			setError(t("auth.mustChangeErrSame"));
			return;
		}

		setSubmitting(true);
		try {
			await updateMyPasswordApi({
				oldPassword: currentPassword,
				newPassword,
			});
			resetDraft();
			showToast(t("auth.mustChangeToastSaved"), "success");
			onCompleted();
		} catch (err: unknown) {
			clientLogger.warn("[MustChangePasswordModal] Password change failed", err);
			if (err instanceof HttpResponseError && err.message.trim()) {
				setError(err.message);
			} else {
				setError(t("auth.mustChangeErrNetwork"));
			}
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={() => {}}
			closeOnBackdrop={false}
			title={t("auth.mustChangeTitle")}
			size="sm"
			testId="must-change-password-modal"
			disablePortal={typeof document === "undefined"}
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton
						type="submit"
						form="must-change-password-form"
						variant="primary"
						loading={submitting}
						clinicalAutonomy={true}
						className="max-md:min-h-[44px] max-md:h-11"
						data-testid="must-change-password-submit"
					>
						{t("auth.mustChangeSaveBtn")}
					</DenteButton>
				</div>
			}
		>
			<form
				id="must-change-password-form"
				onSubmit={(e) => void handleSubmit(e)}
				className="space-y-4"
			>
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[var(--ink-muted)] leading-relaxed">
					<ShieldCheck
						className="w-4 h-4 shrink-0 text-[var(--primary-text)] mt-0.5"
						aria-hidden="true"
					/>
					<p className="m-0">
						{userFullName
							? t("auth.mustChangeIntroNamed", { name: userFullName })
							: t("auth.mustChangeIntroGeneric")}{" "}
						{t("auth.mustChangeIntroTail")}
					</p>
				</div>

				{error ? (
					<div
						role="alert"
						className="rounded-lg border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3 py-2 flex items-start gap-2 text-xs text-[var(--bad-fg)]"
						data-testid="must-change-password-error"
					>
						<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
						<span className="break-words">{error}</span>
					</div>
				) : null}

				<DenteInput
					label={t("auth.mustChangeCurrentLabel")}
					type={showCurrent ? "text" : "password"}
					dir="ltr"
					autoComplete="current-password"
					value={currentPassword}
					onChange={(e) => setCurrentPassword(e.target.value)}
					placeholder={t("auth.mustChangeCurrentPlaceholder")}
					disabled={submitting}
					data-testid="must-change-password-current"
					rightSlot={
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowCurrent((v) => !v)}
							aria-label={showCurrent ? t("common.hidePassword") : t("common.showPassword")}
							className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
						>
							{showCurrent ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
						</DenteButton>
					}
				/>

				<DenteInput
					label={t("auth.mustChangeNewLabel")}
					type={showNew ? "text" : "password"}
					dir="ltr"
					autoComplete="new-password"
					value={newPassword}
					onChange={(e) => setNewPassword(e.target.value)}
					placeholder={t("auth.passwordMinHint")}
					disabled={submitting}
					data-testid="must-change-password-new"
					rightSlot={
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowNew((v) => !v)}
							aria-label={showNew ? t("common.hidePassword") : t("common.showPassword")}
							className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
						>
							{showNew ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
						</DenteButton>
					}
				/>

				<DenteInput
					label={t("auth.mustChangeConfirmLabel")}
					type={showNew ? "text" : "password"}
					dir="ltr"
					autoComplete="new-password"
					value={confirmPassword}
					onChange={(e) => setConfirmPassword(e.target.value)}
					placeholder={t("auth.mustChangeConfirmPlaceholder")}
					disabled={submitting}
					data-testid="must-change-password-confirm"
				/>
			</form>
		</ResponsiveModalSurface>
	);
};
