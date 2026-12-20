import { Copy, Globe, Send } from "lucide-react";
import React, { useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import { DenteButton, DenteCard, DenteInput, DenteTextarea } from "../../../../components/ui";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
import { fetchVkBotSettings, sendVkTestMessage } from "./integrationsApi";

export interface VkChannelPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
}

function resolveVkWebhookDisplayUrl(
	serverWebhookUrl: string | null,
	publicWebhookBaseUrl: string,
): string {
	const trimmedServer = serverWebhookUrl?.trim() ?? "";
	if (!trimmedServer) return "";
	const normalizedBase = publicWebhookBaseUrl.trim().replace(/\/+$/, "");
	if (!normalizedBase) return trimmedServer;
	try {
		const parsed = new URL(trimmedServer);
		return `${normalizedBase}${parsed.pathname}`;
	} catch (err: unknown) {
		clientLogger.debug("[VkChannelPanel] Invalid server webhookUrl format:", err);
		return trimmedServer;
	}
}

export const VkChannelPanel: React.FC<VkChannelPanelProps> = ({
	publicWebhookBaseUrl = "",
}) => {
	const [groupId, setGroupId] = useState("");
	const [confirmationCode, setConfirmationCode] = useState("");
	const [serverWebhookUrl, setServerWebhookUrl] = useState<string | null>(null);
	const [testPeerId, setTestPeerId] = useState("");
	const [testMessage, setTestMessage] = useState(
		"Здравствуйте! Это тестовое сообщение от клиники.",
	);
	const [isSending, setIsSending] = useState(false);

	useEffect(() => {
		let isMounted = true;
		void fetchVkBotSettings()
			.then((settings) => {
				if (!isMounted) return;
				if (settings.webhookUrl) {
					setServerWebhookUrl(settings.webhookUrl);
				}
				if (settings.groupId) {
					setGroupId((prev) => prev || settings.groupId || "");
				}
				if (settings.confirmationCode) {
					setConfirmationCode((prev) => prev || settings.confirmationCode || "");
				}
			})
			.catch((err: unknown) => {
				if (isMounted) {
					clientLogger.warn("[VkChannelPanel] Failed to load VK bot settings:", err);
				}
			});
		return () => {
			isMounted = false;
		};
	}, []);

	const callbackUrl = resolveVkWebhookDisplayUrl(serverWebhookUrl, publicWebhookBaseUrl);

	const handleCopyCallback = () => {
		if (!callbackUrl) return;
		void copyToClinicClipboard(callbackUrl).then((ok) => {
			if (ok) {
				showToast("Адрес приёма событий ВКонтакте скопирован", "info");
			} else {
				showToast("Не удалось скопировать адрес приёма событий ВКонтакте", "error");
			}
		});
	};

	const handleSendTest = async () => {
		if (!testPeerId.trim()) {
			showToast("Укажите идентификатор получателя ВКонтакте", "warning");
			return;
		}
		setIsSending(true);
		try {
			await sendVkTestMessage({
				peerId: testPeerId.trim(),
				message: testMessage.trim() || "Тестовое сообщение",
			});
			showToast("Тестовое сообщение ВКонтакте отправлено", "success");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Ошибка отправки сообщения ВКонтакте",
				"error",
			);
		} finally {
			setIsSending(false);
		}
	};

	return (
		<div className="space-y-4 sm:space-y-5 pb-4" data-testid="vk-channel-panel">
			<DenteCard padding="md" className="p-3.5 sm:p-5 space-y-3 sm:space-y-5">
				<div className="space-y-1">
					<div className="flex items-center gap-2">
						<Globe className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h4 className="text-base font-semibold text-[var(--ink)] m-0">
							Сообщество ВКонтакте
						</h4>
					</div>
					<p className="text-xs leading-relaxed text-[var(--ink-muted)] m-0">
						Приём обращений пациентов из сообщений сообщества и запись на приём.
					</p>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4 pt-0.5 sm:pt-1">
					<label className="block space-y-2">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Номер или короткое имя сообщества
						</span>
						<DenteInput
							value={groupId}
							placeholder="Например, 123456789"
							onChange={(e) => setGroupId(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>

					<label className="block space-y-2">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Строка подтверждения сервера
						</span>
						<DenteInput
							value={confirmationCode}
							placeholder="Код из настроек сообщества"
							onChange={(e) => setConfirmationCode(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>
				</div>

				<ClinicSecretVaultInput
					secretKey="integrations.vk.community_token"
					providerGroup="messengers"
					label="Ключ доступа"
					placeholder="Токен сообщества"
					embedded={true}
					saveButtonVariant="primary"
				/>

				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
					<div className="min-w-0">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Адрес для входящих событий сообщества
						</div>
						<div className="text-xs text-[var(--ink-muted)] break-all sm:truncate mt-0.5">
							{callbackUrl
								? callbackUrl.replace(
										/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
										"•••",
									)
								: "Адрес сформируется после загрузки настроек клиники"}
						</div>
					</div>
					{callbackUrl ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleCopyCallback}
							className="max-sm:min-h-[44px] shrink-0"
							leftIcon={<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Копировать адрес</span>
						</DenteButton>
					) : null}
				</div>

				<div className="pt-2 border-t border-[var(--line)] space-y-2.5">
					<div className="text-xs font-semibold text-[var(--ink)]">
						Проверка отправки сообщения
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						<DenteInput
							value={testPeerId}
							placeholder="Идентификатор пользователя ВК"
							aria-label="Идентификатор получателя ВКонтакте"
							onChange={(e) => setTestPeerId(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => void handleSendTest()}
							loading={isSending}
							className="max-sm:min-h-[44px]"
							leftIcon={<Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Отправить тест</span>
						</DenteButton>
					</div>
					<DenteTextarea
						rows={2}
						value={testMessage}
						aria-label="Текст тестового сообщения"
						onChange={(e) => setTestMessage(e.target.value)}
					/>
				</div>
			</DenteCard>

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_vk"
				title="Проверка подключения ВКонтакте"
				buildRequestBody={() => ({ channel: "vk" })}
				compact
			/>
		</div>
	);
};
