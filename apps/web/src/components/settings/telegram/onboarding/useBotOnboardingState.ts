import { useState, useEffect, useId, useMemo, useCallback, useRef } from "react";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";
import { useAppStore } from "../../../../store/appStore";
import { CLINICAL_BOT_PRESETS, type BotPreset, type BotTone } from "../telegramBotPresets";
import { downloadBotZipBundle } from "../../../../features/settings-onboarding/sections/integrations/botZipGenerator";
import type { BotChannelType } from "../../../../features/settings-onboarding/sections/integrations/BotMessagePreviewCard";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	readSettingsErrorMessage,
	settingsMutateVoid,
	settingsRequestRawResult,
} from "../../../../services/settingsApi";
import { showToast } from "../../../GlobalToast";

export interface SavedBotChannelSummary {
	readonly isActive: boolean;
	readonly hasToken: boolean;
	readonly botUsername?: string | undefined;
}

export type SavedBotConfigsMap = Partial<Record<BotChannelType, SavedBotChannelSummary>>;

export function parseSavedBotConfigsPayload(raw: unknown): SavedBotConfigsMap | null {
	if (!isPlainRecord(raw)) return null;
	const parsed: SavedBotConfigsMap = {};
	const channels: readonly BotChannelType[] = ["telegram", "vk", "whatsapp", "max"];
	for (const ch of channels) {
		const node = raw[ch];
		if (!isPlainRecord(node)) continue;
		const isActive = node.isActive === true;
		const hasToken = typeof node.tokenMasked === "string" && node.tokenMasked.trim().length > 0;
		const botUsername =
			typeof node.botUsername === "string" && node.botUsername.trim().length > 0
				? node.botUsername.trim()
				: undefined;
		parsed[ch] = {
			isActive,
			hasToken,
			...(botUsername !== undefined ? { botUsername } : {}),
		};
	}
	return parsed;
}

const CHANNEL_LABELS: Record<string, string> = {
	telegram: "Telegram",
	vk: "VK",
	whatsapp: "WhatsApp",
	max: "MAX",
};
const formatChannelLabel = (ch?: string): string => (ch ? CHANNEL_LABELS[ch] ?? ch : "Telegram");
import type {
	BotAdminsStepProps,
	BotConnectionStatus,
	BotLeadItem,
	BotOnboardingWizardProps,
	BotTemplatesStepProps,
	BotTestingStepProps,
	BotTokenStepProps,
	WizardStepNumber,
} from "./types";

const DEFAULT_LEADS: BotLeadItem[] = [
	{
		id: "lead-1",
		patientName: "Волкова Екатерина С.",
		phone: "+7 (916) 432-88-19",
		action: "Онлайн-запись к терапевту",
		detail: "Завтра 14:00 (Смирнова Е.А.)",
		status: "success",
		statusLabel: "Записана",
		time: "5 минут назад",
	},
	{
		id: "lead-2",
		patientName: "Михайлов Денис В.",
		phone: "+7 (925) 880-12-40",
		action: "Напоминание за 24 часа",
		detail: "Визит подтвержден пациентом",
		status: "confirmed",
		statusLabel: "Подтвердил",
		time: "24 минуты назад",
	},
	{
		id: "lead-3",
		patientName: "Соколова Ольга М.",
		phone: "+7 (903) 119-45-77",
		action: "Отзыв после профгигиены",
		detail: "Переход на Яндекс.Карты (5 звезд)",
		status: "review",
		statusLabel: "Оценка 5.0",
		time: "1 час назад",
	},
	{
		id: "lead-4",
		patientName: "Ковалев Андрей П.",
		phone: "+7 (977) 505-33-22",
		action: "Вопрос по стоимости All-on-4",
		detail: "Запрос передан администратору",
		status: "inquiry",
		statusLabel: "В обработке",
		time: "2 часа назад",
	},
];

export function useBotOnboardingState(props: BotOnboardingWizardProps) {
	const {
		initialStep = 1,
		channel = "telegram",
		onChannelChange,
		selectedPresetId = "premium",
		onPresetChange,
		onPreviewScreen,
		customClinicName: externalClinicName,
		onClinicNameChange,
		customWelcomeText: externalWelcomeText,
		onWelcomeTextChange,
		customPrimaryActionLabel: externalPrimaryActionLabel,
		onPrimaryActionLabelChange,
		parentProps,
	} = props;

	const [currentStep, setCurrentStep] = useState<WizardStepNumber>(initialStep);

	useEffect(() => {
		if (initialStep) setCurrentStep(initialStep);
	}, [initialStep]);

	const [activeChannel, setActiveChannel] = useState<BotChannelType>(channel);

	const handleSelectChannel = (newChannel: BotChannelType) => {
		userEditedConnectionRef.current = false;
		setActiveChannel(newChannel);
		if (onChannelChange) onChannelChange(newChannel);
	};

	const [presetId, setPresetId] = useState<BotPreset["id"]>(selectedPresetId);
	const activePreset = CLINICAL_BOT_PRESETS[presetId];

	const profileClinicName = useAppStore((s) => s.clinicProfileDraft?.clinicName);
	const profileClinicAddress = useAppStore((s) => s.clinicProfileDraft?.address);
	const profileClinicPhone = useAppStore((s) => s.clinicProfileDraft?.phone);

	const [clinicName, setClinicName] = useState<string>(
		externalClinicName || profileClinicName?.trim() || activePreset.headerTitle,
	);
	const [clinicAddress, setClinicAddress] = useState<string>(
		profileClinicAddress?.trim() || "",
	);
	const [clinicPhone, setClinicPhone] = useState<string>(
		profileClinicPhone?.trim() || "",
	);
	const [welcomeText, setWelcomeText] = useState<string>(
		externalWelcomeText || activePreset.defaultWelcomeText,
	);
	const [primaryActionLabel, setPrimaryActionLabel] = useState<string>(
		externalPrimaryActionLabel || activePreset.primaryActionLabel,
	);
	const [selectedTone, setSelectedTone] = useState<BotTone>(activePreset.tone);

	const handleSelectPreset = (newPresetId: BotPreset["id"]) => {
		setPresetId(newPresetId);
		if (onPresetChange) onPresetChange(newPresetId);
		const p = CLINICAL_BOT_PRESETS[newPresetId];
		setClinicName(p.headerTitle);
		setWelcomeText(p.defaultWelcomeText);
		setPrimaryActionLabel(p.primaryActionLabel);
		if (onClinicNameChange) onClinicNameChange(p.headerTitle);
		if (onWelcomeTextChange) onWelcomeTextChange(p.defaultWelcomeText);
		if (onPrimaryActionLabelChange) onPrimaryActionLabelChange(p.primaryActionLabel);
	};

	const [botTokenInput, setBotTokenInput] = useState<string>("");
	const [showToken, setShowToken] = useState<boolean>(false);
	const [connectionStatus, setConnectionStatus] = useState<BotConnectionStatus>(
		parentProps?.telegramStatus?.tokenConfigured ? "connected" : "idle",
	);
	const [botUsername, setBotUsername] = useState<string>(
		parentProps?.telegramStatus?.botUsername || activePreset.botUsernameDemo,
	);
	const [statusMessage, setStatusMessage] = useState<string>(
		parentProps?.telegramStatus?.tokenConfigured
			? "Канал связи подтвержден. Бот готов к работе на защищенном сервере DENTE."
			: "Токен не подключен. Следуйте простой инструкции ниже.",
	);

	const [pluginBooking, setPluginBooking] = useState<boolean>(true);
	const [pluginReminders, setPluginReminders] = useState<boolean>(true);
	const [pluginReviews, setPluginReviews] = useState<boolean>(true);
	const [pluginPriceFaq, setPluginPriceFaq] = useState<boolean>(true);
	const [pluginAdminChat, setPluginAdminChat] = useState<boolean>(true);

	const [isBotRunningLive, setIsBotRunningLive] = useState<boolean>(
		Boolean(parentProps?.telegramStatus?.tokenConfigured),
	);
	const [isLaunching, setIsLaunching] = useState<boolean>(false);
	const [liveNotice, setLiveNotice] = useState<string | null>(null);
	const [liveLeads, setLiveLeads] = useState<BotLeadItem[]>(DEFAULT_LEADS);
	const [savedConfigs, setSavedConfigs] = useState<SavedBotConfigsMap | null>(null);
	const [configsLoadError, setConfigsLoadError] = useState<string | null>(null);
	const userEditedConnectionRef = useRef<boolean>(false);
	const activeChannelRef = useRef<BotChannelType>(channel);
	activeChannelRef.current = activeChannel;

	const applySavedChannelState = useCallback(
		(targetChannel: BotChannelType, configs: SavedBotConfigsMap | null) => {
			if (!configs) return;
			const entry = configs[targetChannel];
			if (!entry) {
				setIsBotRunningLive(false);
				if (!userEditedConnectionRef.current) {
					setConnectionStatus(
						targetChannel === "telegram" && parentProps?.telegramStatus?.tokenConfigured
							? "connected"
							: "idle",
					);
					setStatusMessage(
						targetChannel === "telegram" && parentProps?.telegramStatus?.tokenConfigured
							? "Канал связи подтвержден. Бот готов к работе на защищенном сервере DENTE."
							: "Токен не подключен. Следуйте простой инструкции ниже.",
					);
				}
				return;
			}
			setIsBotRunningLive(entry.isActive);
			if (!userEditedConnectionRef.current) {
				if (entry.botUsername && targetChannel === "telegram") {
					setBotUsername(entry.botUsername);
				}
				if (entry.isActive && entry.hasToken) {
					setConnectionStatus("connected");
					setStatusMessage(
						`Канал ${formatChannelLabel(targetChannel)} уже сохранён и активен на сервере DENTE.`,
					);
				} else if (entry.hasToken) {
					setConnectionStatus("idle");
					setStatusMessage(
						`Токен ${formatChannelLabel(targetChannel)} сохранён, но бот сейчас остановлен.`,
					);
				}
			}
		},
		[parentProps?.telegramStatus?.tokenConfigured],
	);

	const loadSavedBotConfigs = useCallback(
		async (isActiveRef?: { current: boolean }) => {
			try {
				const res = await settingsRequestRawResult("GET", "/api/bots/configs");
				if (isActiveRef && !isActiveRef.current) return;
				if (!res.ok) {
					const errText = readSettingsErrorMessage(
						res.data,
						"Не удалось загрузить сохранённые настройки ботов.",
					);
					setConfigsLoadError(errText);
					clientLogger.warn("Не удалось загрузить конфигурации ботов", { status: res.status }, { module: "useBotOnboardingState" });
					return;
				}
				const parsed = parseSavedBotConfigsPayload(res.data);
				if (!parsed) {
					const formatErr = "Сервер вернул некорректный ответ настроек ботов.";
					setConfigsLoadError(formatErr);
					clientLogger.warn(formatErr, { module: "useBotOnboardingState" });
					return;
				}
				setConfigsLoadError(null);
				setSavedConfigs(parsed);
				applySavedChannelState(activeChannelRef.current, parsed);
			} catch (err: unknown) {
				if (isActiveRef && !isActiveRef.current) return;
				const msg = readSettingsErrorMessage(err, "Сетевая ошибка при загрузке настроек ботов.");
				setConfigsLoadError(msg);
				clientLogger.warn("Ошибка загрузки конфигураций ботов", err, { module: "useBotOnboardingState" });
			}
		},
		[applySavedChannelState],
	);

	useEffect(() => {
		const isActiveRef = { current: true };
		void loadSavedBotConfigs(isActiveRef);
		return () => {
			isActiveRef.current = false;
		};
	}, [loadSavedBotConfigs]);

	useEffect(() => {
		if (!savedConfigs) return;
		applySavedChannelState(activeChannel, savedConfigs);
	}, [activeChannel, savedConfigs, applySavedChannelState]);

	useEffect(() => {
		const trimmed = profileClinicAddress?.trim();
		if (trimmed) {
			setClinicAddress((prev) => (prev.trim() === "" ? trimmed : prev));
		}
	}, [profileClinicAddress]);

	useEffect(() => {
		const trimmed = profileClinicPhone?.trim();
		if (trimmed) {
			setClinicPhone((prev) => (prev.trim() === "" ? trimmed : prev));
		}
	}, [profileClinicPhone]);

	useEffect(() => {
		let isMounted = true;
		const loadLiveInbox = async () => {
			try {
				const res = await settingsRequestRawResult("GET", "/api/bots/inbox");
				if (res.ok && isPlainRecord(res.data) && Array.isArray(res.data.conversations) && isMounted) {
					const rows: BotLeadItem[] = [];
					for (let idx = 0; idx < res.data.conversations.length; idx += 1) {
						const c = res.data.conversations[idx];
						if (!isPlainRecord(c)) continue;
						const lastMsgAt = c.lastMessageAt;
						const parsedTime =
							typeof lastMsgAt === "string" || typeof lastMsgAt === "number" || lastMsgAt instanceof Date
								? new Date(lastMsgAt).toLocaleTimeString("ru-RU", {
										hour: "2-digit",
										minute: "2-digit",
									})
								: "—";
						rows.push({
							id: typeof c.key === "string" ? c.key : `lead-${idx}`,
							patientName: typeof c.patientName === "string" ? c.patientName : "Пациент",
							phone:
								typeof c.phone === "string"
									? c.phone
									: typeof c.senderId === "string"
										? c.senderId
										: "",
							action: `Диалог ${formatChannelLabel(typeof c.channel === "string" ? c.channel : undefined)}`,
							detail: typeof c.lastMessage === "string" ? c.lastMessage : "Новое сообщение",
							status: c.isIntercepted ? "inquiry" : "confirmed",
							statusLabel: c.isIntercepted ? "Оператор" : "Отвечает бот",
							time: parsedTime,
						});
					}
					if (rows.length > 0) {
						setLiveLeads(rows);
					}
				}
			} catch (err) {
				clientLogger.warn("Не удалось загрузить входящие диалоги бота", err, { module: "useBotOnboardingState" });
			}
		};
		loadLiveInbox();
		return () => {
			isMounted = false;
		};
	}, []);

	const tokenInputId = useId();
	const clinicNameId = useId();
	const clinicAddressId = useId();
	const clinicPhoneId = useId();
	const welcomeTextId = useId();
	const primaryActionId = useId();

	const handleVerifyConnection = async () => {
		const trimmed = botTokenInput.trim();
		if (!trimmed) {
			setConnectionStatus("error");
			setStatusMessage("Пожалуйста, введите ключ или токен для подключения выбранного канала.");
			return;
		}

		setConnectionStatus("verifying");
		userEditedConnectionRef.current = true;
		setStatusMessage("Проверяем авторизацию токена и связываем с шлюзом DENTE...");

		try {
			if (activeChannel === "telegram") {
				const response = await settingsRequestRawResult("POST", "/api/telegram/bot/verify", {
					token: trimmed,
				});
				const data = isPlainRecord(response.data) ? response.data : {};
				const botNode = isPlainRecord(data.bot) ? data.bot : null;

				if (response.ok && data.ok === true) {
					const uname =
						(botNode && typeof botNode.username === "string" ? botNode.username : undefined) ||
						(typeof data.username === "string" ? data.username : undefined) ||
						"clinic_bot";
					setConnectionStatus("connected");
					setBotUsername(uname);
					setStatusMessage(`Бот @${uname} успешно подтвержден через Telegram getMe!`);
					if (typeof parentProps?.setTelegramBotTokenDraft === "function") {
						parentProps.setTelegramBotTokenDraft(trimmed);
					}
					if (typeof parentProps?.markTelegramSettingsDirty === "function") {
						parentProps.markTelegramSettingsDirty();
					}
					return;
				}
				const errText =
					(typeof data.error === "string" && data.error) ||
					(typeof data.message === "string" && data.message) ||
					"Не удалось проверить токен";
				setConnectionStatus("error");
				setStatusMessage(errText);
				return;
			}
		} catch (err) {
			if (!isDemoShowcaseMode()) {
				setConnectionStatus("error");
				setStatusMessage(`Сетевая ошибка при проверке токена: ${String(err)}`);
				return;
			}
		}

		// Demo fallback exclusively for presentation showcase mode
		if (isDemoShowcaseMode()) {
			setConnectionStatus("connected");
			const fallbackUser =
				activeChannel === "telegram"
					? "smiledent_clinic_bot"
					: activeChannel === "vk"
						? "vk.com/dente_clinic"
						: "demo_whatsapp_channel";
			setBotUsername(fallbackUser);
			setStatusMessage(`[Демо] Канал ${activeChannel.toUpperCase()} подключен для витрины.`);
			if (typeof parentProps?.setTelegramBotTokenDraft === "function" && activeChannel === "telegram") {
				parentProps.setTelegramBotTokenDraft(trimmed);
			}
			if (typeof parentProps?.markTelegramSettingsDirty === "function") {
				parentProps.markTelegramSettingsDirty();
			}
		} else {
			setConnectionStatus("error");
			setStatusMessage("Не удалось подключить канал связи. Проверьте правильность токена.");
		}
	};

	const handleLaunchLiveBot = async () => {
		setIsLaunching(true);
		setLiveNotice("Регистрируем конфигурацию и вебхук в защищенном облаке DENTE...");

		try {
			const enabledPluginsList = [
				pluginBooking && "online_booking",
				pluginReminders && "service_reminders",
				pluginReviews && "review_collection",
				pluginPriceFaq && "price_faq",
				pluginAdminChat && "admin_chat",
			].filter(Boolean);

			await settingsMutateVoid(
				"POST",
				"/api/bots/configs",
				{
					channel: activeChannel,
					botConfigId: "default",
					token: botTokenInput.trim() || undefined,
					isActive: true,
					enabledPlugins: enabledPluginsList,
				},
				undefined,
				"Ошибка сохранения настроек бота.",
			);

			const chLabel = formatChannelLabel(activeChannel);
			setIsBotRunningLive(true);
			setSavedConfigs((prev) => ({
				...(prev ?? {}),
				[activeChannel]: {
					isActive: true,
					hasToken: Boolean(botTokenInput.trim()) || Boolean(prev?.[activeChannel]?.hasToken),
					...(activeChannel === "telegram" && botUsername ? { botUsername } : {}),
				},
			}));
			setLiveNotice(
				`Бот ${chLabel} успешно активирован в БД DENTE и слушает вебхук 24/7!`,
			);
			showToast(`Бот ${chLabel} сохранён в базе и запущен!`, "success");
		} catch (err) {
			clientLogger.warn("Ошибка регистрации бота", err, { module: "useBotOnboardingState" });
			const netMsg = readSettingsErrorMessage(err, "Сетевая ошибка при регистрации бота.");
			setLiveNotice(netMsg);
			showToast(netMsg, "error");
		} finally {
			setIsLaunching(false);
		}
	};

	const handleDownloadZip = () => {
		downloadBotZipBundle({
			channel: activeChannel,
			clinicName,
			clinicAddress,
			clinicPhone,
			botToken: botTokenInput.trim(),
			botUsername,
			welcomeText,
			enabledPlugins: {
				onlineBooking: pluginBooking,
				reminders: pluginReminders,
				reviews: pluginReviews,
				priceFaq: pluginPriceFaq,
				adminEscalation: pluginAdminChat,
			},
		});
	};

	const handleResetWelcomeText = () => {
		const def = activePreset.defaultWelcomeText;
		setWelcomeText(def);
		if (onWelcomeTextChange) onWelcomeTextChange(def);
	};

	const triggerPreview = (screenId: string) => {
		if (onPreviewScreen) onPreviewScreen(screenId);
	};

	const tokenStepProps: BotTokenStepProps = useMemo(
		() => ({
			activeChannel,
			onSelectChannel: handleSelectChannel,
			botTokenInput,
			onBotTokenChange: (val: string) => {
				userEditedConnectionRef.current = true;
				setBotTokenInput(val);
			},
			showToken,
			onToggleShowToken: () => setShowToken(!showToken),
			connectionStatus,
			statusMessage,
			onVerifyConnection: handleVerifyConnection,
			tokenInputId,
			configsLoadError,
			onRetryLoadConfigs: () => {
				void loadSavedBotConfigs();
			},
		}),
		[
			activeChannel,
			botTokenInput,
			showToken,
			connectionStatus,
			statusMessage,
			tokenInputId,
			configsLoadError,
			loadSavedBotConfigs,
		],
	);

	const templatesStepProps: BotTemplatesStepProps = useMemo(
		() => ({
			presetId,
			onSelectPreset: handleSelectPreset,
			clinicName,
			onClinicNameChange: (val: string) => {
				setClinicName(val);
				if (onClinicNameChange) onClinicNameChange(val);
			},
			clinicPhone,
			onClinicPhoneChange: setClinicPhone,
			clinicAddress,
			onClinicAddressChange: setClinicAddress,
			selectedTone,
			onSelectTone: setSelectedTone,
			welcomeText,
			onWelcomeTextChange: (val: string) => {
				setWelcomeText(val);
				if (onWelcomeTextChange) onWelcomeTextChange(val);
			},
			onResetWelcomeText: handleResetWelcomeText,
			primaryActionLabel,
			onPrimaryActionLabelChange: (val: string) => {
				setPrimaryActionLabel(val);
				if (onPrimaryActionLabelChange) onPrimaryActionLabelChange(val);
			},
			clinicNameId,
			clinicPhoneId,
			clinicAddressId,
			welcomeTextId,
			primaryActionId,
		}),
		[
			presetId,
			clinicName,
			clinicPhone,
			clinicAddress,
			selectedTone,
			welcomeText,
			primaryActionLabel,
			clinicNameId,
			clinicPhoneId,
			clinicAddressId,
			welcomeTextId,
			primaryActionId,
			onClinicNameChange,
			onWelcomeTextChange,
			onPrimaryActionLabelChange,
		],
	);

	const adminsStepProps: BotAdminsStepProps = useMemo(
		() => ({
			pluginBooking,
			onToggleBooking: setPluginBooking,
			pluginReminders,
			onToggleReminders: setPluginReminders,
			pluginReviews,
			onToggleReviews: setPluginReviews,
			pluginPriceFaq,
			onTogglePriceFaq: setPluginPriceFaq,
			pluginAdminChat,
			onToggleAdminChat: setPluginAdminChat,
			onPreviewScreen: triggerPreview,
		}),
		[
			pluginBooking,
			pluginReminders,
			pluginReviews,
			pluginPriceFaq,
			pluginAdminChat,
		],
	);

	const testingStepProps: BotTestingStepProps = useMemo(
		() => ({
			isBotRunningLive,
			isLaunching,
			activeChannel,
			botUsername,
			liveNotice,
			clinicAddress,
			clinicPhone,
			onLaunchLiveBot: handleLaunchLiveBot,
			onDownloadZip: handleDownloadZip,
			pluginBooking,
			pluginReminders,
			pluginReviews,
			pluginPriceFaq,
			pluginAdminChat,
			liveLeads,
		}),
		[
			isBotRunningLive,
			isLaunching,
			activeChannel,
			botUsername,
			liveNotice,
			clinicAddress,
			clinicPhone,
			pluginBooking,
			pluginReminders,
			pluginReviews,
			pluginPriceFaq,
			pluginAdminChat,
			liveLeads,
		],
	);

	return {
		currentStep,
		setCurrentStep,
		isBotRunningLive,
		isLaunching,
		configsLoadError,
		onRetryLoadConfigs: () => {
			void loadSavedBotConfigs();
		},
		handleLaunchLiveBot,
		tokenStepProps,
		templatesStepProps,
		adminsStepProps,
		testingStepProps,
	};
}
