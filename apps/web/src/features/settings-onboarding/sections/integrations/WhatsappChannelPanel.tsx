import { CheckCircle2, Copy, MessageCircle, QrCode, RefreshCw, Send, Unplug } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteStatusBanner,
} from "../../../../components/ui";
import {
	buildWhatsappWebhookUrl,
	connectWhatsappWabaApi,
	fetchWhatsappWabaStatusApi,
	sendWhatsappTestMessageApi,
	syncWhatsappTemplatesApi,
	testWhatsappWabaConnectionApi,
} from "../../../../services/communicationsApi";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
import { MessengerBridgesSettingsCard } from "./MessengerBridgesSettingsCard";
import {
	disconnectWhatsappQrSession,
	fetchWhatsappQrStatus,
	startWhatsappQrSession,
	type WhatsappGatewayStatusDto,
} from "./integrationsApi";

export interface WhatsappChannelPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
}

export const WhatsappChannelPanel: React.FC<WhatsappChannelPanelProps> = ({
	publicWebhookBaseUrl = "",
}) => {
	const [gateway, setGateway] = useState<WhatsappGatewayStatusDto>({
		qrConnected: false,
		wabaConnected: false,
	});
	const [loading, setLoading] = useState(false);
	const [startingQr, setStartingQr] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [qrNotice, setQrNotice] = useState<string | null>(null);
	const [phoneNumberId, setPhoneNumberId] = useState("");
	const [wabaAccountId, setWabaAccountId] = useState("");
	const [wabaAccessToken, setWabaAccessToken] = useState("");
	const [connectingWaba, setConnectingWaba] = useState(false);
	const [testingWaba, setTestingWaba] = useState(false);
	const [wabaTestResult, setWabaTestResult] = useState<{
		tone: "success" | "danger";
		message: string;
		detail?: string | undefined;
	} | null>(null);
	const [syncingTemplates, setSyncingTemplates] = useState(false);
	const [syncedTemplateNames, setSyncedTemplateNames] = useState<readonly string[]>([]);
	const [wabaStatusDetail, setWabaStatusDetail] = useState<string | null>(null);
	const [testPhone, setTestPhone] = useState("");
	const [testMessage, setTestMessage] = useState("Проверка связи");
	const [sendingTestMessage, setSendingTestMessage] = useState(false);
	const [testSendResult, setTestSendResult] = useState<{
		tone: "success" | "danger";
		message: string;
		detail?: string | undefined;
	} | null>(null);

	const loadStatus = useCallback(async () => {
		setLoading(true);
		setErrorText(null);
		try {
			const [qrResult, wabaResult] = await Promise.allSettled([
				fetchWhatsappQrStatus(),
				fetchWhatsappWabaStatusApi(),
			]);

			const nextGateway: WhatsappGatewayStatusDto =
				qrResult.status === "fulfilled"
					? qrResult.value
					: { qrConnected: false, wabaConnected: false };

			let wabaConnected = nextGateway.wabaConnected;
			if (wabaResult.status === "fulfilled") {
				const w = wabaResult.value;
				if (typeof w.connected === "boolean") {
					wabaConnected = w.connected;
				} else if (typeof w.isActive === "boolean") {
					wabaConnected = w.isActive;
				}
				if (typeof w.phoneNumberId === "string" && w.phoneNumberId.trim()) {
					setPhoneNumberId((prev) => prev || String(w.phoneNumberId));
				}
				if (typeof w.wabaAccountId === "string" && w.wabaAccountId.trim()) {
					setWabaAccountId((prev) => prev || String(w.wabaAccountId));
				}
				const displayPhone =
					typeof w.displayPhoneNumber === "string" && w.displayPhoneNumber.trim()
						? w.displayPhoneNumber.trim()
						: null;
				setWabaStatusDetail(
					wabaConnected
						? displayPhone
							? `Подключён номер ${displayPhone}`
							: "Официальный канал WhatsApp Business активен"
						: null,
				);
			} else {
				clientLogger.warn("[WhatsappChannelPanel] Failed to fetch WABA status", wabaResult.reason);
			}

			setGateway({ ...nextGateway, wabaConnected });
			if (nextGateway.qrState === "not_configured") {
				setQrNotice(
					nextGateway.detail?.trim() ||
						"Подключение по QR не настроено — используйте внешний шлюз или официальный канал WhatsApp Business.",
				);
			} else {
				setQrNotice(null);
			}

			if (qrResult.status === "rejected" && wabaResult.status === "rejected") {
				const err = qrResult.reason;
				setErrorText(
					err instanceof Error
						? err.message
						: "Не удалось проверить состояние WhatsApp-шлюза",
				);
			}
		} finally {
			setLoading(false);
		}
	}, []);

	const handleConnectWaba = async () => {
		const trimmedPhoneId = phoneNumberId.trim();
		const trimmedToken = wabaAccessToken.trim();
		if (!trimmedPhoneId || !trimmedToken) {
			showToast("Укажите идентификатор номера и ключ доступа официального канала WhatsApp", "warning");
			return;
		}
		setConnectingWaba(true);
		setErrorText(null);
		try {
			const res = await connectWhatsappWabaApi({
				phoneNumberId: trimmedPhoneId,
				accessToken: trimmedToken,
				...(wabaAccountId.trim() ? { wabaAccountId: wabaAccountId.trim() } : {}),
			});
			setWabaAccessToken("");
			showToast(res.message || "Официальный канал WhatsApp Business подключён", "success");
			await loadStatus();
		} catch (err: unknown) {
			clientLogger.warn("[WhatsappChannelPanel] Connect WABA failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить параметры официального канала WhatsApp.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setConnectingWaba(false);
		}
	};

	const handleTestWabaConnection = async () => {
		setTestingWaba(true);
		setWabaTestResult(null);
		try {
			const trimmedPhoneId = phoneNumberId.trim();
			const trimmedToken = wabaAccessToken.trim();
			const res = await testWhatsappWabaConnectionApi({
				...(trimmedPhoneId ? { phoneNumberId: trimmedPhoneId } : {}),
				...(trimmedToken ? { accessToken: trimmedToken } : {}),
			});
			const details = [
				res.verifiedName?.trim() || "",
				res.displayPhoneNumber?.trim() || "",
				res.qualityRating?.trim() ? `качество: ${res.qualityRating.trim()}` : "",
			].filter((item) => item.length > 0);
			setWabaTestResult({
				tone: "success",
				message: res.message?.trim() || "Подключение к WhatsApp подтверждено",
				...(details.length > 0 ? { detail: details.join(" · ") } : {}),
			});
			showToast("Подключение WhatsApp подтверждено", "success");
		} catch (err: unknown) {
			clientLogger.warn("[WhatsappChannelPanel] WABA connection test failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить подключение WhatsApp. Повторите попытку.";
			setWabaTestResult({
				tone: "danger",
				message: "Проверка подключения не прошла",
				detail: msg,
			});
		} finally {
			setTestingWaba(false);
		}
	};

	const handleSendTestMessage = async (e?: React.FormEvent) => {
		e?.preventDefault();
		const trimmedPhone = testPhone.trim();
		const trimmedText = testMessage.trim();
		if (trimmedPhone.length < 5 || !trimmedText) {
			setTestSendResult({
				tone: "danger",
				message: "Не заполнены поля тестовой отправки",
				detail: "Укажите номер телефона получателя и текст сообщения.",
			});
			return;
		}
		setSendingTestMessage(true);
		setTestSendResult(null);
		try {
			const res = await sendWhatsappTestMessageApi({
				phone: trimmedPhone,
				message: trimmedText,
			});
			setTestSendResult({
				tone: "success",
				message: res.message?.trim() || "Тестовое сообщение отправлено",
			});
			showToast("Тестовое сообщение WhatsApp отправлено", "success");
		} catch (err: unknown) {
			clientLogger.warn("[WhatsappChannelPanel] Test message send failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить тестовое сообщение. Повторите попытку.";
			setTestSendResult({
				tone: "danger",
				message: "Не удалось отправить тестовое сообщение",
				detail: msg,
			});
		} finally {
			setSendingTestMessage(false);
		}
	};

	const handleSyncTemplates = async () => {
		setSyncingTemplates(true);
		setErrorText(null);
		try {
			const res = await syncWhatsappTemplatesApi();
			const names = res.data
				.map((item) => (typeof item.name === "string" ? item.name.trim() : ""))
				.filter((name) => name.length > 0);
			setSyncedTemplateNames(names);
			showToast(`Синхронизировано шаблонов WhatsApp: ${res.count}`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[WhatsappChannelPanel] Sync WhatsApp templates failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось синхронизировать шаблоны WhatsApp. Повторите попытку.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setSyncingTemplates(false);
		}
	};

	useEffect(() => {
		void loadStatus();
	}, [loadStatus]);

	const handleStartQr = async () => {
		setStartingQr(true);
		setQrNotice(null);
		try {
			const next = await startWhatsappQrSession();
			setGateway(next);
			showToast(
				next.qrConnected
					? "Рабочий WhatsApp подключён"
					: "Сформирован QR-код для привязки устройства",
				"success",
			);
		} catch (err: unknown) {
			if (err instanceof HttpResponseError && err.status === 503) {
				const msg =
					err.message.trim() ||
					"Подключение по QR не настроено — используйте внешний шлюз или официальный канал WhatsApp Business.";
				setQrNotice(msg);
				showToast("Подключение по QR не настроено", "info");
				return;
			}
			showToast(
				err instanceof Error ? err.message : "Ошибка запуска QR-сессии",
				"error",
			);
		} finally {
			setStartingQr(false);
		}
	};

	const handleDisconnectQr = async () => {
		try {
			await disconnectWhatsappQrSession();
			setGateway((prev) => ({ ...prev, qrConnected: false, qrCodeDataUrl: null }));
			showToast("QR-сессия WhatsApp завершена", "info");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Ошибка отключения WhatsApp",
				"error",
			);
		}
	};

	const rawWebhookUrl = buildWhatsappWebhookUrl(publicWebhookBaseUrl);
	const isLocalWebhookUrl = /^https?:\/\/(localhost|127\.0\.0\.1|\[\:\:1\])(:\d+)?(\/|$)/i.test(rawWebhookUrl);
	const isEmptyBaseWebhookUrl = rawWebhookUrl.startsWith("/api/");
	const webhookUrl = isLocalWebhookUrl || isEmptyBaseWebhookUrl ? "" : rawWebhookUrl;

	const handleCopyWebhook = () => {
		if (!webhookUrl) return;
		void copyToClinicClipboard(webhookUrl).then((copied) => {
			showToast(
				copied ? "Адрес приёма сообщений скопирован" : "Не удалось скопировать адрес приёма",
				copied ? "info" : "warning",
			);
		});
	};

	return (
		<div className="space-y-4 scroll-mt-28 md:scroll-mt-20" data-testid="whatsapp-channel-panel">
			<DenteCard
				padding="md"
				className="flex flex-col gap-4 max-sm:p-0 max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none"
			>
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex flex-col gap-1">
						<div className="flex flex-wrap items-center gap-2">
							<MessageCircle className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								WhatsApp для клиники
							</h4>
							<DenteBadge
								tone={gateway.qrConnected || gateway.wabaConnected ? "success" : "neutral"}
							>
								{gateway.qrConnected
									? "Подключён (WhatsApp Web)"
									: gateway.wabaConnected
										? "Подключён (официальный шлюз)"
										: "Не подключён"}
							</DenteBadge>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Подключение через сканирование QR-кода рабочего телефона или через официальный ключ доступа.
						</p>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadStatus()}
						loading={loading}
						className="max-sm:min-h-[44px]"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Проверить статус канала</span>
					</DenteButton>
				</div>

				{errorText ? (
					<DenteStatusBanner
						tone="warning"
						message="Состояние WhatsApp-шлюза недоступно"
						detail={errorText}
					/>
				) : null}

				<div className="p-3.5 max-sm:px-2.5 max-sm:py-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
					<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
						<div>
							<div className="text-sm font-semibold text-[var(--ink)]">
								Подключение по QR-коду (без абонентской платы)
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Наведите камеру рабочего WhatsApp на QR-код, чтобы отправлять напоминания напрямую.
							</div>
						</div>
						<div className="flex flex-wrap gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => void handleStartQr()}
								loading={startingQr}
								data-testid="whatsapp-start-qr-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>{gateway.qrConnected ? "Переподключить QR" : "Показать QR-код"}</span>
							</DenteButton>
							{gateway.qrConnected ? (
								<DenteButton
									type="button"
									variant="ghost"
									onClick={() => void handleDisconnectQr()}
									className="max-sm:min-h-[44px]"
									leftIcon={<Unplug className="w-4 h-4 shrink-0" aria-hidden="true" />}
								>
									<span>Отключить</span>
								</DenteButton>
							) : null}
						</div>
					</div>

					{qrNotice ? (
						<DenteStatusBanner
							tone="info"
							message="Подключение по QR не настроено"
							detail={qrNotice}
						/>
					) : null}

					{gateway.qrCodeDataUrl ? (
						<div className="flex justify-center p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
							<img
								src={gateway.qrCodeDataUrl}
								alt="QR-код для подключения WhatsApp"
								className="w-44 h-44 object-contain"
							/>
						</div>
					) : null}
				</div>

				<div className="flex flex-col gap-3 pt-1">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Идентификатор номера WhatsApp Business
							</span>
							<DenteInput
								value={phoneNumberId}
								placeholder="Например, 109876543210987"
								onChange={(e) => setPhoneNumberId(e.target.value)}
								data-testid="whatsapp-waba-phone-id-input"
								className="max-sm:min-h-[44px]"
							/>
						</label>
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Идентификатор бизнес-аккаунта (необязательно)
							</span>
							<DenteInput
								value={wabaAccountId}
								placeholder="Например, 209876543210987"
								onChange={(e) => setWabaAccountId(e.target.value)}
								data-testid="whatsapp-waba-account-id-input"
								className="max-sm:min-h-[44px]"
							/>
						</label>
					</div>

					<div className="space-y-2.5">
						<DenteInput
							type="password"
							label="Постоянный ключ доступа официального канала"
							placeholder="Ключ доступа"
							value={wabaAccessToken}
							onChange={(e) => setWabaAccessToken(e.target.value)}
							autoComplete="off"
							data-testid="whatsapp-waba-token-input"
							className="max-sm:min-h-[44px]"
						/>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="primary"
								loading={connectingWaba}
								onClick={() => void handleConnectWaba()}
								data-testid="whatsapp-waba-connect-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Подключить канал</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								loading={testingWaba}
								onClick={() => void handleTestWabaConnection()}
								data-testid="whatsapp-waba-test-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Проверить подключение</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								loading={syncingTemplates}
								onClick={() => void handleSyncTemplates()}
								data-testid="whatsapp-sync-templates-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Обновить шаблоны</span>
							</DenteButton>
						</div>

						{wabaTestResult ? (
							wabaTestResult.tone === "success" ? (
								<div
									role="status"
									data-testid="whatsapp-waba-test-result"
									className="flex flex-col gap-0.5 rounded-lg border border-[var(--success-line)] bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success-ink)]"
								>
									<span className="font-semibold">{wabaTestResult.message}</span>
									{wabaTestResult.detail ? <span>{wabaTestResult.detail}</span> : null}
								</div>
							) : (
								<div
									role="alert"
									data-testid="whatsapp-waba-test-result"
									className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger-ink)]"
								>
									<div className="flex flex-col gap-0.5 min-w-0">
										<span className="font-semibold">{wabaTestResult.message}</span>
										{wabaTestResult.detail ? <span>{wabaTestResult.detail}</span> : null}
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={testingWaba}
										onClick={() => void handleTestWabaConnection()}
										data-testid="whatsapp-waba-test-retry-btn"
										className="max-sm:min-h-[44px] shrink-0"
									>
										<span>Повторить</span>
									</DenteButton>
								</div>
							)
						) : null}

						<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
							<div className="min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Адрес приёма сообщений WhatsApp
								</div>
								{webhookUrl ? (
									<div className="text-xs text-[var(--ink-muted)] truncate mt-0.5" data-testid="whatsapp-webhook-url">
										{webhookUrl}
									</div>
								) : (
									<div className="text-xs text-[var(--warn-fg)] mt-0.5" data-testid="whatsapp-webhook-missing">
										Укажите внешний защищённый адрес клиники на вкладке «Параметры каналов» — локальный адрес с этого компьютера не подойдёт.
									</div>
								)}
							</div>
							{webhookUrl ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={handleCopyWebhook}
									data-testid="whatsapp-copy-webhook-btn"
									className="max-sm:min-h-[44px] shrink-0"
									leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Скопировать адрес приёма</span>
								</DenteButton>
							) : null}
						</div>
					</div>

					{wabaStatusDetail ? (
						<p className="text-xs text-[var(--ink-muted)] m-0" data-testid="whatsapp-waba-status-detail">
							{wabaStatusDetail}
						</p>
					) : null}

					{syncedTemplateNames.length > 0 ? (
						<div className="flex flex-wrap gap-1.5" data-testid="whatsapp-synced-templates-list">
							{syncedTemplateNames.map((name) => (
								<DenteBadge key={name} tone="neutral">
									{name}
								</DenteBadge>
							))}
						</div>
					) : null}

					<div
						className="p-3.5 max-sm:px-2 max-sm:py-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3"
						data-testid="whatsapp-test-message-card"
					>
						<div>
							<div className="text-sm font-semibold text-[var(--ink)]">
								Тестовая отправка сообщения
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Отправьте проверочное сообщение на ваш номер, чтобы убедиться в доставке.
							</div>
						</div>
						<form
							onSubmit={(e) => void handleSendTestMessage(e)}
							className="grid grid-cols-1 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)_auto] gap-2 items-end"
						>
							<label className="block space-y-1">
								<span className="text-xs font-medium text-[var(--ink-muted)]">
									Номер получателя
								</span>
								<DenteInput
									type="tel"
									value={testPhone}
									placeholder="+7 999 123-45-67"
									onChange={(e) => setTestPhone(e.target.value)}
									data-testid="whatsapp-test-phone-input"
									className="max-sm:min-h-[44px]"
								/>
							</label>
							<label className="block space-y-1">
								<span className="text-xs font-medium text-[var(--ink-muted)]">
									Текст сообщения
								</span>
								<DenteInput
									value={testMessage}
									placeholder="Текст проверочного сообщения"
									onChange={(e) => setTestMessage(e.target.value)}
									data-testid="whatsapp-test-message-input"
									className="max-sm:min-h-[44px]"
								/>
							</label>
							<DenteButton
								type="submit"
								variant="secondary"
								loading={sendingTestMessage}
								data-testid="whatsapp-send-test-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Отправить тест</span>
							</DenteButton>
						</form>
						{testSendResult ? (
							testSendResult.tone === "success" ? (
								<div
									role="status"
									data-testid="whatsapp-test-send-result"
									className="rounded-lg border border-[var(--success-line)] bg-[var(--success-soft)] px-3 py-2 text-xs font-medium text-[var(--success-ink)]"
								>
									{testSendResult.message}
								</div>
							) : (
								<div
									role="alert"
									data-testid="whatsapp-test-send-result"
									className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[var(--danger-line)] bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger-ink)]"
								>
									<div className="flex flex-col gap-0.5 min-w-0">
										<span className="font-semibold">{testSendResult.message}</span>
										{testSendResult.detail ? <span>{testSendResult.detail}</span> : null}
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={sendingTestMessage}
										onClick={() => void handleSendTestMessage()}
										data-testid="whatsapp-test-send-retry-btn"
										className="max-sm:min-h-[44px] shrink-0"
									>
										<span>Повторить</span>
									</DenteButton>
								</div>
							)
						) : null}
					</div>

					<ClinicSecretVaultInput
						secretKey="integrations.whatsapp.api_token"
						providerGroup="messengers"
						label="Ключ доступа в защищённом хранилище (резерв)"
						description="Сработает, если не указан основной ключ выше. После сохранения мы скроем ключ для безопасности."
						placeholder="Ключ доступа"
						saveButtonLabel="Сохранить резервный ключ"
						updateButtonLabel="Обновить резервный ключ"
						embedded
						onSaved={() => void loadStatus()}
					/>
				</div>
			</DenteCard>

			<MessengerBridgesSettingsCard />

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_whatsapp"
				title="Проверить связь с сервером WhatsApp"
				description="Сквозная проверка доставки и ответа шлюза WhatsApp."
				buildRequestBody={() => ({ channel: "whatsapp" })}
				compact
			/>
		</div>
	);
};
