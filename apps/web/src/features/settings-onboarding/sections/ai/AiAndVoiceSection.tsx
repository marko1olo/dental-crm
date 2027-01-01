import {
	Bot,
	Lock,
	Mic,
	ShieldCheck,
	Sliders,
	Sparkles,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	getSettingDefinition,
	type DoctorClinicalStyleProfileDto,
} from "@dental/shared";
import { CopilotSettingsMemoryTab } from "../../../../components/copilot/settings/CopilotSettingsMemoryTab";
import { CopilotSettingsModelRouting } from "../../../../components/copilot/settings/CopilotSettingsModelRouting";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import {
	fetchSanitizedModelManifest,
	type LiveSttProviderOption,
} from "../../../../services/ai/modelManifestClient";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { fetchSpeechLiveStatusApi } from "../../../../services/systemStatusApi";
import { AiSkillsAndTasksPanels } from "./AiSkillsAndTasksPanels";
import { DoctorVoiceStyleCard } from "./DoctorVoiceStyleCard";
import { OfflineVoiceSettingsCard } from "./OfflineVoiceSettingsCard";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSegmented,
	DenteSelect,
	DenteSwitch,
} from "../../../../components/ui";
import {
	useCopilotStore,
	type AiTrustLevel,
} from "../../../../store/copilotStore";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

type AiConfiguratorSubView = "main" | "skills_rules" | "connections" | "tasks";

export interface AiAndVoiceSectionProps {
	readonly resolvedSubTab: string;
	readonly getEffectiveSettingValue?: ((key: string) => unknown) | undefined;
	readonly onChangeRegistryValue?: ((key: string, value: unknown) => void) | undefined;
	readonly renderRegistryList: () => React.ReactNode;
	readonly initialStyleProfile?: DoctorClinicalStyleProfileDto | null | undefined;
	readonly initialSttProviders?: readonly LiveSttProviderOption[] | undefined;
	readonly skipManifestFetch?: boolean | undefined;
}

export const BASE_STT_PROVIDER_OPTIONS: readonly { readonly value: string; readonly label: string }[] =
	Object.freeze([
		{ value: "gemini_live", label: "Потоковая диктовка (основная)" },
		{ value: "yandex_speechkit", label: "Российский голосовой шлюз" },
		{ value: "whisper_local", label: "Свой сервер распознавания" },
		{ value: "browser_fallback", label: "Резервный ввод браузера" },
	]);

const RF_OR_LOCAL_STT_IDS = new Set<string>([
	"yandex_speechkit",
	"whisper_local",
	"local_whisper",
	"on_device_stt",
	"vosk_local",
	"vosk",
	"salutespeech",
	"salute_speech",
	"browser_fallback",
]);

const FOREIGN_STT_SUBSTRINGS = [
	"gemini",
	"google",
	"openai",
	"groq",
	"deepgram",
	"cloudflare",
	"assemblyai",
	"elevenlabs",
	"anthropic",
	"claude",
] as const;

export function isRfOrLocalSttChoice(providerId: string): boolean {
	const normalized = providerId.trim().toLowerCase();
	if (!normalized) return false;
	if (FOREIGN_STT_SUBSTRINGS.some((token) => normalized.includes(token))) {
		return false;
	}
	return (
		RF_OR_LOCAL_STT_IDS.has(normalized) ||
		normalized.includes("yandex") ||
		normalized.includes("salute") ||
		normalized.includes("gigachat") ||
		normalized.includes("vosk") ||
		normalized.includes("whisper_local") ||
		normalized.includes("on_device_stt")
	);
}

export function buildSttProviderOptions(
	manifestProviders: readonly LiveSttProviderOption[],
	currentProvider: string,
): Array<{ value: string; label: string }> {
	const options: Array<{ value: string; label: string }> = BASE_STT_PROVIDER_OPTIONS.map(
		(item) => ({ value: item.value, label: item.label }),
	);
	const seen = new Set<string>(options.map((opt) => opt.value));
	for (const entry of manifestProviders) {
		const id = entry.id.trim().toLowerCase();
		if (!id || seen.has(id)) continue;
		seen.add(id);
		options.push({ value: id, label: entry.label });
	}
	const trimmedCurrent = currentProvider.trim().toLowerCase();
	if (trimmedCurrent && !seen.has(trimmedCurrent)) {
		options.push({
			value: trimmedCurrent,
			label: `Сохранённый сервис (${trimmedCurrent})`,
		});
	}
	return options;
}

function parsePrivacyMode(val: unknown): "disabled" | "rf_only" | "anonymized_cloud" {
	if (val === "disabled" || val === "rf_only" || val === "anonymized_cloud") {
		return val;
	}
	return "anonymized_cloud";
}

export function parseSttPriority(val: unknown): string {
	if (typeof val !== "string") return "gemini_live";
	const normalized = val.trim().toLowerCase();
	const schema = getSettingDefinition("ai.voice.stt_provider")?.schema;
	if (schema && schema.safeParse(normalized).success) {
		return normalized;
	}
	return "gemini_live";
}

const EMPTY_STT_PROVIDERS: readonly LiveSttProviderOption[] = Object.freeze([]);

/**
 * Домен 8 (S4-B): Центр ИИ-ассистента, 152-ФЗ приватности, голосовой диктовки,
 * навыков/правил, подключений и автозаданий (без технического жаргона).
 */
export const AiAndVoiceSection: React.FC<AiAndVoiceSectionProps> = ({
	resolvedSubTab,
	getEffectiveSettingValue,
	onChangeRegistryValue,
	renderRegistryList,
	initialStyleProfile = null,
	initialSttProviders,
	skipManifestFetch = false,
}) => {
	const isMobile = useIsMobile(768);
	const [subView, setSubView] = useState<AiConfiguratorSubView>("main");
	const [dictationStatusLabel, setDictationStatusLabel] = useState<string>("Проверяю диктовку…");
	const [dictationReadyTone, setDictationReadyTone] = useState<"success" | "neutral">("neutral");
	const [dictationCheckFailed, setDictationCheckFailed] = useState<boolean>(false);
	const [dictationRetryNonce, setDictationRetryNonce] = useState<number>(0);
	const [manifestSttProviders, setManifestSttProviders] = useState<readonly LiveSttProviderOption[]>(
		initialSttProviders ?? EMPTY_STT_PROVIDERS,
	);

	useEffect(() => {
		if (initialSttProviders === undefined) return;
		setManifestSttProviders(initialSttProviders);
	}, [initialSttProviders]);

	useEffect(() => {
		if (skipManifestFetch || typeof fetch !== "function") return;
		const controller = new AbortController();
		void fetchSanitizedModelManifest({ signal: controller.signal })
			.then((res) => {
				if (controller.signal.aborted) return;
				if (res.ok && res.sttProviders.length > 0) {
					setManifestSttProviders(res.sttProviders);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[AiAndVoiceSection] Manifest STT provider load skipped", err, {
					module: "AiAndVoiceSection",
				});
			});
		return () => controller.abort();
	}, [skipManifestFetch]);

	useEffect(() => {
		if (typeof fetch !== "function") return;
		const controller = new AbortController();
		setDictationStatusLabel("Проверяю диктовку…");
		setDictationReadyTone("neutral");
		setDictationCheckFailed(false);
		void fetchSpeechLiveStatusApi({ signal: controller.signal })
			.then((status) => {
				if (controller.signal.aborted) return;
				if (status.ok && (status.available ?? status.keyPool.availableKeyCount > 0)) {
					setDictationStatusLabel("Диктовка готова");
					setDictationReadyTone("success");
					setDictationCheckFailed(false);
				} else {
					setDictationStatusLabel("Требуется ключ диктовки");
					setDictationReadyTone("neutral");
					setDictationCheckFailed(false);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[AiAndVoiceSection] Speech live status check skipped", err, {
					module: "AiAndVoiceSection",
				});
				setDictationStatusLabel("Связь не проверена");
				setDictationReadyTone("neutral");
				setDictationCheckFailed(true);
			});
		return () => controller.abort();
	}, [dictationRetryNonce]);

	const trustLevel = useCopilotStore((s) => s.settings.trustLevel);
	const setTrustLevel = useCopilotStore((s) => s.setTrustLevel);
	const modelRoutingMode = useCopilotStore((s) => s.settings.modelRoutingMode);
	const byokProvider = useCopilotStore((s) => s.settings.byokProvider);
	const byokModel = useCopilotStore((s) => s.settings.byokModel);
	const updateCopilotSettings = useCopilotStore((s) => s.updateSettings);
	const expandToStudio = useCopilotStore((s) => s.expandToStudio);
	const memoryFactsCount = useCopilotStore((s) => s.memoryFacts.length);
	const [byokApiKeyDraft, setByokApiKeyDraft] = useState<string>("");
	const [byokModelDraft, setByokModelDraft] = useState<string>(byokModel);
	const byokModelSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		setByokModelDraft(byokModel);
	}, [byokModel]);

	useEffect(() => {
		return () => {
			if (byokModelSaveTimerRef.current !== null) {
				clearTimeout(byokModelSaveTimerRef.current);
				byokModelSaveTimerRef.current = null;
			}
		};
	}, []);

	const handleByokModelChange = useCallback(
		(nextModel: string) => {
			setByokModelDraft(nextModel);
			if (byokModelSaveTimerRef.current !== null) {
				clearTimeout(byokModelSaveTimerRef.current);
			}
			byokModelSaveTimerRef.current = setTimeout(() => {
				byokModelSaveTimerRef.current = null;
				void updateCopilotSettings({ byokModel: nextModel });
			}, 400);
		},
		[updateCopilotSettings],
	);

	const privacyMode = parsePrivacyMode(
		getEffectiveSettingValue?.("ai.privacy.compliance_mode") ??
			getEffectiveSettingValue?.("ai.privacy.mode"),
	);
	const stripPhiRaw =
		getEffectiveSettingValue?.("ai.privacy.mask_patient_phi") ??
		getEffectiveSettingValue?.("ai.privacy.strip_phi");
	const stripPhi = typeof stripPhiRaw === "boolean" ? stripPhiRaw : false;
	const sttPriority = parseSttPriority(
		getEffectiveSettingValue?.("ai.voice.stt_provider") ??
			getEffectiveSettingValue?.("ai.voice.stt_priority"),
	);
	const sttProviderOptions = useMemo(
		() => buildSttProviderOptions(manifestSttProviders, sttPriority),
		[manifestSttProviders, sttPriority],
	);
	const showRfSttFallbackHint =
		(privacyMode === "rf_only" || privacyMode === "disabled") &&
		!isRfOrLocalSttChoice(sttPriority);
	const monthlyQuotaRaw =
		getEffectiveSettingValue?.("ai.llm.monthly_token_budget") ??
		getEffectiveSettingValue?.("ai.copilot.monthly_budget_limit");
	const monthlyQuota = typeof monthlyQuotaRaw === "number" ? monthlyQuotaRaw : null;

	const handleTrustChange = (next: string) => {
		if (next === "confirm_all" || next === "balanced" || next === "autonomous") {
			const typed: AiTrustLevel = next;
			setTrustLevel(typed);
			onChangeRegistryValue?.("ai.copilot.trust_level", typed);
			showToast("Уровень самостоятельности ассистента обновлён", "success");
		}
	};

	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-ai-parameters">
				<DenteCard padding="md" className="space-y-4">
					<div className="flex items-center gap-2">
						<Lock className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<h3 className="text-base font-semibold text-[var(--ink)] m-0">
							Защищённые ключи сервисов ИИ и речи
						</h3>
					</div>
					<div className="space-y-3">
						<ClinicSecretVaultInput
							secretKey="ai.llm.gemini_api_key"
							providerGroup="ai"
							label="Основной ключ интеллектуального ассистента и анализа снимков"
							placeholder="Введите собственный ключ доступа"
						/>
						<ClinicSecretVaultInput
							secretKey="ai.llm.groq_api_key"
							providerGroup="ai"
							label="Резервный ключ быстрого формирования сводок"
							placeholder="Введите резервный ключ"
						/>
						<ClinicSecretVaultInput
							secretKey="ai.voice.speechkit_api_key"
							providerGroup="ai"
							label="Ключ голосового шлюза в РФ"
							placeholder="Введите ключ распознавания речи"
						/>
					</div>
				</DenteCard>

				<ConnectionTesterCard target="ai_voice" />
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-4" data-testid="settings-domain-ai">
			<DenteCard padding="md">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-start gap-3">
						<div className="w-10 h-10 rounded-xl bg-[var(--paper-soft)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
							<Bot className="w-5 h-5" aria-hidden="true" />
						</div>
						<div>
							<h3 className="text-base font-semibold text-[var(--ink)] m-0">
								Клинический ассистент и диктовка
							</h3>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Единое управление приватностью, ключами доступа, голосом у кресла и правилами врача.
							</p>
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={expandToStudio}
						data-testid="ai-open-assistant-drawer-btn"
						className="max-[769px]:min-h-[44px] max-[769px]:h-11 w-full sm:w-auto shrink-0"
						leftIcon={<Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Открыть ассистента</span>
					</DenteButton>
				</div>

				<div className="mt-4 dente-ai-tabs-bar">
					{isMobile ? (
						<DenteSelect
							ariaLabel="Подразделы центра ассистента"
							value={subView}
							onChange={(val) => {
								if (
									val === "main" ||
									val === "skills_rules" ||
									val === "connections" ||
									val === "tasks"
								) {
									setSubView(val);
								}
							}}
							options={[
								{ value: "main", label: "Основные" },
								{ value: "skills_rules", label: "Навыки и правила" },
								{ value: "connections", label: "Разделы" },
								{ value: "tasks", label: "Задания" },
							]}
						/>
					) : (
						<div
							role="tablist"
							aria-label="Подразделы центра ассистента"
							className="flex flex-wrap items-center gap-4 border-b border-[var(--line)]"
						>
							{(
								[
									{ value: "main", label: "Основные", testId: "ai-tab-main" },
									{ value: "skills_rules", label: "Навыки и правила", testId: "ai-tab-skills" },
									{ value: "connections", label: "Разделы", testId: "ai-tab-connections" },
									{ value: "tasks", label: "Задания", testId: "ai-tab-tasks" },
								] as const
							).map((tab) => {
								const selected = subView === tab.value;
								return (
									<DenteButton
										key={tab.value}
										type="button"
										role="tab"
										variant="ghost"
										size="sm"
										aria-selected={selected}
										data-testid={tab.testId}
										onClick={() => setSubView(tab.value)}
										className={[
											"rounded-none border-0 border-b-2 px-1 pb-2 pt-1 text-sm font-medium transition-colors",
											selected
												? "border-[var(--primary)] text-[var(--primary-text)]"
												: "border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]",
										].join(" ")}
									>
										{tab.label}
									</DenteButton>
								);
							})}
						</div>
					)}
				</div>
			</DenteCard>

			{subView === "main" ? (
				<div className="space-y-4">
					<DoctorVoiceStyleCard initialProfile={initialStyleProfile} />

					<DenteCard padding="md" className="space-y-4" data-testid="ai-152fz-privacy-card">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
									Режим приватности и защиты данных
								</h4>
							</div>
							<DenteBadge tone={privacyMode === "disabled" ? "neutral" : "success"}>
								{privacyMode === "disabled"
									? "Отключён"
									: privacyMode === "rf_only"
										? "Контур РФ"
										: "Обезличенная обработка"}
							</DenteBadge>
						</div>

						<div className="dente-ai-tabs-bar">
							{isMobile ? (
								<DenteSelect
									ariaLabel="Режим обработки данных ассистентом"
									value={privacyMode}
									onChange={(val) => {
										onChangeRegistryValue?.("ai.privacy.compliance_mode", val);
									}}
									options={[
										{ value: "disabled", label: "Отключён" },
										{ value: "rf_only", label: "Только РФ" },
										{ value: "anonymized_cloud", label: "Обезличенный" },
									]}
								/>
							) : (
								<DenteSegmented
									size="sm"
									ariaLabel="Режим обработки данных ассистентом"
									value={privacyMode}
									onChange={(val) => {
										onChangeRegistryValue?.("ai.privacy.compliance_mode", val);
									}}
									options={[
										{ value: "disabled", label: "Отключён", testId: "ai-privacy-disabled" },
										{ value: "rf_only", label: "Только РФ", testId: "ai-privacy-rf" },
										{ value: "anonymized_cloud", label: "Обезличенный", testId: "ai-privacy-cloud" },
									]}
								/>
							)}
						</div>

						<div
							className={[
								"w-full p-3 rounded-xl transition-colors",
								stripPhi
									? "bg-[var(--teal-surface,var(--paper-soft))]"
									: "bg-[var(--paper-soft)]",
							].join(" ")}
						>
							<DenteSwitch
								checked={stripPhi}
								onCheckedChange={(checked) =>
									onChangeRegistryValue?.("ai.privacy.mask_patient_phi", checked)
								}
								testId="ai-strip-phi-toggle"
								label="Автоматически скрывать ФИО, телефоны и номера карт"
								description="Перед отправкой текстового запроса персональные данные заменяются на обезличенные метки."
							/>
						</div>
					</DenteCard>

					<ConnectionTesterCard target="ai_voice" compact />

					<CopilotSettingsModelRouting
						modelRoutingMode={modelRoutingMode}
						setModelRoutingMode={(mode) => {
							void updateCopilotSettings({ modelRoutingMode: mode });
						}}
						byokProvider={byokProvider}
						setByokProvider={(provider) => {
							void updateCopilotSettings({ byokProvider: provider });
						}}
						byokApiKey={byokApiKeyDraft}
						setByokApiKey={setByokApiKeyDraft}
						byokModel={byokModelDraft}
						setByokModel={handleByokModelChange}
						skipRemoteFetch={skipManifestFetch}
					/>

					<DenteCard padding="md" className="space-y-4" data-testid="ai-voice-dictation-card">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<Mic className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
									Голосовая диктовка и собственные ключи клиники
								</h4>
							</div>
							<div className="flex items-center gap-2 flex-wrap">
								<DenteBadge tone={dictationReadyTone} data-testid="ai-voice-live-status-badge">
									{dictationStatusLabel}
								</DenteBadge>
								{dictationCheckFailed ? (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-h-[44px]"
										data-testid="ai-voice-live-status-retry-btn"
										onClick={() => setDictationRetryNonce((n) => n + 1)}
									>
										Повторить
									</DenteButton>
								) : null}
							</div>
						</div>

						<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
							<div className="space-y-1">
								<span className="text-xs font-medium text-[var(--ink-muted)]">
									Основной способ распознавания речи
								</span>
								<DenteSelect
									ariaLabel="Способ распознавания речи"
									value={sttPriority}
									onChange={(val) =>
										onChangeRegistryValue?.("ai.voice.stt_provider", val)
									}
									options={sttProviderOptions}
								/>
								{showRfSttFallbackHint ? (
									<p
										className="text-xs text-[var(--ink-muted)] m-0 mt-1"
										data-testid="ai-stt-rf-fallback-hint"
									>
										{privacyMode === "disabled"
											? "Когда ассистент отключён, внешние сервисы распознавания речи не используются."
											: "В режиме «Только РФ» выбранный сервис не используется — диктовка автоматически переключится на свой сервер распознавания."}
									</p>
								) : null}
							</div>

							<div className="p-3 rounded-xl bg-[var(--paper-soft)] flex items-center justify-between gap-2">
								<div>
									<div className="text-xs font-medium text-[var(--ink-muted)]">
										Месячный лимит запросов клиники
									</div>
									<div className="text-sm font-semibold text-[var(--ink)] mt-0.5">
										{monthlyQuota !== null ? `${monthlyQuota.toLocaleString("ru-RU")} токенов` : "Не задано"}
									</div>
								</div>
								<DenteBadge tone={monthlyQuota !== null ? "success" : "neutral"}>
									{monthlyQuota !== null ? "Активно" : "Без лимита"}
								</DenteBadge>
							</div>
						</div>

						<ClinicSecretVaultInput
							secretKey="ai.llm.gemini_api_key"
							providerGroup="ai"
							label="Ключ облачного ассистента и анализа снимков"
							description="После сохранения ключ скрывается и хранится в зашифрованном виде."
						/>

						<ClinicSecretVaultInput
							secretKey="ai.voice.speechkit_api_key"
							providerGroup="ai"
							label="Ключ голосового шлюза РФ"
							description="Нужен, если вы включили российский голосовой шлюз."
						/>
					</DenteCard>

					<OfflineVoiceSettingsCard />

					<DenteCard padding="md" className="space-y-4">
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<div className="flex items-center gap-2">
								<Sliders className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
									Уровень доверия и клиническая память врача
								</h4>
							</div>
							<DenteBadge tone="neutral">
								Правил: {memoryFactsCount}
							</DenteBadge>
						</div>

						<div className="dente-ai-tabs-bar">
							<DenteSegmented
								size="sm"
								fullWidth
								mobileLayout="grid3"
								ariaLabel="Уровень самостоятельности ассистента"
								value={trustLevel}
								onChange={handleTrustChange}
								options={[
									{ value: "confirm_all", label: "Всегда спрашивать", shortLabel: "Спрашивать" },
									{ value: "balanced", label: "Сбалансированный", shortLabel: "Баланс" },
									{ value: "autonomous", label: "Быстрая запись", shortLabel: "Быстро" },
								]}
							/>
						</div>

						<CopilotSettingsMemoryTab onOpenFullMemory={expandToStudio} />
					</DenteCard>
				</div>
			) : null}

			{subView !== "main" ? (
				<AiSkillsAndTasksPanels
					view={subView}
					getEffectiveSettingValue={getEffectiveSettingValue}
				/>
			) : null}

			{renderRegistryList()}
		</div>
	);
};
