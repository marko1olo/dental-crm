import { Cable, CheckCircle2, RefreshCw, Save, Send } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
	DenteSwitch,
} from "../../../../components/ui";
import {
	probeMessengerBridgeApi,
	sendViaMessengerBridgeApi,
	type MessengerBridgeProvider,
} from "../../../../services/communicationsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	fetchSavedBotConfigsApi,
	resolveSavedWhatsappConfig,
	saveBotConfigApi,
	upsertSavedWhatsappProviderConfig,
	type SavedBotChannelSummary,
	type SavedBotConfigsMap,
} from "./integrationsApi";

const BRIDGE_PROVIDER_OPTIONS: ReadonlyArray<{
	readonly value: MessengerBridgeProvider;
	readonly label: string;
}> = [
	{ value: "wazzup24", label: "Wazzup24" },
	{ value: "radist", label: "Radist.Online" },
	{ value: "pact", label: "Pact" },
	{ value: "green_api", label: "Green-API" },
];

export const MessengerBridgesSettingsCard: React.FC = () => {
	const [provider, setProvider] = useState<MessengerBridgeProvider>("wazzup24");
	const [probing, setProbing] = useState(false);
	const [probeSummary, setProbeSummary] = useState<string | null>(null);
	const [probeError, setProbeError] = useState<string | null>(null);
	const [lastFailedAction, setLastFailedAction] = useState<"probe" | "send" | null>(null);

	const [recipientDraft, setRecipientDraft] = useState("");
	const [messageDraft, setMessageDraft] = useState("");
	const [sending, setSending] = useState(false);

	const [savedConfigs, setSavedConfigs] = useState<SavedBotConfigsMap | null>(null);
	const [configsLoading, setConfigsLoading] = useState(false);
	const [configsError, setConfigsError] = useState<string | null>(null);

	const [greenApiInstanceId, setGreenApiInstanceId] = useState("");
	const [greenApiToken, setGreenApiToken] = useState("");
	const [greenApiActive, setGreenApiActive] = useState(true);
	const [savingGreenApi, setSavingGreenApi] = useState(false);
	const [greenApiSaveError, setGreenApiSaveError] = useState<string | null>(null);
	const [greenApiSaveNotice, setGreenApiSaveNotice] = useState<string | null>(null);
	const userEditedGreenApiRef = useRef(false);

	const loadSavedConfigs = useCallback(async (signal?: AbortSignal) => {
		setConfigsLoading(true);
		setConfigsError(null);
		try {
			const configs = await fetchSavedBotConfigsApi(signal ? { signal } : undefined);
			if (signal?.aborted) return;
			setSavedConfigs(configs);
			const greenApiCfg = resolveSavedWhatsappConfig(configs, "green_api");
			if (greenApiCfg && !userEditedGreenApiRef.current) {
				if (greenApiCfg.greenApiInstanceId) {
					setGreenApiInstanceId(greenApiCfg.greenApiInstanceId);
				}
				setGreenApiActive(greenApiCfg.isActive);
			}
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[MessengerBridgesSettingsCard] Failed to load saved bot configs", err);
			setSavedConfigs(null);
			setConfigsError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить сохранённые настройки шлюза. Нажмите «Повторить».",
			);
		} finally {
			if (!signal?.aborted) setConfigsLoading(false);
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void loadSavedConfigs(controller.signal);
		return () => controller.abort();
	}, [loadSavedConfigs]);

	const savedGreenApiConfig = configsError
		? null
		: resolveSavedWhatsappConfig(savedConfigs, "green_api");
	const savedCloudApiConfig = configsError
		? null
		: resolveSavedWhatsappConfig(savedConfigs, "cloud_api");
	const isGreenApiStored = savedGreenApiConfig !== null;
	const isGreenApiConnected =
		isGreenApiStored && Boolean(savedGreenApiConfig.isActive && savedGreenApiConfig.hasToken);
	const isCloudApiConnected = Boolean(
		savedCloudApiConfig?.isActive && savedCloudApiConfig?.hasToken,
	);
	const hasOtherPrimaryProvider = savedCloudApiConfig !== null;
	const summaryBadgeLabel =
		isGreenApiConnected && isCloudApiConnected
			? "Оба канала WhatsApp подключены"
			: isGreenApiConnected
				? "Green-API подключён"
				: isCloudApiConnected
					? "Официальный WhatsApp подключён"
					: "Дополнительно";
	const summaryBadgeTone = isGreenApiConnected || isCloudApiConnected ? "success" : "neutral";

	const handleSaveGreenApiConfig = async () => {
		const trimmedInstance = greenApiInstanceId.trim();
		const trimmedToken = greenApiToken.trim();
		setGreenApiSaveError(null);
		setGreenApiSaveNotice(null);

		if (!trimmedInstance) {
			setGreenApiSaveError("Укажите номер инстанса Green-API.");
			return;
		}
		if (!trimmedToken && !(isGreenApiStored && savedGreenApiConfig.hasToken)) {
			setGreenApiSaveError("Введите ключ доступа Green-API для первого подключения.");
			return;
		}

		setSavingGreenApi(true);
		try {
			const res = await saveBotConfigApi({
				channel: "whatsapp",
				botConfigId: "default",
				provider: "green_api",
				greenApiInstanceId: trimmedInstance,
				...(trimmedToken ? { greenApiToken: trimmedToken } : {}),
				isActive: greenApiActive,
			});
			const hasTokenNow =
				Boolean(trimmedToken) ||
				Boolean(res.tokenMasked && res.tokenMasked.trim().length > 0) ||
				Boolean(isGreenApiStored && savedGreenApiConfig.hasToken);
			const savedSummary: SavedBotChannelSummary = {
				isActive: res.isActive,
				hasToken: hasTokenNow,
				provider: "green_api",
				greenApiInstanceId: trimmedInstance,
				isEnabled: res.isActive,
			};
			setSavedConfigs((prev) => upsertSavedWhatsappProviderConfig(prev, savedSummary));
			setGreenApiToken("");
			setConfigsError(null);
			const notice = res.isActive
				? "Настройки Green-API сохранены, канал включён."
				: "Настройки Green-API сохранены, канал выключен.";
			setGreenApiSaveNotice(notice);
			showToast(notice, "success");
		} catch (err: unknown) {
			clientLogger.warn("[MessengerBridgesSettingsCard] Save Green-API config failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось сохранить настройки Green-API. Черновик остался в форме — нажмите «Повторить».";
			setGreenApiSaveError(msg);
			showToast(msg, "error");
		} finally {
			setSavingGreenApi(false);
		}
	};

	const handleProbeBridge = async () => {
		setProbing(true);
		setProbeError(null);
		setLastFailedAction(null);
		try {
			const res = await probeMessengerBridgeApi(provider);
			const ok = res.ok !== false;
			const msg =
				typeof res.humanMessageRu === "string" && res.humanMessageRu.trim()
					? res.humanMessageRu.trim()
					: ok
						? "Соединение со шлюзом подтверждено."
						: "Шлюз не ответил. Проверьте ключ доступа в хранилище.";
			setProbeSummary(msg);
			showToast(msg, ok ? "success" : "warning");
		} catch (err: unknown) {
			clientLogger.warn("[MessengerBridgesSettingsCard] Bridge probe failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить соединение со шлюзом. Повторите попытку.";
			setProbeError(msg);
			setLastFailedAction("probe");
			showToast(msg, "error");
		} finally {
			setProbing(false);
		}
	};

	const handleSendTest = async () => {
		const recipient = recipientDraft.trim();
		const text = messageDraft.trim();
		if (!recipient || !text) {
			showToast("Укажите номер получателя и текст сообщения", "warning");
			return;
		}
		setSending(true);
		setProbeError(null);
		setLastFailedAction(null);
		try {
			await sendViaMessengerBridgeApi(provider, {
				recipient,
				text,
				channel: "whatsapp",
				scope: "service",
			});
			setMessageDraft("");
			showToast("Тестовое сообщение отправлено через выбранный шлюз", "success");
		} catch (err: unknown) {
			clientLogger.warn("[MessengerBridgesSettingsCard] Bridge send failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить сообщение через шлюз. Проверьте настройки и повторите.";
			setProbeError(msg);
			setLastFailedAction("send");
			showToast(msg, "error");
		} finally {
			setSending(false);
		}
	};

	return (
		<DenteCard padding="md">
			<details data-testid="whatsapp-messenger-bridges-section">
				<summary className="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
					<span className="inline-flex items-center gap-2">
						<Cable className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Внешние шлюзы мессенджеров</span>
					</span>
					<DenteBadge tone={summaryBadgeTone} data-testid="messenger-bridge-status-badge">
						{summaryBadgeLabel}
					</DenteBadge>
				</summary>

				<div className="mt-3 flex flex-col gap-3">
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Проверьте соединение с внешним провайдером, сохраните параметры Green-API или отправьте пробное сервисное сообщение пациенту.
					</p>

					{configsError ? (
						<div data-testid="bot-configs-load-error">
							<DenteStatusBanner
								tone="warning"
								message="Не удалось загрузить сохранённые настройки шлюза"
								detail={configsError}
								actionLabel="Повторить"
								onAction={() => void loadSavedConfigs()}
							/>
						</div>
					) : null}

					{probeError ? (
						<DenteStatusBanner
							tone="warning"
							message="Ошибка работы с внешним шлюзом"
							detail={probeError}
							actionLabel="Повторить"
							onAction={() =>
								void (lastFailedAction === "send" ? handleSendTest() : handleProbeBridge())
							}
						/>
					) : null}

					<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
						<div className="flex-1 min-w-0">
							<DenteSelect
								label="Провайдер шлюза"
								ariaLabel="Выберите провайдера мессенджер-шлюза"
								value={provider}
								onChange={(val) => {
									setProvider(val);
									setProbeSummary(null);
								}}
								options={BRIDGE_PROVIDER_OPTIONS.map((o) => ({
									value: o.value,
									label: o.label,
								}))}
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={probing}
							onClick={() => void handleProbeBridge()}
							data-testid="messenger-bridge-probe-btn"
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Проверить шлюз</span>
						</DenteButton>
					</div>

					{probeSummary ? (
						<p className="text-xs font-medium text-[var(--ink)] m-0" data-testid="messenger-bridge-probe-result">
							{probeSummary}
						</p>
					) : null}

					{provider === "green_api" ? (
						<div
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5"
							data-testid="green-api-config-card"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="text-xs font-semibold text-[var(--ink)]">
									Параметры подключения Green-API
								</span>
								<DenteBadge tone={isGreenApiConnected ? "success" : "neutral"}>
									{configsLoading
										? "Загрузка…"
										: configsError
											? "Статус не загружен"
											: isGreenApiConnected
												? "Подключён"
												: isGreenApiStored && savedGreenApiConfig.hasToken
													? "Ключ сохранён, выключен"
													: "Не настроен"}
								</DenteBadge>
							</div>

							{hasOtherPrimaryProvider ? (
								<p className="text-xs text-[var(--ink-muted)] m-0" data-testid="green-api-other-provider-note">
									{isGreenApiStored
										? isCloudApiConnected
											? "Официальный шлюз WhatsApp подключён отдельно и продолжает работать независимо от Green-API."
											: "Официальный шлюз WhatsApp настроен отдельно и хранится независимо от Green-API."
										: "В основном канале WhatsApp сейчас сохранён официальный шлюз. Сохранение параметров ниже запишет настройки Green-API отдельно."}
								</p>
							) : null}

							{greenApiSaveError ? (
								<div data-testid="green-api-save-error">
									<DenteStatusBanner
										tone="warning"
										message="Не удалось сохранить настройки Green-API"
										detail={greenApiSaveError}
										actionLabel="Повторить"
										onAction={() => void handleSaveGreenApiConfig()}
									/>
								</div>
							) : null}

							{greenApiSaveNotice ? (
								<p className="text-xs font-medium text-[var(--ink)] m-0" role="status" data-testid="green-api-save-notice">
									<CheckCircle2 className="w-3.5 h-3.5 inline mr-1 text-[var(--ok-fg,var(--primary))]" aria-hidden="true" />
									{greenApiSaveNotice}
								</p>
							) : null}

							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
								<DenteInput
									label="Номер инстанса Green-API"
									placeholder="Например, 1101234567"
									value={greenApiInstanceId}
									onChange={(e) => {
										userEditedGreenApiRef.current = true;
										setGreenApiInstanceId(e.target.value);
									}}
									data-testid="green-api-instance-id-input"
									className="max-sm:min-h-[44px]"
								/>
								<DenteInput
									type="password"
									label="Ключ доступа Green-API"
									placeholder={
										isGreenApiStored && savedGreenApiConfig.hasToken
											? "Оставьте пустым, чтобы сохранить текущий"
											: "Вставьте ключ доступа"
									}
									value={greenApiToken}
									onChange={(e) => {
										userEditedGreenApiRef.current = true;
										setGreenApiToken(e.target.value);
									}}
									autoComplete="off"
									data-testid="green-api-token-input"
									className="max-sm:min-h-[44px]"
								/>
							</div>

							<div className="flex flex-wrap items-center justify-between gap-2">
								<DenteSwitch
									checked={greenApiActive}
									onCheckedChange={(checked) => {
										userEditedGreenApiRef.current = true;
										setGreenApiActive(checked);
									}}
									ariaLabel="Включить канал Green-API"
									label="Канал активен"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={savingGreenApi}
									onClick={() => void handleSaveGreenApiConfig()}
									data-testid="green-api-save-btn"
									className="max-sm:min-h-[44px]"
									leftIcon={<Save className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
								>
									<span>Сохранить настройки Green-API</span>
								</DenteButton>
							</div>
						</div>
					) : null}

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<DenteInput
								label="Телефон получателя"
								placeholder="+7 999 123-45-67"
								value={recipientDraft}
								onChange={(e) => setRecipientDraft(e.target.value)}
								data-testid="messenger-bridge-recipient-input"
								className="max-sm:min-h-[44px]"
							/>
							<DenteInput
								label="Текст пробного сообщения"
								placeholder="Напоминание о визите"
								value={messageDraft}
								onChange={(e) => setMessageDraft(e.target.value)}
								data-testid="messenger-bridge-message-input"
								className="max-sm:min-h-[44px]"
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={sending}
							onClick={() => void handleSendTest()}
							data-testid="messenger-bridge-send-btn"
							className="max-sm:min-h-[44px]"
							leftIcon={<Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Отправить через шлюз</span>
						</DenteButton>
					</div>
				</div>
			</details>
		</DenteCard>
	);
};
