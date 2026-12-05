import { Copy, Globe, Send } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { DenteButton, DenteCard, DenteInput, DenteTextarea } from "../../../../components/ui";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
import { sendVkTestMessage } from "./integrationsApi";

export interface VkChannelPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
}

export const VkChannelPanel: React.FC<VkChannelPanelProps> = ({
	publicWebhookBaseUrl = "",
}) => {
	const [groupId, setGroupId] = useState("");
	const [confirmationCode, setConfirmationCode] = useState("");
	const [testPeerId, setTestPeerId] = useState("");
	const [testMessage, setTestMessage] = useState(
		"Здравствуйте! Это тестовое сообщение от клиники.",
	);
	const [isSending, setIsSending] = useState(false);

	const normalizedBase = publicWebhookBaseUrl.trim().replace(/\/+$/, "");
	const callbackUrl = normalizedBase
		? `${normalizedBase}/api/vk/callback`
		: typeof window !== "undefined"
			? `${window.location.origin}/api/vk/callback`
			: "/api/vk/callback";

	const handleCopyCallback = () => {
		if (typeof navigator !== "undefined" && navigator.clipboard) {
			void navigator.clipboard.writeText(callbackUrl);
			showToast("Адрес приёма событий ВКонтакте скопирован", "info");
		}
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
		<div className="space-y-4" data-testid="vk-channel-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="space-y-1">
					<div className="flex items-center gap-2">
						<Globe className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h4 className="text-base font-semibold text-[var(--ink)] m-0">
							Сообщество ВКонтакте
						</h4>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Приём обращений пациентов из сообщений сообщества и запись на приём.
					</p>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Номер или короткое имя сообщества
						</span>
						<DenteInput
							value={groupId}
							placeholder="Например, 123456789"
							onChange={(e) => setGroupId(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>

					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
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
					label="Ключ доступа сообщества ВКонтакте"
					placeholder="vk1.a...."
				/>

				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
					<div className="min-w-0">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Адрес для входящих событий сообщества
						</div>
						<div className="text-xs text-[var(--ink-muted)] truncate mt-0.5">
							{callbackUrl}
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleCopyCallback}
						className="max-sm:min-h-[44px] shrink-0"
						leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Копировать адрес</span>
					</DenteButton>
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
							<span>Отправить тестовое сообщение</span>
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
