import { KeyRound, Phone, QrCode, RefreshCw, ShieldCheck, Unplug, UserCheck } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSegmented,
	DenteStatusBanner,
} from "../../../../components/ui";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	confirmTelegramAccountQrApi,
	disconnectTelegramAccountApi,
	fetchTelegramAccountStatusApi,
	requestTelegramAccountCodeApi,
	requestTelegramAccountQrApi,
	verifyTelegramAccount2faApi,
	verifyTelegramAccountCodeApi,
} from "../../../../services/telegramApi";

type LoginMethod = "qr" | "phone";

interface AccountStatusSummary {
	readonly connected: boolean;
	readonly phone: string | null;
	readonly username: string | null;
	readonly statusLabel: string;
}

function parseAccountStatus(raw: Record<string, unknown>): AccountStatusSummary {
	const connected = Boolean(raw.connected ?? raw.isConnected ?? raw.authorized);
	const phone =
		typeof raw.phone === "string" && raw.phone.trim()
			? raw.phone.trim()
			: typeof raw.formattedPhone === "string" && raw.formattedPhone.trim()
				? raw.formattedPhone.trim()
				: null;
	const username =
		typeof raw.username === "string" && raw.username.trim()
			? raw.username.trim()
			: null;
	const statusLabel = connected
		? phone
			? `Подключён (${phone})`
			: username
				? `Подключён (@${username})`
				: "Подключён"
		: "Не подключён";
	return { connected, phone, username, statusLabel };
}

export const TelegramPersonalAccountCard: React.FC = () => {
	const [isOpen, setIsOpen] = useState(false);
	const [method, setMethod] = useState<LoginMethod>("qr");
	const [status, setStatus] = useState<AccountStatusSummary>({
		connected: false,
		phone: null,
		username: null,
		statusLabel: "Не подключён",
	});
	const [loadingStatus, setLoadingStatus] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);

	// QR login state
	const [qrToken, setQrToken] = useState("");
	const [qrSvg, setQrSvg] = useState<string | null>(null);
	const [qrPayloadText, setQrPayloadText] = useState<string | null>(null);
	const [qrLoading, setQrLoading] = useState(false);
	const [qrConfirming, setQrConfirming] = useState(false);

	// Phone + code + cloud password state
	const [phoneDraft, setPhoneDraft] = useState("");
	const [phoneCodeHash, setPhoneCodeHash] = useState("");
	const [codeDraft, setCodeDraft] = useState("");
	const [requiresCloudPassword, setRequiresCloudPassword] = useState(false);
	const [cloudPasswordDraft, setCloudPasswordDraft] = useState("");
	const [submittingPhone, setSubmittingPhone] = useState(false);
	const [disconnecting, setDisconnecting] = useState(false);

	const loadStatus = useCallback(async (signal?: AbortSignal) => {
		setLoadingStatus(true);
		setErrorText(null);
		try {
			const res = await fetchTelegramAccountStatusApi(
				undefined,
				signal ? { signal } : undefined,
			);
			if (signal?.aborted) return;
			setStatus(parseAccountStatus(res));
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[TelegramPersonalAccountCard] Failed to fetch account status", err);
			setErrorText(
				err instanceof Error
					? err.message
					: "Не удалось проверить состояние личного аккаунта Telegram. Попробуйте ещё раз.",
			);
		} finally {
			if (!signal?.aborted) setLoadingStatus(false);
		}
	}, []);

	useEffect(() => {
		if (!isOpen) return;
		const controller = new AbortController();
		void loadStatus(controller.signal);
		return () => controller.abort();
	}, [isOpen, loadStatus]);

	const handleRequestQr = async () => {
		setQrLoading(true);
		setErrorText(null);
		try {
			const res = await requestTelegramAccountQrApi({});
			const nextToken = typeof res.token === "string" ? res.token : "";
			const nextSvg = typeof res.qrSvg === "string" ? res.qrSvg : null;
			const nextPayload = typeof res.qrPayload === "string" ? res.qrPayload : null;
			setQrToken(nextToken);
			setQrSvg(nextSvg);
			setQrPayloadText(nextPayload);
			showToast("QR-код сформирован. Отсканируйте его в приложении Telegram.", "info");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramPersonalAccountCard] Request QR failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось запросить QR-код входа. Проверьте настройки сервера и повторите.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setQrLoading(false);
		}
	};

	const handleConfirmQr = async () => {
		const token = qrToken.trim();
		if (!token) {
			showToast("Сначала запросите QR-код для входа", "warning");
			return;
		}
		setQrConfirming(true);
		setErrorText(null);
		try {
			await confirmTelegramAccountQrApi({
				token,
				...(phoneDraft.trim() ? { phone: phoneDraft.trim() } : {}),
			});
			setQrToken("");
			setQrSvg(null);
			setQrPayloadText(null);
			showToast("Личный аккаунт Telegram подключён по QR-коду", "success");
			await loadStatus();
		} catch (err: unknown) {
			clientLogger.warn("[TelegramPersonalAccountCard] Confirm QR failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось подтвердить вход по QR-коду. Повторите попытку.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setQrConfirming(false);
		}
	};

	const handleRequestCode = async () => {
		const trimmedPhone = phoneDraft.trim();
		if (!trimmedPhone) {
			showToast("Укажите номер телефона, привязанный к Telegram", "warning");
			return;
		}
		setSubmittingPhone(true);
		setErrorText(null);
		try {
			const res = await requestTelegramAccountCodeApi(trimmedPhone);
			const hash = typeof res.phoneCodeHash === "string" ? res.phoneCodeHash : "";
			setPhoneCodeHash(hash);
			setRequiresCloudPassword(false);
			showToast("Код подтверждения отправлен в Telegram", "info");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramPersonalAccountCard] Request code failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить код подтверждения. Проверьте номер телефона и повторите.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setSubmittingPhone(false);
		}
	};

	const handleVerifyCode = async () => {
		const trimmedPhone = phoneDraft.trim();
		const trimmedCode = codeDraft.trim();
		const trimmedHash = phoneCodeHash.trim();
		if (!trimmedPhone || !trimmedCode || !trimmedHash) {
			showToast("Сначала запросите код и введите цифры из сообщения Telegram", "warning");
			return;
		}
		setSubmittingPhone(true);
		setErrorText(null);
		try {
			const res = await verifyTelegramAccountCodeApi({
				phone: trimmedPhone,
				phoneCodeHash: trimmedHash,
				code: trimmedCode,
			});
			if (res.requires2fa === true) {
				setRequiresCloudPassword(true);
				showToast("Введите облачный пароль Telegram для завершения входа", "info");
				return;
			}
			setCodeDraft("");
			setPhoneCodeHash("");
			setRequiresCloudPassword(false);
			showToast("Личный аккаунт Telegram подключён", "success");
			await loadStatus();
		} catch (err: unknown) {
			clientLogger.warn("[TelegramPersonalAccountCard] Verify code failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Код не подошёл или истёк. Запросите новый код и повторите.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setSubmittingPhone(false);
		}
	};

	const handleVerifyCloudPassword = async () => {
		const trimmedPhone = phoneDraft.trim();
		const password = cloudPasswordDraft.trim();
		if (!trimmedPhone || !password) {
			showToast("Введите номер телефона и облачный пароль Telegram", "warning");
			return;
		}
		setSubmittingPhone(true);
		setErrorText(null);
		try {
			await verifyTelegramAccount2faApi({
				phone: trimmedPhone,
				password,
			});
			setCloudPasswordDraft("");
			setCodeDraft("");
			setPhoneCodeHash("");
			setRequiresCloudPassword(false);
			showToast("Облачный пароль принят, аккаунт Telegram подключён", "success");
			await loadStatus();
		} catch (err: unknown) {
			clientLogger.warn("[TelegramPersonalAccountCard] Verify cloud password failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Облачный пароль не подошёл. Проверьте раскладку и повторите.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setSubmittingPhone(false);
		}
	};

	const handleDisconnect = async () => {
		setDisconnecting(true);
		setErrorText(null);
		try {
			await disconnectTelegramAccountApi(
				status.phone ? { phone: status.phone } : {},
			);
			setStatus({
				connected: false,
				phone: null,
				username: null,
				statusLabel: "Не подключён",
			});
			setQrToken("");
			setQrSvg(null);
			setQrPayloadText(null);
			setPhoneCodeHash("");
			setCodeDraft("");
			setRequiresCloudPassword(false);
			showToast("Личный аккаунт Telegram отключён", "info");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramPersonalAccountCard] Disconnect account failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отключить личный аккаунт Telegram. Повторите попытку.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setDisconnecting(false);
		}
	};

	return (
		<DenteCard padding="md">
			<details
				open={isOpen}
				onToggle={(e) => setIsOpen(e.currentTarget.open)}
				data-testid="telegram-personal-account-section"
			>
				<summary className="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
					<span className="inline-flex items-center gap-2">
						<UserCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Личный аккаунт Telegram для переписки с пациентами</span>
					</span>
					<DenteBadge tone={status.connected ? "success" : "neutral"}>
						{status.statusLabel}
					</DenteBadge>
				</summary>

				<div className="mt-3 space-y-3">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Подключите рабочий номер администратора или куратора, чтобы писать пациентам первыми в личные сообщения.
						</p>
						<div className="flex flex-wrap items-center gap-2 shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={loadingStatus}
								onClick={() => void loadStatus()}
								data-testid="telegram-account-refresh-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Проверить статус</span>
							</DenteButton>
							{status.connected ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									loading={disconnecting}
									onClick={() => void handleDisconnect()}
									data-testid="telegram-account-disconnect-btn"
									className="max-sm:min-h-[44px]"
									leftIcon={<Unplug className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Отключить аккаунт</span>
								</DenteButton>
							) : null}
						</div>
					</div>

					{errorText ? (
						<DenteStatusBanner
							tone="warning"
							message="Не удалось выполнить операцию с аккаунтом Telegram"
							detail={errorText}
							actionLabel="Повторить"
							onAction={() => void loadStatus()}
						/>
					) : null}

					<div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3">
						<DenteSegmented
							ariaLabel="Способ входа в личный аккаунт Telegram"
							value={method}
							onChange={(val) => {
								if (val === "qr" || val === "phone") setMethod(val);
							}}
							options={[
								{ value: "qr", label: "По QR-коду" },
								{ value: "phone", label: "По номеру телефона" },
							]}
						/>

						{method === "qr" ? (
							<div className="space-y-3" data-testid="telegram-account-qr-flow">
								<div className="flex flex-wrap items-center gap-2">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={qrLoading}
										onClick={() => void handleRequestQr()}
										data-testid="telegram-account-request-qr-btn"
										className="max-sm:min-h-[44px]"
										leftIcon={<QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />}
									>
										<span>Показать QR-код</span>
									</DenteButton>
									{qrToken ? (
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={qrConfirming}
											onClick={() => void handleConfirmQr()}
											data-testid="telegram-account-confirm-qr-btn"
											className="max-sm:min-h-[44px]"
											leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
										>
											<span>Подтвердить вход</span>
										</DenteButton>
									) : null}
								</div>

								{qrSvg ? (
									<div className="flex justify-center p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
										<img
											src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
											alt="QR-код входа в личный аккаунт Telegram"
											className="w-40 h-40 object-contain"
										/>
									</div>
								) : qrPayloadText ? (
									<p className="text-xs text-[var(--ink-muted)] m-0 break-all">
										Ссылка входа сформирована. Откройте Telegram на телефоне и нажмите «Подтвердить вход».
									</p>
								) : null}
							</div>
						) : (
							<div className="space-y-3" data-testid="telegram-account-phone-flow">
								<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
									<div className="flex-1 min-w-0">
										<DenteInput
											label="Номер телефона"
											placeholder="+7 999 123-45-67"
											value={phoneDraft}
											onChange={(e) => setPhoneDraft(e.target.value)}
											data-testid="telegram-account-phone-input"
											className="max-sm:min-h-[44px]"
										/>
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={submittingPhone}
										onClick={() => void handleRequestCode()}
										data-testid="telegram-account-request-code-btn"
										className="max-sm:min-h-[44px]"
										leftIcon={<Phone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
									>
										<span>Отправить код</span>
									</DenteButton>
								</div>

								{phoneCodeHash ? (
									<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
										<div className="flex-1 min-w-0">
											<DenteInput
												label="Код из сообщения Telegram"
												placeholder="12345"
												value={codeDraft}
												onChange={(e) => setCodeDraft(e.target.value)}
												data-testid="telegram-account-code-input"
												className="max-sm:min-h-[44px]"
											/>
										</div>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={submittingPhone}
											onClick={() => void handleVerifyCode()}
											data-testid="telegram-account-verify-code-btn"
											className="max-sm:min-h-[44px]"
										>
											<span>Подтвердить код</span>
										</DenteButton>
									</div>
								) : null}

								{requiresCloudPassword ? (
									<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
										<div className="flex-1 min-w-0">
											<DenteInput
												type="password"
												label="Облачный пароль Telegram"
												placeholder="Введите пароль защиты аккаунта"
												value={cloudPasswordDraft}
												onChange={(e) => setCloudPasswordDraft(e.target.value)}
												autoComplete="off"
												data-testid="telegram-account-2fa-input"
												className="max-sm:min-h-[44px]"
											/>
										</div>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={submittingPhone}
											onClick={() => void handleVerifyCloudPassword()}
											data-testid="telegram-account-verify-2fa-btn"
											className="max-sm:min-h-[44px]"
											leftIcon={<KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										>
											<span>Подтвердить пароль</span>
										</DenteButton>
									</div>
								) : null}
							</div>
						)}
					</div>
				</div>
			</details>
		</DenteCard>
	);
};
