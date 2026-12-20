import { Check, Copy, MessageSquare } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import { DenteBadge, DenteButton, DenteCard, DenteInput } from "../../../../components/ui";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

export interface MaxChannelPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
}

export const MaxChannelPanel: React.FC<MaxChannelPanelProps> = ({
	publicWebhookBaseUrl = "",
}) => {
	const [botId, setBotId] = useState("");
	const [enabledChat, setEnabledChat] = useState(true);
	const [enabledReminders, setEnabledReminders] = useState(true);

	const normalizedBase = publicWebhookBaseUrl.trim().replace(/\/+$/, "");
	const webhookUrl = normalizedBase
		? `${normalizedBase}/api/max/webhook`
		: typeof window !== "undefined"
			? `${window.location.origin}/api/max/webhook`
			: "/api/max/webhook";

	const handleCopyWebhook = () => {
		void copyToClinicClipboard(webhookUrl).then((ok) => {
			if (ok) {
				showToast("Адрес приёма событий MAX скопирован", "info");
			} else {
				showToast("Не удалось скопировать адрес приёма событий MAX", "error");
			}
		});
	};

	return (
		<div className="space-y-4" data-testid="max-channel-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="space-y-1">
						<div className="flex items-center gap-2">
							<MessageSquare className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Мессенджер MAX (деловой аккаунт)
							</h4>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Подключение бизнес-бота MAX для подтверждения визитов и общения с пациентами.
						</p>
					</div>
					<DenteBadge tone={botId.trim() ? "success" : "neutral"}>
						{botId.trim() ? "Идентификатор задан" : "Ожидает настройки"}
					</DenteBadge>
				</div>

				<label className="block space-y-1">
					<span className="text-xs font-medium text-[var(--ink-muted)]">
						Идентификатор бота MAX
					</span>
					<DenteInput
						value={botId}
						placeholder="Например, clinic_max_bot"
						onChange={(e) => setBotId(e.target.value)}
						className="max-sm:min-h-[44px]"
					/>
				</label>

				<ClinicSecretVaultInput
					secretKey="integrations.max.bot_token"
					providerGroup="messengers"
					label="Ключ доступа MAX"
					placeholder="Введите токен бизнес-бота MAX"
				/>

				<div className="flex flex-wrap gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setEnabledChat((v) => !v)}
						className={
							enabledChat
								? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))] max-sm:min-h-[44px]"
								: "max-sm:min-h-[44px]"
						}
						leftIcon={enabledChat ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : undefined}
					>
						<span>Входящие обращения</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setEnabledReminders((v) => !v)}
						className={
							enabledReminders
								? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))] max-sm:min-h-[44px]"
								: "max-sm:min-h-[44px]"
						}
						leftIcon={enabledReminders ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : undefined}
					>
						<span>Напоминания о визитах</span>
					</DenteButton>
				</div>

				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
					<div className="min-w-0">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Адрес обратного вызова MAX
						</div>
						<div className="text-xs text-[var(--ink-muted)] truncate mt-0.5">
							{webhookUrl}
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleCopyWebhook}
						className="max-sm:min-h-[44px] shrink-0"
						leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Копировать</span>
					</DenteButton>
				</div>
			</DenteCard>

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_max"
				title="Проверка подключения MAX"
				buildRequestBody={() => ({ channel: "max" })}
				compact
			/>
		</div>
	);
};
