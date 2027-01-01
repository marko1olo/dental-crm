/**
 * @file CopilotSettingsModelRouting.tsx
 * @description Server-driven model routing & optional custom key configuration.
 * Loads available models live from GET /api/ai/model-manifest with empty offline fallback
 * and free-text custom model ID input (Part 20 Timeless Server-Driven Runtime).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { Check, Cpu, Eye, EyeOff, HardDrive, KeyRound, RefreshCw, Server, Sparkles, Zap } from "lucide-react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders, hasAuthenticatedSession } from "../../../lib/denteRequestHeaders";
import {
	fetchModelAvailabilitySummary,
	fetchSanitizedModelManifest,
	triggerModelManifestSync,
	type LiveModelManifestOption,
} from "../../../services/ai/modelManifestClient";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { AiProvider, ModelRoutingMode } from "../../../store/copilotStore";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../../ui/index.js";

export const CUSTOM_MODEL_OPTION_VALUE = "__custom__";

/**
 * Empty offline fallback (Part 20): never hardcode versioned model names in the web client.
 * When offline, the clinician can keep the server default ("") or enter any custom model ID.
 */
export const FALLBACK_BYOK_MODELS: readonly LiveModelManifestOption[] = [];

export const SERVER_MANAGED_TIERS = [
	{ id: "smart_flash", title: "Основной клинический профиль", badge: "Основной", note: "Глубокий клинический анализ, томография КЛКТ, дифдиагноз, хирургия, протоколы.", icon: Sparkles },
	{ id: "chairside_lite", title: "Быстрый профиль у кресла", badge: "У кресла", note: "Мгновенный отклик у кресла врача для разметки зубной формулы и заметок.", icon: Zap },
	{ id: "local_fallback", title: "Локальный клинический словарь", badge: "Только просмотр", note: "Просмотр справочников при сбое связи без автоматических правок карты.", icon: HardDrive },
];

export type ModelServiceStatus = "checking" | "ready" | "rate_limited" | "unavailable";

export interface CopilotSettingsModelRoutingProps {
	modelRoutingMode: ModelRoutingMode;
	setModelRoutingMode: (mode: ModelRoutingMode) => void;
	byokProvider: AiProvider;
	setByokProvider: (p: AiProvider) => void;
	byokApiKey: string;
	setByokApiKey: (key: string) => void;
	byokModel: string;
	setByokModel: (m: string) => void;
	serviceStatus?: ModelServiceStatus | undefined;
	serviceStatusNote?: string | undefined;
	/** Optional preloaded catalog for tests or parent caching; skips initial hardcoded defaults. */
	initialModels?: readonly LiveModelManifestOption[] | undefined;
	/** Disable automatic network loading (used in SSR/static unit tests). */
	skipRemoteFetch?: boolean | undefined;
}

const KNOWN_PROVIDER_LABELS: Readonly<Record<string, string>> = {
	gemini: "Google Gemini",
	anthropic: "Anthropic Claude",
	openai: "OpenAI",
	deepseek: "DeepSeek",
	groq: "Groq",
	yandexgpt: "YandexGPT",
	gigachat: "GigaChat",
	qwen: "Qwen",
	openrouter: "OpenRouter",
	agentrouter: "AgentRouter",
	ollama: "Ollama (локально)",
	local_ollama: "Ollama (локально)",
};

const BASE_PROVIDER_IDS: readonly string[] = [
	"gemini",
	"anthropic",
	"openai",
	"deepseek",
	"groq",
];

export function formatByokProviderLabel(providerId: string): string {
	const trimmed = providerId.trim();
	const norm = trimmed.toLowerCase();
	return KNOWN_PROVIDER_LABELS[norm] ?? trimmed;
}

export function buildByokProviderOptions(
	models: readonly LiveModelManifestOption[],
	currentProvider: string,
): Array<{ value: string; label: string }> {
	const options: Array<{ value: string; label: string }> = [];
	const seen = new Set<string>(["custom"]);
	const pushProvider = (raw: string) => {
		const id = raw.trim().toLowerCase();
		if (!id || seen.has(id)) return;
		seen.add(id);
		options.push({
			value: id,
			label: formatByokProviderLabel(raw),
		});
	};
	for (const id of BASE_PROVIDER_IDS) {
		pushProvider(id);
	}
	for (const model of models) {
		pushProvider(model.provider);
	}
	if (currentProvider.trim()) {
		pushProvider(currentProvider);
	}
	options.push({
		value: "custom",
		label: "Свой совместимый адрес",
	});
	return options;
}

function providerMatches(entryProvider: string, selectedProvider: string): boolean {
	const sel = selectedProvider.trim().toLowerCase();
	if (sel === "custom") return true;
	const norm = entryProvider.trim().toLowerCase();
	if (norm === sel) return true;
	// Aggregator slots expose multi-provider model IDs (e.g. "openai/...", "deepseek/...")
	if (norm === "agentrouter" || norm === "openrouter") return true;
	return false;
}

export function buildByokModelSelectOptions(
	models: readonly LiveModelManifestOption[],
	selectedProvider: AiProvider,
	currentModel: string,
): Array<{ value: string; label: string }> {
	const matching = models.filter((m) => providerMatches(m.provider, selectedProvider));
	const source = matching.length > 0 ? matching : models;
	const options: Array<{ value: string; label: string }> = [
		{ value: "", label: "Выбор сервера по умолчанию" },
	];
	const seen = new Set<string>([""]);
	for (const item of source) {
		if (seen.has(item.id)) continue;
		seen.add(item.id);
		options.push({
			value: item.id,
			label: item.note ? `${item.label} (${item.note})` : item.label,
		});
	}
	const trimmedCurrent = currentModel.trim();
	if (trimmedCurrent.length > 0 && !seen.has(trimmedCurrent)) {
		options.push({
			value: trimmedCurrent,
			label: `${trimmedCurrent} (свой идентификатор)`,
		});
	}
	options.push({
		value: CUSTOM_MODEL_OPTION_VALUE,
		label: "Указать свой идентификатор модели",
	});
	return options;
}

function parseValidateKeyResponse(rawJson: unknown): {
	valid?: boolean;
	error?: string;
	message?: string;
} {
	const root = unwrapApiEnvelope(rawJson);
	if (!isPlainRecord(root)) return {};
	const out: { valid?: boolean; error?: string; message?: string } = {};
	if (typeof root.valid === "boolean") out.valid = root.valid;
	if (typeof root.error === "string") out.error = root.error;
	if (typeof root.message === "string") out.message = root.message;
	if (out.error === undefined && isPlainRecord(rawJson) && typeof rawJson.error === "string") {
		out.error = rawJson.error;
	}
	if (out.message === undefined && isPlainRecord(rawJson) && typeof rawJson.message === "string") {
		out.message = rawJson.message;
	}
	return out;
}

export function CopilotSettingsModelRouting({
	modelRoutingMode,
	setModelRoutingMode,
	byokProvider,
	setByokProvider,
	byokApiKey,
	setByokApiKey,
	byokModel,
	setByokModel,
	serviceStatus = "ready",
	serviceStatusNote,
	initialModels,
	skipRemoteFetch = false,
}: CopilotSettingsModelRoutingProps) {
	const [showKey, setShowKey] = useState(false);
	const [isTesting, setIsTesting] = useState(false);
	const [testStatus, setTestStatus] = useState<"idle" | "success" | "error">("idle");
	const [testError, setTestError] = useState<string | null>(null);
	const [loadedModels, setLoadedModels] = useState<readonly LiveModelManifestOption[]>(
		initialModels ?? FALLBACK_BYOK_MODELS,
	);
	const [modelsLoading, setModelsLoading] = useState(false);
	const [modelsError, setModelsError] = useState<string | null>(null);
	const [isSyncingManifest, setIsSyncingManifest] = useState(false);
	const [availabilitySummaryText, setAvailabilitySummaryText] = useState<string | null>(null);
	const [manifestSyncStatus, setManifestSyncStatus] = useState<string | null>(null);
	const [customInputForced, setCustomInputForced] = useState(false);
	const etagRef = useRef<string | null>(null);
	const activeControllerRef = useRef<AbortController | null>(null);

	useEffect(() => {
		if (initialModels !== undefined) {
			setLoadedModels(initialModels);
		}
	}, [initialModels]);

	const loadLiveModels = useCallback(async (forceRefresh = false) => {
		if (typeof window === "undefined" || !hasAuthenticatedSession()) {
			return;
		}
		activeControllerRef.current?.abort();
		const controller = new AbortController();
		activeControllerRef.current = controller;
		setModelsLoading(true);
		setModelsError(null);
		try {
			const res = await fetchSanitizedModelManifest({
				signal: controller.signal,
				ifNoneMatch: !forceRefresh && etagRef.current ? etagRef.current : undefined,
			});
			if (controller.signal.aborted) return;
			if (res.etag) {
				etagRef.current = res.etag;
			}
			if (res.notModified) {
				return;
			}
			if (res.ok) {
				setLoadedModels(res.models);
				setModelsError(null);
			} else if (res.errorMessage) {
				setModelsError(res.errorMessage);
			}
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			clientLogger.warn("Не удалось загрузить каталог моделей", err, {
				module: "CopilotSettingsModelRouting",
			});
			setModelsError("Нет связи с сервером. Можно указать идентификатор модели вручную.");
		} finally {
			if (!controller.signal.aborted) {
				setModelsLoading(false);
			}
		}
	}, []);

	const refreshAvailability = useCallback(async () => {
		if (typeof window === "undefined" || !hasAuthenticatedSession()) return;
		const summary = await fetchModelAvailabilitySummary();
		if (summary.ok && summary.availability) {
			const avail = summary.availability;
			const parts = [
				`Доступно: ${avail.availableCount}`,
				avail.degradedCount > 0 ? `С задержкой: ${avail.degradedCount}` : null,
				avail.unavailableCount > 0 ? `Недоступно: ${avail.unavailableCount}` : null,
			].filter(Boolean);
			setAvailabilitySummaryText(parts.join(" · "));
		} else if (summary.errorMessage) {
			setAvailabilitySummaryText(summary.errorMessage);
		}
	}, []);

	const handleManualManifestSync = useCallback(async () => {
		if (isSyncingManifest || typeof window === "undefined" || !hasAuthenticatedSession()) return;
		setIsSyncingManifest(true);
		setManifestSyncStatus(null);
		try {
			const syncRes = await triggerModelManifestSync({ trigger: "manual", force: true });
			if (syncRes.ok) {
				setManifestSyncStatus("Список моделей обновлён");
				await Promise.all([loadLiveModels(true), refreshAvailability()]);
			} else {
				setManifestSyncStatus(syncRes.errorMessage || "Не удалось обновить список моделей");
			}
		} catch (err: unknown) {
			clientLogger.warn("Ошибка ручного обновления списка моделей", err, {
				module: "CopilotSettingsModelRouting",
			});
			setManifestSyncStatus("Ошибка сети при обновлении списка моделей");
		} finally {
			setIsSyncingManifest(false);
		}
	}, [isSyncingManifest, loadLiveModels, refreshAvailability]);

	useEffect(() => {
		if (skipRemoteFetch) return;
		void refreshAvailability();
	}, [skipRemoteFetch, refreshAvailability]);

	useEffect(() => {
		if (modelRoutingMode !== "custom_byok" || skipRemoteFetch) {
			return;
		}
		void loadLiveModels(false);
		return () => {
			activeControllerRef.current?.abort();
		};
	}, [modelRoutingMode, skipRemoteFetch, loadLiveModels]);

	const providerOptions = useMemo(
		() => buildByokProviderOptions(loadedModels, byokProvider),
		[loadedModels, byokProvider],
	);

	const modelSelectOptions = useMemo(
		() => buildByokModelSelectOptions(loadedModels, byokProvider, byokModel),
		[loadedModels, byokProvider, byokModel],
	);

	const isUnknownCustomModel = useMemo(() => {
		const trimmed = byokModel.trim();
		if (!trimmed) return false;
		return !loadedModels.some((m) => m.id === trimmed);
	}, [loadedModels, byokModel]);

	const showCustomModelInput = customInputForced || isUnknownCustomModel;
	const selectModelValue = customInputForced ? CUSTOM_MODEL_OPTION_VALUE : byokModel;

	const handleTestConnection = async () => {
		if (!byokApiKey.trim()) {
			setTestStatus("error");
			setTestError("Введите персональный ключ доступа");
			return;
		}
		setIsTesting(true);
		setTestStatus("idle");
		setTestError(null);
		try {
			const trimmedModel = byokModel.trim();
			const res = await fetch("/api/agent/validate-key", {
				method: "POST",
				credentials: "include",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					provider: byokProvider,
					apiKey: byokApiKey.trim(),
					...(trimmedModel ? { model: trimmedModel } : {}),
				}),
			});
			let rawJson: unknown = {};
			try {
				rawJson = unwrapApiEnvelope(await res.json());
			} catch (parseErr) {
				clientLogger.warn("Ошибка разбора ответа проверки ключа доступа", parseErr, {
					module: "CopilotSettingsModelRouting",
				});
				rawJson = { error: parseErr instanceof Error ? parseErr.message : "Ошибка ответа сервера" };
			}
			const data = parseValidateKeyResponse(rawJson);
			if (res.ok && data.valid) {
				setTestStatus("success");
			} else if (res.status === 429) {
				setTestStatus("error");
				setTestError("Превышен лимит запросов — повторите позже");
			} else if (res.status === 403 || res.status === 503) {
				setTestStatus("error");
				setTestError("Сервис временно недоступен или не настроен администратором");
			} else {
				setTestStatus("error");
				setTestError(data.error || data.message || "Ключ не настроен или не прошёл проверку");
			}
		} catch (err) {
			setTestStatus("error");
			setTestError(err instanceof Error ? err.message : "Сетевой сбой");
		} finally {
			setIsTesting(false);
		}
	};

	return (
		<section className="space-y-2.5 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]" data-testid="copilot-model-routing-root">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
				<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Cpu size={14} className="text-[var(--primary-text)] shrink-0" />
					<span>Профиль клинического анализа</span>
				</span>
				<DenteSegmented<ModelRoutingMode>
					value={modelRoutingMode}
					onChange={setModelRoutingMode}
					ariaLabel="Режим подключения профиля анализа"
					options={[
						{ value: "server_managed", label: "Профиль клиники", testId: "copilot-routing-mode-server-btn" },
						{ value: "custom_byok", label: "Свой ключ доступа", testId: "copilot-routing-mode-byok-btn" },
					]}
				/>
			</div>

			{modelRoutingMode === "server_managed" ? (
				<div className="space-y-2 pt-1" data-testid="copilot-server-cascade-info">
					<div
						data-testid="copilot-model-service-status"
						className={
							serviceStatus === "rate_limited" || serviceStatus === "unavailable"
								? "p-2.5 rounded-lg border border-[var(--warn)]/35 bg-[var(--warn-soft)] flex items-start gap-2.5"
								: "p-2.5 rounded-lg border border-[var(--primary)]/20 bg-[var(--primary-soft)] flex items-start gap-2.5"
						}
					>
						<Server
							size={15}
							className={
								serviceStatus === "rate_limited" || serviceStatus === "unavailable"
									? "text-[var(--warn)] shrink-0 mt-0.5"
									: "text-[var(--primary-text)] shrink-0 mt-0.5"
							}
						/>
						<div className="text-xs text-[var(--ink)] leading-relaxed">
							{serviceStatus === "rate_limited" ? (
								<>
									<strong>Превышен лимит запросов — повторите позже.</strong>{" "}
									{serviceStatusNote || "Сервис временно перегружен. Автоматические правки карты на паузе до снятия ограничения."}
								</>
							) : serviceStatus === "unavailable" ? (
								<>
									<strong>Связь с облаком временно недоступна.</strong>{" "}
									{serviceStatusNote || "Ключ не настроен администратором или сервер не отвечает. Повтор не подменяет профиль клиники автоматически."}
								</>
							) : serviceStatus === "checking" ? (
								<>
									<strong>Проверка подключения профиля клиники.</strong>{" "}
									{serviceStatusNote || "Уточняем доступность сервиса у сервера."}
								</>
							) : (
								<>
									<strong>Запросы идут через защищённый сервер DENTE.</strong>{" "}
									{serviceStatusNote || "Автоматический выбор профиля клиники активен. Ключи провайдеров не хранятся на вашем компьютере."}
								</>
							)}
						</div>
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
						<span className="text-[var(--muted)]" data-testid="copilot-model-availability-summary">
							{manifestSyncStatus || availabilitySummaryText || "Статус моделей проверяется на сервере"}
						</span>
						{!skipRemoteFetch && (
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleManualManifestSync()}
								loading={isSyncingManifest}
								data-testid="copilot-sync-models-btn"
								leftIcon={<RefreshCw size={12} className="shrink-0" />}
							>
								Обновить список моделей
							</DenteButton>
						)}
					</div>
					<div className="grid grid-cols-1 gap-1.5 pt-0.5">
						{SERVER_MANAGED_TIERS.map((tier) => {
							const Icon = tier.icon;
							return (
								<div key={tier.id} className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] flex items-start gap-2">
									<div className="w-5 h-5 rounded flex items-center justify-center bg-[var(--primary-soft)] text-[var(--primary-text)] shrink-0 mt-0.5"><Icon size={12} /></div>
									<div className="min-w-0 flex-1">
										<div className="flex items-center justify-between gap-1">
											<span className="font-semibold text-xs text-[var(--ink)]">{tier.title}</span>
											<span className="text-xs px-1 rounded bg-[var(--paper-soft)] font-bold text-[var(--primary-text)] border border-[var(--line)]">{tier.badge}</span>
										</div>
										<p className="text-xs text-[var(--muted)] leading-tight m-0 mt-0.5">{tier.note}</p>
									</div>
								</div>
							);
						})}
					</div>
				</div>
			) : (
				<div className="space-y-2.5 pt-1" data-testid="copilot-byok-controls">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<DenteSelect
							label="Провайдер клиники"
							value={byokProvider}
							onChange={(val) => {
								const normalized = val.trim().toLowerCase();
								if (normalized) setByokProvider(normalized);
							}}
							options={providerOptions}
						/>
						<DenteSelect
							label="Профиль анализа"
							value={selectModelValue}
							onChange={(val) => {
								if (val === CUSTOM_MODEL_OPTION_VALUE) {
									setCustomInputForced(true);
									return;
								}
								setCustomInputForced(false);
								setByokModel(val);
							}}
							options={modelSelectOptions}
						/>
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
						<span className="text-[var(--muted)]">
							{modelsLoading
								? "Загружаем актуальный список моделей с сервера"
								: modelsError
									? modelsError
									: loadedModels.length > 0
										? `Доступно моделей с сервера: ${loadedModels.length}`
										: "Список с сервера пока пуст — работает автовыбор или ручной ввод"}
						</span>
						{!skipRemoteFetch && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => void handleManualManifestSync()}
								loading={modelsLoading || isSyncingManifest}
								data-testid="copilot-refresh-models-btn"
								leftIcon={<RefreshCw size={12} className="shrink-0" />}
							>
								Обновить список
							</DenteButton>
						)}
					</div>

					{showCustomModelInput && (
						<div data-testid="copilot-byok-custom-model-wrapper">
							<DenteInput
								label="Свой идентификатор модели"
								type="text"
								value={byokModel}
								onChange={(e) => setByokModel(e.target.value)}
								placeholder="Например: provider/model-id"
								data-testid="copilot-byok-custom-model-input"
								className="font-mono text-xs"
							/>
						</div>
					)}

					<p className="text-xs text-[var(--muted)] m-0 leading-relaxed">
						Свой ключ — необязательный резервный вариант. Он нужен только если клиника использует собственный договор с провайдером.
					</p>

					<div>
						<div className="text-xs font-semibold text-[var(--muted)] mb-1 flex items-center justify-between gap-2">
							<span className="flex items-center gap-1">
								<KeyRound size={11} className="text-[var(--primary-text)]" />
								<span>Персональный ключ доступа</span>
							</span>
							<span className="text-xs font-normal text-[var(--muted)]">Передаётся в защищённое хранилище клиники</span>
						</div>
						<DenteInput
							type={showKey ? "text" : "password"}
							value={byokApiKey}
							onChange={(e) => setByokApiKey(e.target.value)}
							placeholder="Введите ключ доступа"
							className="font-mono text-xs"
							rightSlot={
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setShowKey(!showKey)}
									title={showKey ? "Скрыть ключ" : "Показать ключ"}
									aria-label={showKey ? "Скрыть ключ" : "Показать ключ"}
									leftIcon={showKey ? <EyeOff size={14} /> : <Eye size={14} />}
								/>
							}
						/>
						<div className="flex items-center justify-between gap-2 pt-1.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleTestConnection}
								loading={isTesting}
								data-testid="copilot-test-byok-btn"
								leftIcon={<Sparkles size={14} className="text-[var(--primary-text)]" />}
							>
								{isTesting ? "Проверяем" : "Проверить ключ"}
							</DenteButton>
							{testStatus === "success" && (
								<span className="text-xs font-semibold text-[var(--success)] flex items-center gap-1">
									<Check size={12} />
									<span>Активен (проверка пройдена)</span>
								</span>
							)}
							{testStatus === "error" && (
								<span className="text-xs font-medium text-[var(--danger)] truncate max-w-[200px]" title={testError || undefined}>
									{testError || "Ошибка ключа"}
								</span>
							)}
						</div>
					</div>
				</div>
			)}
		</section>
	);
}
