import { Check, Copy, MessageSquare, RefreshCw, Save, Unplug } from "lucide-react";
import React, { useEffect } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteStatusBanner,
	DenteSwitch,
} from "../../../../components/ui";
import {
	MAX_SETTINGS_PANEL_SUBJECT,
	useMaxSettings,
} from "../../../../hooks/useMaxSettings";
import { panelStateText } from "../../../../lib/panelStateText";
import { PanelLoadFailure } from "../../../../components/PanelLoadFailure";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

export interface MaxChannelPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
}

const MAX_LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[\:\:1\])(:\d+)?$/i;

export function resolveMaxPublicWebhookUrl(publicWebhookBaseUrl: string): string {
	const normalizedBase = publicWebhookBaseUrl.trim().replace(/\/+$/, "");
	if (normalizedBase && !MAX_LOCAL_ORIGIN_RE.test(normalizedBase)) {
		return `${normalizedBase}/api/max/webhook`;
	}
	if (typeof window !== "undefined") {
		const origin = window.location.origin.trim().replace(/\/+$/, "");
		if (origin && !MAX_LOCAL_ORIGIN_RE.test(origin)) {
			return `${origin}/api/max/webhook`;
		}
	}
	return "";
}

export const MaxChannelPanel: React.FC<MaxChannelPanelProps> = ({
	publicWebhookBaseUrl = "",
}) => {
	const {
		settings,
		status,
		statusUnknown,
		loadState,
		loadFailureStatus,
		canSave,
		loading,
		saveState,
		saveError,
		botIdDraft,
		setBotIdDraft,
		webhookUrlDraft,
		setWebhookUrlDraft,
		isActiveDraft,
		setIsActiveDraft,
		enabledFeaturesDraft,
		toggleFeature,
		save,
		reload,
	} = useMaxSettings();

	const effectivePublicBaseUrl = publicWebhookBaseUrl.trim();
	const derivedWebhookUrl = resolveMaxPublicWebhookUrl(effectivePublicBaseUrl);
	const effectiveWebhookUrl = derivedWebhookUrl || webhookUrlDraft.trim();

	useEffect(() => {
		if (derivedWebhookUrl && derivedWebhookUrl !== webhookUrlDraft) {
			setWebhookUrlDraft(derivedWebhookUrl);
		}
	}, [derivedWebhookUrl, webhookUrlDraft, setWebhookUrlDraft]);

	const handleCopyWebhook = () => {
		if (!effectiveWebhookUrl) return;
		void copyToClinicClipboard(effectiveWebhookUrl).then((ok) => {
			if (ok) {
				showToast("Адрес приёма событий MAX скопирован", "info");
			} else {
				showToast("Не удалось скопировать адрес приёма событий MAX", "warning");
			}
		});
	};

	const enabledChat = enabledFeaturesDraft.includes("chat");
	const enabledReminders = enabledFeaturesDraft.includes("reminders");

	const badgeTone: "success" | "neutral" | "warning" = statusUnknown
		? "warning"
		: status?.connected
			? "success"
			: "neutral";
	const badgeLabel = statusUnknown
		? "Статус недоступен"
		: status?.connected
			? "Подключён"
			: settings?.botId
				? "Неактивен"
				: "Ожидает настройки";

	const handleSave = () => {
		if (!canSave || saveState === "saving") return;
		void save();
	};

	const loadingCopy = panelStateText(MAX_SETTINGS_PANEL_SUBJECT, { phase: "loading" });

	return (
		<div className="space-y-4" data-testid="max-channel-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<MessageSquare className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Мессенджер MAX (деловой аккаунт)
							</h4>
							<DenteBadge tone={badgeTone}>{badgeLabel}</DenteBadge>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Подключение делового бота MAX для подтверждения визитов и переписки с пациентами.
						</p>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void reload()}
						loading={loading}
						className="max-sm:min-h-[44px]"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span>Проверить статус</span>
					</DenteButton>
				</div>

				{loadState.phase === "failed" ? (
					<PanelLoadFailure
						subject={MAX_SETTINGS_PANEL_SUBJECT}
						status={loadFailureStatus}
						onRetry={() => void reload()}
					/>
				) : loadState.phase === "loading" && !settings ? (
					<p className="text-xs text-[var(--ink-muted)] m-0" role="status" aria-live="polite">
						{loadingCopy.title} {loadingCopy.hint}
					</p>
				) : (
					<div className="space-y-4">
						{status?.detail ? (
							<p className="text-xs text-[var(--ink-muted)] m-0">{status.detail}</p>
						) : null}

						<DenteInput
							id="max-channel-bot-id"
							label="Идентификатор бота MAX"
							value={botIdDraft}
							placeholder="Например, clinic_max_bot"
							onChange={(e) => setBotIdDraft(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>

						<ClinicSecretVaultInput
							secretKey="integrations.max.bot_token"
							providerGroup="messengers"
							label="Ключ доступа MAX"
							placeholder="Введите токен бизнес-бота MAX"
							onSaved={() => void reload()}
						/>

						<DenteSwitch
							checked={isActiveDraft}
							onCheckedChange={setIsActiveDraft}
							label="Бот активен и принимает сообщения"
							testId="max-channel-active-switch"
						/>

						<div className="flex flex-wrap gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								aria-pressed={enabledChat}
								onClick={() => toggleFeature("chat")}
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
								aria-pressed={enabledReminders}
								onClick={() => toggleFeature("reminders")}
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
								{effectiveWebhookUrl ? (
									<div className="text-xs text-[var(--ink-muted)] truncate mt-0.5" data-testid="max-webhook-url">
										{effectiveWebhookUrl}
									</div>
								) : (
									<div className="text-xs text-[var(--warn-fg)] mt-0.5" data-testid="max-webhook-missing">
										Укажите внешний HTTPS-адрес сервера клиники во вкладке Telegram или параметрах интеграций. Локальный адрес не подходит.
									</div>
								)}
							</div>
							{effectiveWebhookUrl ? (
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
							) : null}
						</div>

						{saveError ? (
							<DenteStatusBanner
								tone="warning"
								message="Настройки MAX не сохранены"
								detail={saveError}
							/>
						) : null}

						<div className="flex flex-wrap items-center justify-end gap-2">
							{settings?.isActive ? (
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setIsActiveDraft(false)}
									className="max-sm:min-h-[44px]"
									leftIcon={<Unplug className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Выключить</span>
								</DenteButton>
							) : null}
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleSave}
								loading={saveState === "saving"}
								disabled={!canSave || saveState === "saving"}
								data-testid="max-channel-save-btn"
								className="max-sm:min-h-[44px] border-[var(--primary)]"
								leftIcon={
									saveState === "saved" ? (
										<Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									) : (
										<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
									)
								}
							>
								<span>
									{saveState === "saving"
										? "Сохраняем"
										: saveState === "saved"
											? "Сохранено"
											: saveState === "error"
												? "Повторить сохранение"
												: "Сохранить настройки MAX"}
								</span>
							</DenteButton>
						</div>
					</div>
				)}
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
