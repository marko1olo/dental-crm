import { CheckCircle2, Copy, MessageCircle, QrCode, RefreshCw, Unplug } from "lucide-react";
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
	syncWhatsappTemplatesApi,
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
	const [syncingTemplates, setSyncingTemplates] = useState(false);
	const [syncedTemplateNames, setSyncedTemplateNames] = useState<readonly string[]>([]);
	const [wabaStatusDetail, setWabaStatusDetail] = useState<string | null>(null);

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
						"Подключение по QR не настроено — используйте Wazzup24, Green-API или официальный WhatsApp Business.",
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
					"Подключение по QR не настроено — используйте Wazzup24, Green-API или официальный WhatsApp Business.";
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

	const webhookUrl = buildWhatsappWebhookUrl(publicWebhookBaseUrl);

	const handleCopyWebhook = () => {
		void copyToClinicClipboard(webhookUrl).then((copied) => {
			showToast(
				copied ? "Адрес для подключения скопирован" : "Не удалось скопировать адрес",
				copied ? "info" : "warning",
			);
		});
	};

	return (
		<div className="space-y-4" data-testid="whatsapp-channel-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<MessageCircle className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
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
						<span>Проверить статус</span>
					</DenteButton>
				</div>

				{errorText ? (
					<DenteStatusBanner
						tone="warning"
						message="Состояние WhatsApp-шлюза недоступно"
						detail={errorText}
					/>
				) : null}

				<div className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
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

				<div className="space-y-3 pt-1">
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
							placeholder="Вставьте ключ доступа"
							value={wabaAccessToken}
							onChange={(e) => setWabaAccessToken(e.target.value)}
							autoComplete="off"
							data-testid="whatsapp-waba-token-input"
							className="max-sm:min-h-[44px]"
						/>
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={connectingWaba}
								onClick={() => void handleConnectWaba()}
								data-testid="whatsapp-waba-connect-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Подключить канал</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={syncingTemplates}
								onClick={() => void handleSyncTemplates()}
								data-testid="whatsapp-sync-templates-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Обновить шаблоны</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={handleCopyWebhook}
								data-testid="whatsapp-copy-webhook-btn"
								className="max-sm:min-h-[44px]"
								leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								<span>Скопировать адрес</span>
							</DenteButton>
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

					<ClinicSecretVaultInput
						secretKey="integrations.whatsapp.api_token"
						providerGroup="messengers"
						label="Резервный ключ в хранилище клиники"
						description="После сохранения ключ шифруется на сервере и больше не отображается в открытом виде."
						placeholder="Вставьте ключ доступа"
						onSaved={() => void loadStatus()}
					/>
				</div>
			</DenteCard>

			<MessengerBridgesSettingsCard />

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_whatsapp"
				title="Проверка связи WhatsApp"
				buildRequestBody={() => ({ channel: "whatsapp" })}
				compact
			/>
		</div>
	);
};
