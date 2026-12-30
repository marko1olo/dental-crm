import { CheckCircle2, Copy, Globe, Send } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteStatusBanner,
	DenteTextarea,
} from "../../../../components/ui";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
	useClinicSecretVault,
	useConnectionTestersStatus,
} from "../../shared";
import {
	connectVkBotCommunity,
	fetchVkBotSettings,
	sendVkTestMessage,
} from "./integrationsApi";

export const VK_GROUP_TOKEN_SECRET_KEY = "integrations.vk.group_token";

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

function renderUrlWithCleanBreaks(url: string): React.ReactNode {
	const parts = url.split("/");
	return parts.map((part, idx) => (
		<React.Fragment key={`${idx}-${part}`}>
			{idx > 0 ? (
				<>
					/<wbr />
				</>
			) : null}
			{part}
		</React.Fragment>
	));
}

export function resolveVkConnectionBadgeState(params: {
	readonly configured: boolean;
	readonly isLoadingSettings: boolean;
	readonly hasVerifiedProbe: boolean;
	readonly probeFailed: boolean;
	readonly isEnabled?: boolean | undefined;
}): {
	readonly label: string;
	readonly tone: "success" | "neutral" | "danger";
} {
	if (params.probeFailed) {
		return { label: "Ошибка проверки", tone: "danger" };
	}
	if (params.isEnabled === false) {
		if (params.hasVerifiedProbe) {
			return { label: "Проверено (выключено)", tone: "neutral" };
		}
		if (params.configured) {
			return { label: "Отключено", tone: "neutral" };
		}
		if (params.isLoadingSettings) {
			return { label: "Загружаем", tone: "neutral" };
		}
		return { label: "Не подключено", tone: "neutral" };
	}
	if (params.hasVerifiedProbe) {
		return { label: "Подключено", tone: "success" };
	}
	if (params.configured) {
		return { label: "Сохранено (не проверено)", tone: "neutral" };
	}
	if (params.isLoadingSettings) {
		return { label: "Загружаем", tone: "neutral" };
	}
	return { label: "Не подключено", tone: "neutral" };
}

export const VkChannelPanel: React.FC<VkChannelPanelProps> = ({
	publicWebhookBaseUrl = "",
}) => {
	const [groupId, setGroupId] = useState("");
	const [confirmationCode, setConfirmationCode] = useState("");
	const [secretKeyDraft, setSecretKeyDraft] = useState("");
	const [serverWebhookUrl, setServerWebhookUrl] = useState<string | null>(null);
	const [configured, setConfigured] = useState(false);
	const [isEnabled, setIsEnabled] = useState<boolean | undefined>(undefined);
	const [probeStatus, setProbeStatus] = useState<"unknown" | "verified" | "failed">("unknown");
	const [hasStoredSecretKey, setHasStoredSecretKey] = useState(false);
	const [secretKeyMasked, setSecretKeyMasked] = useState<string | null>(null);
	const [hasStoredConfirmationCode, setHasStoredConfirmationCode] = useState(false);
	const [confirmationCodeMasked, setConfirmationCodeMasked] = useState<string | null>(null);
	const [tokenMasked, setTokenMasked] = useState<string | null>(null);
	const [settingsError, setSettingsError] = useState<string | null>(null);
	const [isLoadingSettings, setIsLoadingSettings] = useState(false);
	const [isSavingSettings, setIsSavingSettings] = useState(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [testPeerId, setTestPeerId] = useState("");
	const [testMessage, setTestMessage] = useState(
		"Здравствуйте! Это тестовое сообщение от клиники.",
	);
	const [isSending, setIsSending] = useState(false);

	const { secrets } = useClinicSecretVault("messengers");
	const { data: testerOverview } = useConnectionTestersStatus();
	const vkTokenSecret = secrets.find(
		(item) =>
			item.secretKey === VK_GROUP_TOKEN_SECRET_KEY ||
			item.secretKey === "integrations.vk.community_token",
	);
	const hasVaultGroupToken = Boolean(vkTokenSecret);
	const vkTesterOverview =
		testerOverview?.find((item) => item.target === "messenger_vk") ?? null;
	const badgeState = resolveVkConnectionBadgeState({
		configured,
		isEnabled,
		isLoadingSettings,
		hasVerifiedProbe:
			probeStatus === "verified" ||
			(probeStatus === "unknown" &&
				(vkTesterOverview?.lastVerifyOk === true || vkTokenSecret?.lastVerifyOk === true)),
		probeFailed:
			probeStatus === "failed" ||
			(probeStatus === "unknown" &&
				(vkTesterOverview?.lastVerifyOk === false || vkTokenSecret?.lastVerifyOk === false)),
	});

	const loadSettings = useCallback(async (preserveDraft = false) => {
		setIsLoadingSettings(true);
		setSettingsError(null);
		try {
			const settings = await fetchVkBotSettings();
			setConfigured(settings.configured);
			setIsEnabled(settings.configured ? settings.isEnabled : undefined);
			setTokenMasked(settings.tokenMasked);
			setHasStoredSecretKey(settings.hasSecretKey || Boolean(settings.secretKeyMasked));
			setSecretKeyMasked(settings.secretKeyMasked);
			setHasStoredConfirmationCode(
				settings.hasConfirmationCode || Boolean(settings.confirmationCodeMasked),
			);
			setConfirmationCodeMasked(settings.confirmationCodeMasked);
			if (settings.webhookUrl) {
				setServerWebhookUrl(settings.webhookUrl);
			}
			if (settings.groupId) {
				setGroupId((prev) => (preserveDraft ? prev || settings.groupId || "" : settings.groupId || ""));
			}
			if (settings.confirmationCode && settings.configured) {
				setConfirmationCode((prev) =>
					preserveDraft ? prev || settings.confirmationCode || "" : settings.confirmationCode || "",
				);
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось загрузить настройки сообщества ВКонтакте. Нажмите «Повторить».";
			clientLogger.warn("[VkChannelPanel] Failed to load VK bot settings:", err);
			setSettingsError(msg);
		} finally {
			setIsLoadingSettings(false);
		}
	}, []);

	useEffect(() => {
		void loadSettings(true);
	}, [loadSettings]);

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

	const handleSaveCommunity = async () => {
		setSaveError(null);
		const trimmedGroupId = groupId.trim();
		if (!trimmedGroupId) {
			const msg = "Укажите номер или короткое имя сообщества ВКонтакте.";
			setSaveError(msg);
			showToast(msg, "warning");
			return;
		}
		if (!configured && !tokenMasked && !hasVaultGroupToken) {
			const msg =
				"Сначала сохраните ключ доступа сообщества в блоке «Ключ доступа сообщества» ниже.";
			setSaveError(msg);
			showToast(msg, "warning");
			return;
		}
		setIsSavingSettings(true);
		try {
			const result = await connectVkBotCommunity({
				groupId: trimmedGroupId,
				groupToken: "KEEP_EXISTING",
				...(confirmationCode.trim() ? { confirmationCode: confirmationCode.trim() } : {}),
				...(secretKeyDraft.trim() ? { secretKey: secretKeyDraft.trim() } : {}),
				isEnabled: true,
			});
			const nextEnabled = result.isEnabled ?? true;
			setConfigured(true);
			setIsEnabled(nextEnabled);
			setProbeStatus("verified");
			setSecretKeyDraft("");
			if (result.webhookUrl) {
				setServerWebhookUrl(result.webhookUrl);
			}
			if (result.tokenMasked) {
				setTokenMasked(result.tokenMasked);
			}
			if (result.secretKeyMasked) {
				setHasStoredSecretKey(true);
				setSecretKeyMasked(result.secretKeyMasked);
			}
			if (result.confirmationCode) {
				setHasStoredConfirmationCode(true);
				setConfirmationCode(result.confirmationCode);
			}
			showToast(
				nextEnabled
					? result.group?.name
						? `Настройки сообщества «${result.group.name}» сохранены`
						: "Настройки сообщества ВКонтакте сохранены"
					: result.group?.name
						? `Сообщество «${result.group.name}» проверено, но выключено`
						: "Настройки ВКонтакте сохранены, сообщество выключено",
				nextEnabled ? "success" : "info",
			);
			await loadSettings(true);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить настройки сообщества ВКонтакте. Проверьте подключение и повторите.";
			clientLogger.warn("[VkChannelPanel] Failed to save VK community settings:", err);
			setSaveError(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingSettings(false);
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
		<div className="space-y-4 sm:space-y-5 pb-20 sm:pb-4 scroll-mt-24" data-testid="vk-channel-panel">
			<DenteCard padding="md" className="p-3.5 sm:p-5 space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="space-y-1 min-w-0">
						<div className="flex flex-wrap items-center gap-2">
							<Globe className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Сообщество ВКонтакте
							</h4>
							<DenteBadge tone={badgeState.tone} data-testid="vk-connection-status-badge">
								{badgeState.label}
							</DenteBadge>
						</div>
						<p className="text-xs leading-relaxed text-[var(--ink-muted)] m-0">
							Приём обращений пациентов из сообщений сообщества и запись на приём.
						</p>
					</div>
				</div>

				{settingsError ? (
					<DenteStatusBanner
						tone="warning"
						message="Настройки ВКонтакте не загрузились"
						detail={settingsError}
						actionLabel="Повторить"
						onAction={() => void loadSettings(true)}
					/>
				) : null}

				{saveError ? (
					<DenteStatusBanner
						tone="warning"
						message="Параметры сообщества не сохранены"
						detail={saveError}
						actionLabel="Повторить"
						onAction={() => void handleSaveCommunity()}
					/>
				) : null}

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 pt-0.5">
					<label className="block space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Номер или короткое имя сообщества
						</span>
						<DenteInput
							value={groupId}
							placeholder="Например, 123456789"
							data-testid="vk-group-id-input"
							onChange={(e) => setGroupId(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>

					<label className="block space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Строка подтверждения сервера
						</span>
						<DenteInput
							value={confirmationCode}
							placeholder={
								hasStoredConfirmationCode && confirmationCodeMasked
									? `Заменить (${confirmationCodeMasked})`
									: "Например, a1b2c3d4"
							}
							data-testid="vk-confirmation-code-input"
							onChange={(e) => setConfirmationCode(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
						<span className="block text-xs leading-relaxed text-[var(--ink-muted)]">
							Скопируйте строку из настроек сообщества ВКонтакте (раздел отправки событий на сервер).
						</span>
					</label>
				</div>

				<label className="block space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)] block">
						Секретный ключ входящих событий (необязательно)
					</span>
					<DenteInput
						type="password"
						value={secretKeyDraft}
						autoComplete="off"
						placeholder={
							hasStoredSecretKey && secretKeyMasked
								? `Заменить (${secretKeyMasked})`
								: "Не задан"
						}
						data-testid="vk-secret-key-input"
						onChange={(e) => setSecretKeyDraft(e.target.value)}
						className="max-sm:min-h-[44px]"
					/>
					<span className="block text-xs leading-relaxed text-[var(--ink-muted)]">
						{hasStoredSecretKey
							? "Если оставить поле пустым, текущий секретный ключ сохранится."
							: "Если оставить пустым, создадим ключ автоматически при сохранении."}
					</span>
				</label>

				<div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-0.5">
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isSavingSettings}
						onClick={() => void handleSaveCommunity()}
						data-testid="vk-save-community-btn"
						className="w-full sm:w-auto max-sm:min-h-[44px] justify-center shrink-0"
						leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Сохранить настройки</span>
					</DenteButton>
				</div>

				<ClinicSecretVaultInput
					secretKey={VK_GROUP_TOKEN_SECRET_KEY}
					providerGroup="messengers"
					label="Ключ доступа сообщества"
					description="Ключ доступа сообщества для отправки ответов пациентам. Не совпадает со строкой подтверждения сервера."
					placeholder="vk1.a..."
					embedded={true}
					saveButtonVariant="secondary"
					saveButtonLabel="Сохранить ключ"
					updateButtonLabel="Обновить ключ"
					centerSaveButton={true}
					onSaved={() => {
						setProbeStatus("unknown");
						void loadSettings(true);
					}}
				/>

				<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
					<div className="min-w-0 space-y-1">
						<div className="text-xs font-semibold text-[var(--ink)]">
							Адрес для входящих событий сообщества
						</div>
						<div className="text-xs text-[var(--ink)] break-words font-mono leading-relaxed">
							{callbackUrl
								? renderUrlWithCleanBreaks(
										callbackUrl.replace(
											/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
											"•••",
										),
									)
								: "Адрес сформируется после загрузки настроек клиники"}
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0 leading-relaxed">
							Вставьте этот адрес в настройках сообщества ВКонтакте, чтобы принимать сообщения пациентов.
						</p>
					</div>
					{callbackUrl ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleCopyCallback}
							className="max-sm:min-h-[44px] w-full sm:w-auto justify-center shrink-0"
							leftIcon={<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Копировать адрес</span>
						</DenteButton>
					) : null}
				</div>

				<div className="pt-3 border-t border-[var(--line)] space-y-3">
					<div className="text-xs font-semibold text-[var(--ink)]">
						Проверка отправки сообщения
					</div>
					<label className="block space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							ID или ссылка на профиль ВКонтакте
						</span>
						<DenteInput
							value={testPeerId}
							placeholder="Например, 123456789"
							data-testid="vk-test-peer-input"
							onChange={(e) => setTestPeerId(e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>
					<label className="block space-y-1.5">
						<span className="text-xs font-medium text-[var(--ink-muted)] block">
							Текст сообщения
						</span>
						<DenteTextarea
							rows={2}
							value={testMessage}
							data-testid="vk-test-message-input"
							onChange={(e) => setTestMessage(e.target.value)}
						/>
					</label>
					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={() => void handleSendTest()}
							loading={isSending}
							data-testid="vk-send-test-btn"
							className="w-full sm:w-auto max-sm:min-h-[44px] justify-center"
							leftIcon={<Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Проверить отправку</span>
						</DenteButton>
					</div>
				</div>
			</DenteCard>

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_vk"
				title="Проверка подключения ВКонтакте"
				description="Проверяет ключ доступа и отправку сообщений в сообщество."
				buildRequestBody={() => ({ channel: "vk" })}
				onTestSuccess={(result) => setProbeStatus(result.ok ? "verified" : "failed")}
				onTestError={() => setProbeStatus("failed")}
				compact
			/>
		</div>
	);
};
