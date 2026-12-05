import { MessageCircle, QrCode, RefreshCw, Unplug } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteStatusBanner,
} from "../../../../components/ui";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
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
	const [phoneNumberId, setPhoneNumberId] = useState("");

	const loadStatus = useCallback(async () => {
		setLoading(true);
		setErrorText(null);
		try {
			const status = await fetchWhatsappQrStatus();
			setGateway(status);
		} catch (err: unknown) {
			setErrorText(
				err instanceof Error
					? err.message
					: "Не удалось проверить состояние WhatsApp-шлюза",
			);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadStatus();
	}, [loadStatus]);

	const handleStartQr = async () => {
		setStartingQr(true);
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

	const webhookUrl = publicWebhookBaseUrl.trim()
		? `${publicWebhookBaseUrl.trim().replace(/\/+$/, "")}/api/whatsapp/webhook`
		: typeof window !== "undefined"
			? `${window.location.origin}/api/whatsapp/webhook`
			: "/api/whatsapp/webhook";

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
					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Идентификатор номера (Phone Number ID)
						</span>
						<DenteInput
							value={phoneNumberId}
							placeholder="Например, 109876543210987"
							onChange={(e) => setPhoneNumberId(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>

					<ClinicSecretVaultInput
						secretKey="integrations.whatsapp.api_token"
						providerGroup="messengers"
						label="Ключ официального канала WhatsApp Business"
						description={`Адрес для входящих событий: ${webhookUrl}`}
						placeholder="EAAG..."
						onSaved={() => void loadStatus()}
					/>
				</div>
			</DenteCard>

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
