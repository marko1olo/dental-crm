/**
 * @file CopilotSettingsModelRouting.tsx
 * @description Intelligent model routing & optional BYOK custom key for advanced users.
 * Mandate 8b: strictly <= 220 lines, Mandate 8e, Apple HIG segmented control.
 */

import React, { useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { Check, Cpu, Eye, EyeOff, KeyRound, Server, Sparkles, Zap, HardDrive } from "lucide-react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import type { AiProvider, ModelRoutingMode } from "../../../store/copilotStore";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect } from "../../ui/index.js";

export const MODERN_BYOK_MODELS: Array<{ id: string; provider: AiProvider; label: string; note: string }> = [
	{ id: "gemini-3.6-flash", provider: "gemini", label: "Gemini 3.6 Flash", note: "Основной клинический интеллект" },
	{ id: "gemini-3.5-flash-lite", provider: "gemini", label: "Gemini 3.5 Flash-Lite", note: "Быстрый отклик у кресла" },
	{ id: "gemini-3.8-flash", provider: "gemini", label: "Gemini 3.8 Flash", note: "Глубокий клинический анализ и КЛКТ" },
	{ id: "gemini-3.5-flash", provider: "gemini", label: "Gemini 3.5 Flash", note: "Сбалансированный клинический анализ" },
	{ id: "claude-3-5-sonnet", provider: "anthropic", label: "Claude 3.5 Sonnet", note: "Аналитическая модель Anthropic" },
	{ id: "gpt-4o", provider: "openai", label: "OpenAI GPT-4o", note: "Мультимодальный клинический разбор" },
	{ id: "deepseek-r1", provider: "deepseek", label: "DeepSeek R1", note: "Глубокая цепочка рассуждений" },
];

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
}

function isAiProvider(val: string): val is AiProvider {
	return val === "gemini" || val === "anthropic" || val === "openai" || val === "deepseek" || val === "groq" || val === "custom";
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
	modelRoutingMode, setModelRoutingMode, byokProvider, setByokProvider, byokApiKey, setByokApiKey, byokModel, setByokModel, serviceStatus = "ready", serviceStatusNote,
}: CopilotSettingsModelRoutingProps) {
	const [showKey, setShowKey] = useState(false);
	const [isTesting, setIsTesting] = useState(false);
	const [testStatus, setTestStatus] = useState<"idle" | "success" | "error">("idle");
	const [testError, setTestError] = useState<string | null>(null);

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
					model: byokModel,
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
					<Cpu size={14} className="text-[var(--primary)] shrink-0" />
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
									: "text-[var(--primary)] shrink-0 mt-0.5"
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
									<strong>Проверка подключения профиля клиники...</strong>{" "}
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
					<div className="grid grid-cols-1 gap-1.5 pt-0.5">
						{SERVER_MANAGED_TIERS.map((tier) => {
							const Icon = tier.icon;
							return (
								<div key={tier.id} className="p-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] flex items-start gap-2">
									<div className="w-5 h-5 rounded flex items-center justify-center bg-[var(--primary-soft)] text-[var(--primary)] shrink-0 mt-0.5"><Icon size={12} /></div>
									<div className="min-w-0 flex-1">
										<div className="flex items-center justify-between gap-1">
											<span className="font-semibold text-xs text-[var(--ink)]">{tier.title}</span>
											<span className="text-xs px-1 rounded bg-[var(--paper-soft)] font-bold text-[var(--primary)] border border-[var(--line)]">{tier.badge}</span>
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
								if (isAiProvider(val)) setByokProvider(val);
							}}
							options={[
								{ value: "gemini", label: "Google Gemini" },
								{ value: "anthropic", label: "Anthropic Claude" },
								{ value: "openai", label: "OpenAI" },
								{ value: "deepseek", label: "DeepSeek" },
								{ value: "groq", label: "Groq" },
								{ value: "custom", label: "Свой совместимый адрес" },
							]}
						/>
						<DenteSelect
							label="Профиль анализа"
							value={byokModel}
							onChange={setByokModel}
							options={MODERN_BYOK_MODELS.map((m) => ({
								value: m.id,
								label: `${m.label} (${m.note})`,
							}))}
						/>
					</div>

					<p className="text-xs text-[var(--muted)] m-0 leading-relaxed">
						Свой ключ — необязательный резервный вариант. Он нужен только если клиника использует собственный договор с провайдером.
					</p>

					<div>
						<div className="text-xs font-semibold text-[var(--muted)] mb-1 flex items-center justify-between gap-2">
							<span className="flex items-center gap-1">
								<KeyRound size={11} className="text-[var(--primary)]" />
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
								leftIcon={<Sparkles size={14} className="text-[var(--primary)]" />}
							>
								{isTesting ? "Проверка..." : "Проверить ключ"}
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
