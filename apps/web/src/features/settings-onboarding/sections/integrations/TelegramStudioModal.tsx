import { AlertTriangle, BookOpen, Check, Download, Layers, RefreshCw, Sparkles } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { useAppStore } from "../../../../store/appStore";
import {
	DenteBadge,
	DenteButton,
	DenteInput,
	DenteSegmented,
	DenteStatusBanner,
	DenteTextarea,
	ResponsiveModalSurface,
} from "../../../../components/ui";
import { exportBotSourceZipStreamApi } from "../../../../services/communicationsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	applyTelegramBotPresetApi,
	fetchTelegramBotPresetByIdApi,
	fetchTelegramBotPresetsApi,
	fetchTelegramOnboardingGuideApi,
} from "../../../../services/telegramApi";
import { BotMessagePreviewCard, type BotChannelType } from "./BotMessagePreviewCard";
import { CLINICAL_BOT_PRESETS, type BotPresetId } from "./botPresets";
import { downloadBotZipBundle } from "./botZipGenerator";

export interface TelegramStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialChannel?: BotChannelType | undefined;
	readonly defaultClinicName?: string | undefined;
	readonly defaultClinicAddress?: string | undefined;
	readonly defaultClinicPhone?: string | undefined;
	readonly serverWebhookUrl?: string | undefined;
}

export const TelegramStudioModal: React.FC<TelegramStudioModalProps> = ({
	isOpen,
	onClose,
	initialChannel = "telegram",
	defaultClinicName = "",
	defaultClinicAddress = "",
	defaultClinicPhone = "",
	serverWebhookUrl,
}) => {
	const profileClinicName = useAppStore((s) => s.clinicProfileDraft?.clinicName);
	const profileClinicAddress = useAppStore((s) => s.clinicProfileDraft?.address);
	const profileClinicPhone = useAppStore((s) => s.clinicProfileDraft?.phone);

	const [channel, setChannel] = useState<BotChannelType>(initialChannel);
	const [presetId, setPresetId] = useState<BotPresetId>("standard_clinic");
	const [clinicName, setClinicName] = useState(
		() =>
			defaultClinicName.trim() ||
			profileClinicName?.trim() ||
			useAppStore.getState().clinicProfileDraft?.clinicName?.trim() ||
			"",
	);
	const [clinicAddress, setClinicAddress] = useState(
		() =>
			defaultClinicAddress.trim() ||
			profileClinicAddress?.trim() ||
			useAppStore.getState().clinicProfileDraft?.address?.trim() ||
			"",
	);
	const [clinicPhone, setClinicPhone] = useState(
		() =>
			defaultClinicPhone.trim() ||
			profileClinicPhone?.trim() ||
			useAppStore.getState().clinicProfileDraft?.phone?.trim() ||
			"",
	);
	const userEditedClinicNameRef = useRef(false);
	const userEditedClinicAddressRef = useRef(false);
	const userEditedClinicPhoneRef = useRef(false);
	const [botUsername, setBotUsername] = useState("");
	const [welcomeText, setWelcomeText] = useState(
		CLINICAL_BOT_PRESETS.standard_clinic.welcomeText,
	);
	const [onlineBooking, setOnlineBooking] = useState(true);
	const [reminders, setReminders] = useState(true);
	const [reviews, setReviews] = useState(true);
	const [serverPresets, setServerPresets] = useState<readonly Record<string, unknown>[]>([]);
	const [presetsError, setPresetsError] = useState<string | null>(null);
	const [guideMarkdown, setGuideMarkdown] = useState<string>("");
	const [guideLoading, setGuideLoading] = useState(false);
	const [guideError, setGuideError] = useState<string | null>(null);
	const [applyTokenDraft, setApplyTokenDraft] = useState("");
	const [isApplyingPreset, setIsApplyingPreset] = useState(false);
	const [isExportingZip, setIsExportingZip] = useState(false);

	useEffect(() => {
		const trimmed = profileClinicName?.trim();
		if (trimmed && !userEditedClinicNameRef.current) {
			setClinicName((prev) => (prev.trim() === "" ? trimmed : prev));
		}
	}, [profileClinicName]);

	useEffect(() => {
		const trimmed = profileClinicAddress?.trim();
		if (trimmed && !userEditedClinicAddressRef.current) {
			setClinicAddress((prev) => (prev.trim() === "" ? trimmed : prev));
		}
	}, [profileClinicAddress]);

	useEffect(() => {
		const trimmed = profileClinicPhone?.trim();
		if (trimmed && !userEditedClinicPhoneRef.current) {
			setClinicPhone((prev) => (prev.trim() === "" ? trimmed : prev));
		}
	}, [profileClinicPhone]);

	const missingContactFields: string[] = [];
	if (!clinicAddress.trim()) missingContactFields.push("адрес");
	if (!clinicPhone.trim()) missingContactFields.push("телефон");

	const activePreset = CLINICAL_BOT_PRESETS[presetId];

	const loadServerPresets = useCallback(async (signal?: AbortSignal) => {
		setPresetsError(null);
		try {
			const presets = await fetchTelegramBotPresetsApi(signal ? { signal } : undefined);
			if (signal?.aborted) return;
			setServerPresets(presets);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[TelegramStudioModal] Failed to load server bot presets", err);
			setPresetsError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить серверные сценарии бота.",
			);
		}
	}, []);

	const loadOnboardingGuide = useCallback(async (targetPresetId: string, signal?: AbortSignal) => {
		setGuideLoading(true);
		setGuideError(null);
		try {
			const guide = await fetchTelegramOnboardingGuideApi(
				targetPresetId,
				signal ? { signal } : undefined,
			);
			if (signal?.aborted) return;
			setGuideMarkdown(guide.guideMarkdown);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[TelegramStudioModal] Failed to load onboarding guide", err);
			setGuideError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить инструкцию подключения.",
			);
		} finally {
			if (!signal?.aborted) setGuideLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!isOpen || channel !== "telegram") return;
		const controller = new AbortController();
		void loadServerPresets(controller.signal);
		void loadOnboardingGuide(activePreset.backendPresetId, controller.signal);
		return () => controller.abort();
	}, [isOpen, channel, activePreset.backendPresetId, loadServerPresets, loadOnboardingGuide]);

	const handleSelectPreset = (nextId: string) => {
		if (
			nextId === "solo_doctor" ||
			nextId === "standard_clinic" ||
			nextId === "premium" ||
			nextId === "family" ||
			nextId === "orthodontics"
		) {
			const nextPreset = CLINICAL_BOT_PRESETS[nextId];
			setPresetId(nextId);
			setWelcomeText(nextPreset.welcomeText);
			if (channel === "telegram") {
				void fetchTelegramBotPresetByIdApi(nextPreset.backendPresetId)
					.then((detail) => {
						const serverWelcome =
							typeof detail.welcomeMessage === "string"
								? detail.welcomeMessage
								: typeof detail.defaultWelcomeText === "string"
									? detail.defaultWelcomeText
									: null;
						if (serverWelcome && serverWelcome.trim()) {
							setWelcomeText(serverWelcome);
						}
					})
					.catch((err: unknown) => {
						clientLogger.warn("[TelegramStudioModal] Failed to load preset details", err);
					});
			}
		}
	};

	const handleApplyPresetToBot = async () => {
		const trimmedToken = applyTokenDraft.trim();
		if (!trimmedToken) {
			showToast("Укажите токен Telegram-бота от @BotFather, чтобы применить сценарий", "warning");
			return;
		}
		setIsApplyingPreset(true);
		try {
			await applyTelegramBotPresetApi({
				presetId: activePreset.backendPresetId,
				botToken: trimmedToken,
				...(serverWebhookUrl ? { webhookUrl: serverWebhookUrl } : {}),
			});
			setApplyTokenDraft("");
			showToast(`Сценарий «${activePreset.title}» применён к боту`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramStudioModal] Apply preset failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось применить сценарий к боту. Проверьте токен и повторите.",
				"error",
			);
		} finally {
			setIsApplyingPreset(false);
		}
	};

	const handleExportBundle = async () => {
		setIsExportingZip(true);
		try {
			const exported = await exportBotSourceZipStreamApi(channel);
			const blob = await exported.response.blob();
			if (typeof URL !== "undefined" && typeof document !== "undefined") {
				const objectUrl = URL.createObjectURL(blob);
				try {
					const link = document.createElement("a");
					link.href = objectUrl;
					link.download = exported.filename || `dente-${channel}-bot.zip`;
					document.body.appendChild(link);
					link.click();
					document.body.removeChild(link);
				} finally {
					URL.revokeObjectURL(objectUrl);
				}
			}
			showToast("Серверный архив бота сохранён", "success");
		} catch (err: unknown) {
			clientLogger.warn(
				"[TelegramStudioModal] Server bot ZIP export failed, falling back to local bundle",
				err,
			);
			downloadBotZipBundle({
				channel,
				clinicName,
				clinicAddress,
				clinicPhone,
				botToken: "",
				botUsername,
				welcomeText,
				enabledPlugins: {
					onlineBooking,
					reminders,
					reviews,
					priceFaq: true,
					adminEscalation: true,
				},
				serverWebhookUrl,
			});
			showToast("Локальный архив конфигурации бота сохранён", "info");
		} finally {
			setIsExportingZip(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Настройка сценариев и внешнего вида бота"
			subtitle="Выберите канал, готовый сценарий диалога и проверьте предпросмотр сообщений."
			size="xl"
			testId="bot-studio-modal"
			primaryAction={{
				label: "Готово",
				onClick: onClose,
			}}
			headerActions={
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={isExportingZip}
					onClick={() => void handleExportBundle()}
					data-testid="bot-studio-export-zip-btn"
					className="max-sm:min-h-[44px]"
					leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					<span>Выгрузить архив бота</span>
				</DenteButton>
			}
		>
			<div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
				<div className="space-y-4 bot-modal-wizard-col">
					<div className="space-y-1.5">
						<span className="text-xs font-semibold text-[var(--ink-muted)]">
							Канал связи
						</span>
						<DenteSegmented
							ariaLabel="Выбор канала связи"
							value={channel}
							onChange={(val) => {
								if (
									val === "telegram" ||
									val === "whatsapp" ||
									val === "vk" ||
									val === "max"
								) {
									setChannel(val);
								}
							}}
							options={[
								{ value: "telegram", label: "Telegram" },
								{ value: "whatsapp", label: "WhatsApp" },
								{ value: "vk", label: "ВКонтакте" },
								{ value: "max", label: "MAX" },
							]}
						/>
					</div>

					<div className="space-y-1.5">
						<div className="flex items-center justify-between gap-2">
							<span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-muted)]">
								<Layers className="w-3.5 h-3.5" aria-hidden="true" />
								<span>Сценарий клиники</span>
							</span>
							{channel === "telegram" && serverPresets.length > 0 ? (
								<DenteBadge tone="neutral">
									Доступно на сервере: {serverPresets.length}
								</DenteBadge>
							) : null}
						</div>
						{presetsError ? (
							<DenteStatusBanner
								tone="warning"
								message={presetsError}
								actionLabel="Повторить"
								onAction={() => void loadServerPresets()}
							/>
						) : null}
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							{Object.values(CLINICAL_BOT_PRESETS).map((item) => {
								const selected = item.id === presetId;
								return (
									<DenteButton
										key={item.id}
										type="button"
										variant="secondary"
										multiline={true}
										onClick={() => handleSelectPreset(item.id)}
										className={[
											"h-auto min-h-[44px] w-full p-2.5 rounded-xl text-left flex-col items-start",
											selected
												? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
												: "bg-[var(--paper)]",
										].join(" ")}
									>
										<span className="block text-xs font-semibold text-[var(--ink)]">
											{item.title}
										</span>
										<span className="block text-[11px] font-normal text-[var(--ink-muted)] mt-0.5">
											{item.subtitle}
										</span>
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Название клиники в боте
							</span>
							<DenteInput
								value={clinicName}
								placeholder="Название вашей клиники"
								onChange={(e) => {
									userEditedClinicNameRef.current = true;
									setClinicName(e.target.value);
								}}
								data-testid="bot-studio-clinic-name-input"
							/>
						</label>
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Имя бота (@username)
							</span>
							<DenteInput
								value={botUsername}
								placeholder="my_clinic_bot"
								onChange={(e) => setBotUsername(e.target.value)}
							/>
						</label>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Телефон клиники
							</span>
							<DenteInput
								type="tel"
								value={clinicPhone}
								placeholder="+7 (___) ___-__-__"
								onChange={(e) => {
									userEditedClinicPhoneRef.current = true;
									setClinicPhone(e.target.value);
								}}
								data-testid="bot-studio-clinic-phone-input"
							/>
						</label>
						<label className="block space-y-1">
							<span className="text-xs font-medium text-[var(--ink-muted)]">
								Адрес клиники
							</span>
							<DenteInput
								value={clinicAddress}
								placeholder="г. ..., ул. ..., д. ..."
								onChange={(e) => {
									userEditedClinicAddressRef.current = true;
									setClinicAddress(e.target.value);
								}}
								data-testid="bot-studio-clinic-address-input"
							/>
						</label>
					</div>

					{missingContactFields.length > 0 ? (
						<div
							className="flex items-start gap-2 rounded-xl border border-[var(--warn-border)] bg-[var(--warn-bg)] px-3 py-2.5 text-xs text-[var(--ink)]"
							role="status"
							data-testid="bot-export-missing-contacts-warning"
						>
							<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
							<span>
								Перед выгрузкой архива не заполнены {missingContactFields.join(" и ")} клиники —
								укажите их выше или в профиле клиники, иначе эти поля в файле настроек останутся пустыми.
							</span>
						</div>
					) : null}

					<label className="block space-y-1">
						<span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-muted)]">
							<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Текст приветствия пациента</span>
						</span>
						<DenteTextarea
							rows={3}
							value={welcomeText}
							onChange={(e) => setWelcomeText(e.target.value)}
						/>
					</label>

					<div className="flex flex-wrap gap-2">
						{[
							{ key: "booking", label: "Онлайн-запись", active: onlineBooking, toggle: () => setOnlineBooking((v) => !v) },
							{ key: "reminders", label: "Напоминания о визите", active: reminders, toggle: () => setReminders((v) => !v) },
							{ key: "reviews", label: "Сбор отзывов", active: reviews, toggle: () => setReviews((v) => !v) },
						].map((opt) => (
							<DenteButton
								key={opt.key}
								type="button"
								size="sm"
								variant="secondary"
								onClick={opt.toggle}
								className={
									opt.active
										? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
										: ""
								}
								leftIcon={opt.active ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : undefined}
							>
								<span>{opt.label}</span>
							</DenteButton>
						))}
					</div>

					{channel === "telegram" ? (
						<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
							<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
								<div className="flex-1 min-w-0">
									<DenteInput
										type="password"
										label="Применить сценарий к действующему боту"
										placeholder="Токен бота от @BotFather"
										value={applyTokenDraft}
										onChange={(e) => setApplyTokenDraft(e.target.value)}
										autoComplete="off"
									/>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									loading={isApplyingPreset}
									onClick={() => void handleApplyPresetToBot()}
									data-testid="bot-studio-apply-preset-btn"
									className="max-sm:min-h-[44px]"
								>
									Применить сценарий
								</DenteButton>
							</div>

							<details className="text-xs text-[var(--ink-muted)]">
								<summary className="cursor-pointer font-medium text-[var(--ink)] inline-flex items-center gap-1.5 select-none">
									<BookOpen className="w-3.5 h-3.5 text-[var(--primary)]" aria-hidden="true" />
									<span>Пошаговая инструкция подключения</span>
								</summary>
								<div className="mt-2 space-y-2">
									{guideError ? (
										<div className="flex items-center justify-between gap-2 text-[var(--danger)]">
											<span>{guideError}</span>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => void loadOnboardingGuide(activePreset.backendPresetId)}
												leftIcon={<RefreshCw className="w-3 h-3" aria-hidden="true" />}
											>
												Повторить
											</DenteButton>
										</div>
									) : guideLoading ? (
										<p className="m-0">Загружаем инструкцию для сценария…</p>
									) : guideMarkdown ? (
										<pre className="whitespace-pre-wrap font-sans text-xs text-[var(--ink)] bg-[var(--paper)] border border-[var(--line)] rounded-lg p-2.5 max-h-48 overflow-y-auto m-0">
											{guideMarkdown}
										</pre>
									) : (
										<p className="m-0">Создайте бота через @BotFather и вставьте токен выше.</p>
									)}
								</div>
							</details>
						</div>
					) : null}
				</div>

				<div className="space-y-3 bot-modal-simulator-col">
					<span className="text-xs font-semibold text-[var(--ink-muted)]">
						Как пациент увидит сообщения
					</span>
					<BotMessagePreviewCard
						preset={activePreset}
						channel={channel}
						clinicName={clinicName}
						clinicAddress={clinicAddress || undefined}
						botUsername={botUsername}
						customWelcomeText={welcomeText}
					/>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default TelegramStudioModal;
