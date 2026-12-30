import { Check, Copy, MessageSquare, RefreshCw, Save, Unplug } from "lucide-react";
import React, { useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteInput,
	DenteStatusBanner,
	DenteSwitch,
} from "../../../../components/ui";
import {
	MAX_SETTINGS_PANEL_SUBJECT,
	type MaxStaffRouting,
	useMaxSettings,
} from "../../../../hooks/useMaxSettings";
import { panelStateText } from "../../../../lib/panelStateText";
import { PanelLoadFailure } from "../../../../components/PanelLoadFailure";
import {
	MessengerRoutingRules,
	messengerRoutingChanged,
} from "../../../../components/settings/MessengerRoutingRules";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

export interface MaxChannelStaffOption {
	readonly id: string;
	readonly fullName: string;
	readonly role?: string | undefined;
}

export interface MaxChannelPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
	readonly staffOptions?: readonly MaxChannelStaffOption[] | undefined;
	readonly useSettingsHook?: typeof useMaxSettings | undefined;
}

export const MAX_CHANNEL_FEATURE_LABELS: Readonly<Record<string, string>> = {
	chat: "Входящие сообщения и чат",
	notifications: "Сервисные уведомления клиники",
	reminders: "Напоминания о визитах за 24 и 2 часа",
};

export function computeMaxSettingsDirty(params: {
	botIdDraft: string;
	settingsBotId: string | null | undefined;
	isActiveDraft: boolean;
	settingsIsActive: boolean | undefined;
	enabledFeaturesDraft?: readonly string[] | undefined;
	settingsEnabledFeatures?: readonly string[] | undefined;
	staffRoutingDraft: MaxStaffRouting;
	settingsStaffRouting: MaxStaffRouting | undefined;
	apiTokenDraft: string;
}): boolean {
	const savedFeatures = params.settingsEnabledFeatures ?? [];
	const featuresChanged = params.enabledFeaturesDraft
		? params.enabledFeaturesDraft.length !== savedFeatures.length ||
			params.enabledFeaturesDraft.some((f) => !savedFeatures.includes(f))
		: false;
	return (
		params.botIdDraft !== (params.settingsBotId ?? "") ||
		params.isActiveDraft !== (params.settingsIsActive ?? false) ||
		featuresChanged ||
		messengerRoutingChanged(params.staffRoutingDraft, params.settingsStaffRouting) ||
		params.apiTokenDraft.trim() !== ""
	);
}

export function isMaxSettingsSaveDisabled(
	canSave: boolean,
	saveState: string,
): boolean {
	return !canSave || saveState === "saving";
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
	staffOptions = [],
	useSettingsHook = useMaxSettings,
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
		apiTokenDraft,
		webhookUrlDraft,
		setWebhookUrlDraft,
		isActiveDraft,
		setIsActiveDraft,
		enabledFeaturesDraft,
		toggleFeature,
		staffRoutingDraft,
		setStaffRoutingDraft,
		save,
		reload,
	} = useSettingsHook();

	const [cleanSavedNotice, setCleanSavedNotice] = useState(false);

	useEffect(() => {
		if (!cleanSavedNotice) return;
		const timer = setTimeout(() => {
			setCleanSavedNotice(false);
		}, 2500);
		return () => clearTimeout(timer);
	}, [cleanSavedNotice]);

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
	const enabledNotifications = enabledFeaturesDraft.includes("notifications");
	const enabledReminders = enabledFeaturesDraft.includes("reminders");

	const dirty = computeMaxSettingsDirty({
		botIdDraft,
		settingsBotId: settings?.botId,
		isActiveDraft,
		settingsIsActive: settings?.isActive,
		enabledFeaturesDraft,
		settingsEnabledFeatures: settings?.enabledFeatures,
		staffRoutingDraft,
		settingsStaffRouting: settings?.staffRouting,
		apiTokenDraft,
	});

	const routingStaffOptions = staffOptions.map((s) => ({
		id: s.id,
		fullName: s.fullName,
		...(s.role !== undefined ? { role: s.role } : {}),
	}));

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
		if (isMaxSettingsSaveDisabled(canSave, saveState)) return;
		if (!dirty) {
			showToast("Настройки актуальны — уже сохранено", "info");
			setCleanSavedNotice(true);
		}
		void save();
	};

	const loadingCopy = panelStateText(MAX_SETTINGS_PANEL_SUBJECT, { phase: "loading" });

	return (
		<div className="space-y-4 scroll-mt-28 md:scroll-mt-20" data-testid="max-channel-panel">
			<DenteCard
				padding="md"
				className="flex flex-col gap-4 max-sm:p-0 max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none"
			>
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
					<div className="flex flex-col gap-1 min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							<MessageSquare className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Мессенджер MAX (деловой аккаунт)
							</h4>
							<DenteBadge tone={badgeTone}>{badgeLabel}</DenteBadge>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Подключите делового бота MAX, чтобы подтверждать визиты и переписываться с пациентами.
						</p>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => void reload()}
						loading={loading}
						className="w-full sm:w-auto max-sm:min-h-[44px] shrink-0"
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Проверить статус канала</span>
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
					<div className="flex flex-col gap-4">
						{status?.detail ? (
							<p className="text-xs leading-relaxed text-[var(--ink-muted)] m-0 pb-1">
								{status.detail}
							</p>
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
							placeholder="Ключ из кабинета MAX"
							saveButtonLabel="Сохранить ключ"
							updateButtonLabel="Обновить ключ"
							embedded
							onSaved={() => void reload()}
						/>

						<DenteSwitch
							checked={isActiveDraft}
							onCheckedChange={setIsActiveDraft}
							label="Бот активен и принимает сообщения"
							testId="max-channel-active-switch"
						/>

						<div
							className="flex flex-wrap gap-x-5 gap-y-2"
							role="group"
							aria-label="Какие сообщения отправлять через MAX"
						>
							<DenteCheckbox
								checked={enabledChat}
								onCheckedChange={() => toggleFeature("chat")}
								label={MAX_CHANNEL_FEATURE_LABELS.chat}
								data-testid="max-feature-chat-checkbox"
							/>
							<DenteCheckbox
								checked={enabledNotifications}
								onCheckedChange={() => toggleFeature("notifications")}
								label={MAX_CHANNEL_FEATURE_LABELS.notifications}
								data-testid="max-feature-notifications-checkbox"
							/>
							<DenteCheckbox
								checked={enabledReminders}
								onCheckedChange={() => toggleFeature("reminders")}
								label={MAX_CHANNEL_FEATURE_LABELS.reminders}
								data-testid="max-feature-reminders-checkbox"
							/>
						</div>

						<div
							className="pt-3 border-t border-[var(--line)] space-y-2.5 min-w-0 max-sm:space-y-3"
							data-testid="max-channel-routing-section"
						>
							<div className="space-y-0.5">
								<h5 className="text-sm font-semibold text-[var(--ink)] m-0">
									Кому направлять входящие обращения
								</h5>
								<p className="text-xs text-[var(--ink-muted)] m-0">
									Выберите сотрудника по умолчанию и правила распределения новых сообщений из MAX.
								</p>
							</div>
							{routingStaffOptions.length === 0 ? (
								<p className="text-xs text-[var(--ink-muted)] m-0">
									Список сотрудников пока пуст — добавьте администраторов в разделе «Команда и права», чтобы настроить распределение обращений.
								</p>
							) : null}
							<MessengerRoutingRules
								routing={staffRoutingDraft}
								onChange={(nextRouting: MaxStaffRouting) => setStaffRoutingDraft(nextRouting)}
								staffOptions={routingStaffOptions}
							/>
						</div>

						<div className="py-3 border-t border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
							<div className="min-w-0">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Адрес для входящих сообщений MAX
								</div>
								{effectiveWebhookUrl ? (
									<div className="text-xs text-[var(--ink-muted)] break-all sm:truncate mt-0.5" data-testid="max-webhook-url">
										{effectiveWebhookUrl}
									</div>
								) : (
									<div className="text-xs text-[var(--warn-fg)] mt-0.5" data-testid="max-webhook-missing">
										Укажите внешний защищённый адрес клиники на вкладке «Параметры каналов» — локальный адрес с этого компьютера не подойдёт.
									</div>
								)}
							</div>
							{effectiveWebhookUrl ? (
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									onClick={handleCopyWebhook}
									className="w-full sm:w-auto max-sm:min-h-[44px] shrink-0"
									leftIcon={<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />}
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

						<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--line)]">
							<div className="flex flex-wrap items-center gap-2 min-w-0">
								{dirty ? (
									<DenteBadge
										tone="warning"
										dot
										data-testid="max-dirty-badge"
									>
										Есть несохранённые изменения
									</DenteBadge>
								) : (
									<span
										className="text-xs text-[var(--ink-muted)]"
										data-testid="max-clean-badge"
									>
										{cleanSavedNotice
											? "Настройки актуальны — уже сохранено"
											: "Настройки актуальны"}
									</span>
								)}
							</div>
							<div className="flex flex-wrap items-center justify-end gap-2">
								{settings?.isActive ? (
									<DenteButton
										type="button"
										variant="ghost"
										size="md"
										onClick={() => setIsActiveDraft(false)}
										className="max-sm:min-h-[44px]"
										leftIcon={<Unplug className="w-4 h-4 shrink-0" aria-hidden="true" />}
									>
										<span>Выключить</span>
									</DenteButton>
								) : null}
								<DenteButton
									type="button"
									variant="primary"
									size="md"
									clinicalAutonomy={false}
									onClick={handleSave}
									loading={saveState === "saving"}
									disabled={isMaxSettingsSaveDisabled(canSave, saveState)}
									data-testid="max-channel-save-btn"
									className="w-full sm:w-auto max-sm:min-h-[44px]"
									leftIcon={
										saveState === "saved" ? (
											<Check className="w-4 h-4 shrink-0" aria-hidden="true" />
										) : (
											<Save className="w-4 h-4 shrink-0" aria-hidden="true" />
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
					</div>
				)}
			</DenteCard>

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_max"
				title="Проверить связь с сервером MAX"
				description="Сквозная проверка ответа сервера MAX с текущими сохранёнными параметрами."
				buildRequestBody={() => ({ channel: "max" })}
				compact
			/>
		</div>
	);
};
