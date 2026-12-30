import { staffRoleSchema, type StaffRole } from "@dental/shared";
import { AlertCircle, Eye, EyeOff, KeyRound, Lock, ShieldCheck } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	registerReauthOverlayHandler,
	setCachedAuthTokens,
	type ReauthOverlayResult,
} from "../../lib/apiAuthFetch";
import { switchChairsideOperator } from "../../lib/chairsideSessionBarrier";
import { onClinicEvent } from "../../lib/clinicEventBus";
import { cacheActiveStaffUser } from "../../services/offline/offlineStorage";
import {
	staffLoginApi,
	unlockStaffByPinApi,
} from "../../services/authApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { useTranslation } from "../../i18n";
import { useOfflineStore } from "../../store/offlineStore";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteInput, DenteSegmented, ResponsiveModalSurface } from "../ui";
import type { StaffUser } from "./staffPinPad/staffPinPadTypes";

export type ReauthMethod = "pin" | "password";

export interface ReauthOverlayDialogProps {
	readonly isOpen: boolean;
	readonly activeUser: StaffUser | null;
	readonly method: ReauthMethod;
	readonly onMethodChange: (method: ReauthMethod) => void;
	readonly pinCode: string;
	readonly onPinCodeChange: (next: string) => void;
	readonly email: string;
	readonly onEmailChange: (next: string) => void;
	readonly password: string;
	readonly onPasswordChange: (next: string) => void;
	readonly showPassword: boolean;
	readonly onToggleShowPassword: () => void;
	readonly loading: boolean;
	readonly error: string | null;
	readonly onSubmit: (e: React.FormEvent) => void;
	readonly onCancel: () => void;
}

function resolveUserId(raw: Record<string, unknown> | null | undefined): string | null {
	if (!raw) return null;
	const candidate = raw.id;
	return typeof candidate === "string" && candidate.trim().length > 0
		? candidate.trim()
		: null;
}

function toStaffUserRecord(
	raw: Record<string, unknown>,
	fallbackId: string,
): StaffUser {
	return {
		...raw,
		id: fallbackId,
		...(typeof raw.fullName === "string" ? { fullName: raw.fullName } : {}),
		...(typeof raw.role === "string" ? { role: raw.role } : {}),
		...(typeof raw.organizationId === "string"
			? { organizationId: raw.organizationId }
			: {}),
		...(typeof raw.email === "string" ? { email: raw.email } : {}),
		...(typeof raw.phone === "string" ? { phone: raw.phone } : {}),
		...(raw.mustChangePassword === true ? { mustChangePassword: true } : {}),
	};
}

/**
 * Презентационный компонент бесшовной модалки повторного входа (Depth = 1, z-[150]).
 * Экспортируется отдельно для 6Г SSR-проверки.
 */
export const ReauthOverlayDialog: React.FC<ReauthOverlayDialogProps> = ({
	isOpen,
	activeUser,
	method,
	onMethodChange,
	pinCode,
	onPinCodeChange,
	email,
	onEmailChange,
	password,
	onPasswordChange,
	showPassword,
	onToggleShowPassword,
	loading,
	error,
	onSubmit,
	onCancel,
}) => {
	const { t } = useTranslation("auth");
	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onCancel}
			title={t("auth.reauthTitle")}
			size="sm"
			testId="reauth-overlay-dialog"
			disablePortal={typeof document === "undefined"}
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onCancel}
						disabled={loading}
						className="max-md:min-h-[44px] max-md:h-11"
						data-testid="reauth-overlay-cancel-btn"
					>
						{t("common.cancel")}
					</DenteButton>
					<DenteButton
						type="submit"
						form="reauth-overlay-form"
						variant="primary"
						loading={loading}
						clinicalAutonomy={true}
						className="max-md:min-h-[44px] max-md:h-11"
						data-testid="reauth-overlay-submit-btn"
					>
						{t("auth.reauthContinueBtn")}
					</DenteButton>
				</div>
			}
		>
			<form
				id="reauth-overlay-form"
				onSubmit={onSubmit}
				className="space-y-4"
			>
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[var(--ink-muted)] leading-relaxed">
					<ShieldCheck
						className="w-4 h-4 shrink-0 text-[var(--primary-text)] mt-0.5"
						aria-hidden="true"
					/>
					<div className="min-w-0">
						<p className="m-0 text-[var(--ink)] font-medium">
							{t("auth.reauthDraftSavedTitle")}
						</p>
						<p className="m-0 mt-0.5">
							{activeUser?.fullName
								? t("auth.reauthConfirmForUser", { name: activeUser.fullName })
								: t("auth.reauthConfirmGeneric")}
						</p>
					</div>
				</div>

				<DenteSegmented
					ariaLabel={t("auth.reauthMethodAria")}
					fullWidth
					size="md"
					value={method}
					onChange={(val) => onMethodChange(val)}
					options={[
						{ value: "pin", label: t("auth.reauthMethodPin"), icon: <KeyRound className="w-4 h-4 shrink-0" aria-hidden="true" /> },
						{ value: "password", label: t("auth.reauthMethodPassword"), icon: <Lock className="w-4 h-4 shrink-0" aria-hidden="true" /> },
					]}
				/>

				{error ? (
					<div
						role="alert"
						className="rounded-lg border border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] px-3 py-2 flex items-start gap-2 text-xs text-[var(--bad-fg)]"
						data-testid="reauth-overlay-error"
					>
						<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
						<span className="break-words">{error}</span>
					</div>
				) : null}

				{method === "pin" ? (
					<div className="space-y-1.5">
						<DenteInput
							label={t("auth.reauthPinLabel")}
							type="password"
							dir="ltr"
							inputMode="numeric"
							autoComplete="one-time-code"
							maxLength={12}
							placeholder={t("auth.reauthPinPlaceholder")}
							value={pinCode}
							onChange={(e) =>
								onPinCodeChange(e.target.value.replace(/\D/g, "").slice(0, 12))
							}
							disabled={loading}
							autoFocus
							data-testid="reauth-overlay-pin-input"
						/>
					</div>
				) : (
					<div className="space-y-3">
						<DenteInput
							label={t("auth.reauthLoginLabel")}
							type="text"
							dir="ltr"
							autoComplete="username"
							placeholder={t("auth.reauthLoginPlaceholder")}
							value={email}
							onChange={(e) => onEmailChange(e.target.value)}
							disabled={loading}
							data-testid="reauth-overlay-email-input"
						/>
						<DenteInput
							label={t("auth.passwordLabel")}
							type={showPassword ? "text" : "password"}
							dir="ltr"
							autoComplete="current-password"
							placeholder={t("auth.passwordMinHint")}
							value={password}
							onChange={(e) => onPasswordChange(e.target.value)}
							disabled={loading}
							data-testid="reauth-overlay-password-input"
							rightSlot={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={onToggleShowPassword}
									aria-label={showPassword ? t("common.hidePassword") : t("common.showPassword")}
									className="!h-7 !min-h-0 max-md:!h-11 max-md:!min-h-[44px] max-md:!min-w-[44px] !px-1.5"
								>
									{showPassword ? <EyeOff className="w-4 h-4 shrink-0" /> : <Eye className="w-4 h-4 shrink-0" />}
								</DenteButton>
							}
						/>
					</div>
				)}
			</form>
		</ResponsiveModalSurface>
	);
};

export interface ReauthOverlayProps {
	readonly activeUser: StaffUser | null;
	readonly onSameUserReauthed?: ((user: StaffUser | null, staffToken: string) => void) | undefined;
	readonly onUserSwitched?: ((nextUser: StaffUser) => void) | undefined;
	readonly onCancelled?: (() => void) | undefined;
}

/**
 * Корневой перехватчик 401 SessionExpired (08W-B):
 * - Не сбрасывает экран и несохранённый ввод.
 * - При повторном входе того же сотрудника — повторяет отложенный запрос и запускает синхронизацию очереди outbox.
 * - При входе другого сотрудника на общем планшете — изолирует черновик/кэш через `switchChairsideOperator`.
 */
export const ReauthOverlay: React.FC<ReauthOverlayProps> = ({
	activeUser,
	onSameUserReauthed,
	onUserSwitched,
	onCancelled,
}) => {
	const { t } = useTranslation("auth");
	const [isOpen, setIsOpen] = useState(false);
	const [method, setMethod] = useState<ReauthMethod>(() =>
		activeUser?.id ? "pin" : "password",
	);
	const [pinCode, setPinCode] = useState("");
	const [email, setEmail] = useState(() => activeUser?.email ?? "");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const resolverRef = useRef<((result: ReauthOverlayResult) => void) | null>(null);
	const activeUserRef = useRef<StaffUser | null>(activeUser);
	activeUserRef.current = activeUser;

	const resetDraft = useCallback(() => {
		setPinCode("");
		setPassword("");
		setShowPassword(false);
		setError(null);
		setLoading(false);
	}, []);

	const closeWithResult = useCallback(
		(result: ReauthOverlayResult) => {
			setIsOpen(false);
			resetDraft();
			const resolve = resolverRef.current;
			resolverRef.current = null;
			if (resolve) {
				resolve(result);
			}
		},
		[resetDraft],
	);

	useEffect(() => {
		const openOverlayPrompt = () => {
			const currentUser = activeUserRef.current;
			setMethod(currentUser?.id ? "pin" : "password");
			setEmail(currentUser?.email ?? "");
			resetDraft();
			setIsOpen(true);
		};

		const unregister = registerReauthOverlayHandler(async () => {
			openOverlayPrompt();
			return new Promise<ReauthOverlayResult>((resolve) => {
				resolverRef.current = resolve;
			});
		});

		const unsubSessionExpired = onClinicEvent("auth:session-expired", () => {
			// Сохраняем текущий экран и несохранённый черновик врача — просто поднимаем ReauthOverlay.
			openOverlayPrompt();
		});

		return () => {
			unregister();
			unsubSessionExpired();
			const pending = resolverRef.current;
			resolverRef.current = null;
			if (pending) {
				pending({ outcome: "cancelled" });
			}
		};
	}, [resetDraft]);

	const handleCancel = useCallback(() => {
		closeWithResult({ outcome: "cancelled" });
		onCancelled?.();
	}, [closeWithResult, onCancelled]);

	useEffect(() => {
		if (!isOpen) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				handleCancel();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isOpen, handleCancel]);

	const handleReauthSuccess = async (
		staffToken: string,
		rawUser: Record<string, unknown> | null,
		clinicToken?: string,
	) => {
		const prevUser = activeUserRef.current;
		const nextUserId = resolveUserId(rawUser) ?? prevUser?.id ?? null;
		const nextUser =
			rawUser && nextUserId ? toStaffUserRecord(rawUser, nextUserId) : prevUser;

		const isSameUser = Boolean(
			prevUser?.id && nextUserId && prevUser.id === nextUserId,
		);

		if (isSameUser) {
			setCachedAuthTokens({
				staffToken,
				...(clinicToken ? { clinicToken } : {}),
			});
			if (nextUser) {
				cacheActiveStaffUser(nextUser);
			}
			onSameUserReauthed?.(nextUser, staffToken);
			closeWithResult({ outcome: "reauthed_same_user", staffToken });
			showToast(t("auth.reauthToastRestored"), "success");
			void useOfflineStore
				.getState()
				.syncOutbox()
				.catch((syncErr: unknown) => {
					clientLogger.warn("[ReauthOverlay] Outbox sync after reauth failed", syncErr);
				});
			return;
		}

		// Другой сотрудник вошёл на общем устройстве: изолируем черновики и кэш предыдущего врача
		const parsedNextRole = staffRoleSchema.safeParse(nextUser?.role ?? "");
		const safeRole: StaffRole = parsedNextRole.success ? parsedNextRole.data : "doctor";
		if (clinicToken) {
			setCachedAuthTokens({ clinicToken });
		}
		if (nextUser && nextUserId) {
			const parsedPrevRole = staffRoleSchema.safeParse(prevUser?.role ?? "");
			await switchChairsideOperator({
				nextStaffToken: staffToken,
				nextUser: {
					id: nextUserId,
					fullName: nextUser.fullName ?? t("common.staffFallback"),
					role: safeRole,
					...(nextUser.email ? { email: nextUser.email } : {}),
					...(nextUser.phone ? { phone: nextUser.phone } : {}),
				},
				...(prevUser?.id
					? {
							prevUser: {
								id: prevUser.id,
								...(parsedPrevRole.success ? { role: parsedPrevRole.data } : {}),
							},
						}
					: {}),
			});
			onUserSwitched?.(nextUser);
			closeWithResult({ outcome: "switched_user" });
			showToast(
				t("auth.reauthToastSwitched", {
					name: nextUser.fullName ?? t("common.staffFallback"),
				}),
				"info",
			);
			return;
		}

		setCachedAuthTokens({ staffToken });
		closeWithResult({ outcome: "reauthed_same_user", staffToken });
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);

		if (method === "pin") {
			if (pinCode.length < 4) {
				setError(t("auth.reauthPinMinError"));
				return;
			}
			setLoading(true);
			try {
				const res = await unlockStaffByPinApi({
					userId: activeUserRef.current?.id,
					pinCode,
				});
				if (!res.ok || !res.staffToken) {
					setError(res.message || t("auth.reauthWrongPin"));
					return;
				}
				await handleReauthSuccess(res.staffToken, res.user);
			} catch (err: unknown) {
				clientLogger.warn("[ReauthOverlay] PIN reauth failed", err);
				setError(t("auth.reauthPinNetworkError"));
			} finally {
				setLoading(false);
			}
			return;
		}

		const trimmedEmail = email.trim();
		if (!trimmedEmail || !password) {
			setError(t("auth.reauthEnterLoginPassword"));
			return;
		}
		setLoading(true);
		try {
			const res = await staffLoginApi(trimmedEmail, password);
			if (!res.ok) {
				setError(res.message || t("auth.toastInvalidCredentials"));
				return;
			}
			await handleReauthSuccess(
				res.data.staffToken,
				res.data.user,
				res.data.clinicToken || undefined,
			);
		} catch (err: unknown) {
			clientLogger.warn("[ReauthOverlay] Password reauth failed", err);
			setError(t("auth.reauthLoginNetworkError"));
		} finally {
			setLoading(false);
		}
	};

	return (
		<ReauthOverlayDialog
			isOpen={isOpen}
			activeUser={activeUser}
			method={method}
			onMethodChange={(next) => {
				setMethod(next);
				setError(null);
			}}
			pinCode={pinCode}
			onPinCodeChange={setPinCode}
			email={email}
			onEmailChange={setEmail}
			password={password}
			onPasswordChange={setPassword}
			showPassword={showPassword}
			onToggleShowPassword={() => setShowPassword((prev) => !prev)}
			loading={loading}
			error={error}
			onSubmit={(e) => void handleSubmit(e)}
			onCancel={handleCancel}
		/>
	);
};
