/**
 * c1c4AiConfiguratorAndSkillsUi6G.test.tsx — Поведенческие 6Г-тесты контура C1–C4 UI:
 * 1. c1c4ConfiguratorApi: preview-diff, apply-batch, rollback, direct Vault secret write,
 *    MCP import/discover/resources/prompts, skills/rules/hooks/tasks/usage-buckets, Idempotency-Key UUIDv7 & fail-closed errors.
 * 2. ConfigDiffPreviewCard & SecretInputSheet в DentaAssistantDrawer (0 сырых ключей у врача, 1 Primary CTA #0d9488, 0 8zg-жаргона).
 * 3. AiSkillsAndTasksPanels & AiAndVoiceSection: живые PG18-данные, Zero-Config Auto-Wiring, 0px MCP Hub для врача.
 * 4. ItAdminConsoleSection 5-я вкладка "mcp" (MCP-серверы, mcp_config.json, Инспектор, SKILL.md, хуки, задания SQL Pre-Check, usage buckets) + 0px RBAC.
 * 5. SettingsWorkspaceShell: кнопка "Настроить с ИИ" открывает студию ассистента с контекстным промптом.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConfigDiffPreviewCard } from "../../../components/copilot/ConfigDiffPreviewCard.js";
import { DentaAssistantDrawer } from "../../../components/copilot/DentaAssistantDrawer.js";
import { SecretInputSheet } from "../../../components/copilot/SecretInputSheet.js";
import {
	applyConfiguratorBatch,
	callMcpServerTool,
	discoverMcpServer,
	fetchAiUsageBuckets,
	getMcpPrompt,
	importMcpConfigJson,
	offloadAgentResearch,
	previewConfiguratorDiff,
	readMcpResource,
	rollbackConfiguratorBatch,
	routeTier0Command,
	saveSecretDirectToVault,
	type AgentHookDto,
	type AgentRuleDto,
	type AgentScheduledTaskDto,
	type AgentSkillDto,
	type AiUsageBucketDto,
	type ClinicMcpServerDto,
} from "../../../components/copilot/client/c1c4ConfiguratorApi.js";
import { processCopilotSseEvent, type SseProcessState } from "../../../components/copilot/studio/copilotStudioStreamHelpers.js";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { AiAndVoiceSection } from "../sections/ai/AiAndVoiceSection.js";
import { AiSkillsAndTasksPanels } from "../sections/ai/AiSkillsAndTasksPanels.js";
import { ItAdminConsoleSection } from "../sections/it-admin/ItAdminConsoleSection.js";
import { ItAdminMcpInspectorView, ItAdminSkillsAndHooksView, ItAdminTasksAndUsageView } from "../sections/it-admin/ItAdminMcpInspectorAndTasks.js";
import { SettingsWorkspaceShell } from "../shell/SettingsWorkspaceShell.js";
import { canRoleUseItAdminMode } from "../shell/types.js";
import { mapProactivePendingResponseToUiState } from "../../../components/copilot/useCopilotModules/useCopilotStream.js";
import { buildPrescriptionApiPayload } from "../../../components/prescriptions/PrescriptionModal.js";
import { CANONICAL_DENTAL_DRUGS } from "../../../components/prescriptions/prescriptionCatalogData.js";

const ORIGINAL_FETCH = globalThis.fetch;
const NOOP = () => undefined;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

const CLINICAL_BANNED_8ZG_REGEX =
	/\b(LLM|RAG|ReAct|BiDi|STT|WebSocket|indexeddb|UUID|API|MCP|JSON)\b|<300мс|<50мс|1 клик|043\/у|804н|54-ФЗ/i;

const IT_ADMIN_BANNED_8ZG_TERMS = [
	"UUID",
	"LLM",
	"RAG",
	"ReAct",
	"BiDi",
	"WebSocket",
	"indexeddb",
	"1 клик",
	"<300мс",
	"<50мс",
	"ИИ DENTA и голос",
	"JSON-пакет",
	"idempotency",
	"snapshot v2",
];

function extractVisibleText(html: string): string {
	return html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function readHeaderValue(init: RequestInit | undefined, key: string): string | null {
	const raw = init?.headers;
	if (!raw) return null;
	if (raw instanceof Headers) return raw.get(key);
	if (Array.isArray(raw)) {
		const found = raw.find(([k]) => k.toLowerCase() === key.toLowerCase());
		return found ? found[1] : null;
	}
	const record = raw as Record<string, string | undefined>;
	const matchedKey = Object.keys(record).find((k) => k.toLowerCase() === key.toLowerCase());
	return matchedKey ? (record[matchedKey] ?? null) : null;
}

describe("UX-C1C4: AI Configurator, Skills, Auto-Wiring & IT-Admin MCP Hub", () => {
	it("1. c1c4ConfiguratorApi sends UUIDv7 Idempotency-Key, normalizes mcp vault group and throws on errors", async () => {
		const calls: Array<{ url: string; method: string; body: unknown; idempotencyKey: string | null }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
			const idempotencyKey = readHeaderValue(init, "Idempotency-Key");
			calls.push({ url, method, body, idempotencyKey });

			if (url.includes("/api/agent/configurator/preview-diff")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							changedCount: 1,
							diffs: [
								{
									key: "billing.loyalty.birthday_discount_percent",
									titleRu: "Скидка ко дню рождения пациента (%)",
									scopeType: "org",
									scopeId: null,
									oldValue: 0,
									newValue: 10,
									changed: true,
									isSecret: false,
									saveMode: "instant",
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/configurator/apply-batch")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							batchId: "01950000-0000-7000-8000-000000000001",
							updatedCount: 1,
							updatedKeys: ["billing.loyalty.birthday_discount_percent"],
							diffs: [],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/configurator/rollback")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							revertedCount: 1,
							revertBatchId: "01950000-0000-7000-8000-000000000002",
							revertedKeys: ["billing.loyalty.birthday_discount_percent"],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/settings/v2/secrets")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							secret: {
								id: "sec-1",
								secretKey: "mcp.bridge.token",
								providerGroup: "network",
								maskedHint: "••••9876",
							},
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/mcp/import-config")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							importedCount: 1,
							skippedCount: 0,
							servers: [],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/mcp/calendar-rf/discover")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							server: {
								id: "mcp-cal-1",
								slug: "calendar-rf",
								title: "Календарь РФ",
								transportType: "cloud_streamable_http",
								endpointUrl: "https://cal.example.ru/mcp",
								argsJson: [],
								envSecretKeysJson: [],
								allowedEgressHosts: [],
								toolMode: "lazy",
								isPrivateLanAllowed: false,
								autoWiringRuleJson: {},
								cachedToolsJson: [{ name: "list_slots" }],
								cachedResourcesJson: [{ uri: "calendar://slots/today", name: "Слоты" }],
								cachedPromptsJson: [{ name: "today_summary" }],
								isEnabled: true,
							},
							discovery: {
								tools: [{ name: "list_slots" }],
								resources: [{ uri: "calendar://slots/today", name: "Слоты" }],
								prompts: [{ name: "today_summary" }],
								instructions: null,
							},
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/mcp/calendar-rf/resources")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							serverSlug: "calendar-rf",
							uri: "calendar://slots/today",
							estimatedTokens: 12,
							truncated: false,
							wrappedOutput: "10:00 — свободен",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/mcp/calendar-rf/prompts")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							serverSlug: "calendar-rf",
							promptName: "today_summary",
							estimatedTokens: 14,
							truncated: false,
							wrappedOutput: "Свободных окон сегодня: 4",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/usage-buckets")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							buckets: [
								{
									costBucket: "copilot",
									requestsCount: 12,
									promptTokens: 4500,
									completionTokens: 1200,
									costKopecks: 1850,
								},
							],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/tier0/route")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							matched: true,
							bypassLlm: true,
							intentKind: "ndfl_deduction_calc",
							confidence: 1,
							tokensSpent: 0,
							parsedPayload: { refundKopecks: 1300000 },
							responseTextRu: "Вычет: 13 000 ₽",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/mcp/calendar-rf/call")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							serverSlug: "calendar-rf",
							toolName: "find_slots",
							isError: false,
							estimatedTokens: 24,
							truncated: false,
							wrappedOutput: "10:00, 14:30",
							rawPrunedText: "10:00, 14:30",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/agent/offload-research")) {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							ok: true,
							model: "gemini-3.5-flash-lite",
							provider: "agentrouter",
							mode: "lite_model",
							summaryText: "Краткая сводка готова",
							estimatedTokens: 18,
							truncated: false,
							promptTokens: 120,
							completionTokens: 18,
							costKopecks: 5,
							costKopecksExact: "5",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: false, error: "Forbidden" }), { status: 403 });
		}) as typeof fetch;

		const preview = await previewConfiguratorDiff({
			patches: [{ key: "billing.loyalty.birthday_discount_percent", value: 10 }],
		});
		assert.equal(preview.changedCount, 1);
		assert.equal(preview.diffs[0]?.newValue, 10);

		const applied = await applyConfiguratorBatch({
			patches: [{ key: "billing.loyalty.birthday_discount_percent", value: 10 }],
			reason: "Акция ко Дню Рождения",
		});
		assert.equal(applied.updatedCount, 1);

		const rollback = await rollbackConfiguratorBatch({ auditId: applied.batchId });
		assert.equal(rollback.revertedCount, 1);

		const savedSecret = await saveSecretDirectToVault({
			secretKey: "mcp.bridge.token",
			providerGroup: "mcp",
			plaintextValue: "super-secret-value-9876",
		});
		assert.equal(savedSecret.maskedHint, "••••9876");

		const vaultCall = calls.find((c) => c.url.includes("/api/settings/v2/secrets"));
		assert.ok(vaultCall?.idempotencyKey && vaultCall.idempotencyKey.length >= 32);
		assert.equal(
			(vaultCall?.body as { providerGroup?: string; changeSource?: string } | null)?.providerGroup,
			"network",
		);
		assert.equal(
			(vaultCall?.body as { changeSource?: string } | null)?.changeSource,
			"ai_copilot",
		);

		const imported = await importMcpConfigJson({
			mcpServers: {
				"calendar-rf": {
					url: "https://cal.example.ru/mcp",
					transport: "streamable_http",
				},
			},
		});
		assert.equal(imported.importedCount, 1);

		const discovered = await discoverMcpServer("calendar-rf");
		assert.equal(discovered.discovery.tools.length, 1);

		const resource = await readMcpResource("calendar-rf", "calendar://slots/today");
		assert.equal(resource.wrappedOutput, "10:00 — свободен");

		const promptRes = await getMcpPrompt("calendar-rf", "today_summary");
		assert.equal(promptRes.wrappedOutput, "Свободных окон сегодня: 4");

		const buckets = await fetchAiUsageBuckets();
		assert.equal(buckets[0]?.costKopecks, 1850);

		const tier0 = await routeTier0Command("ндфл 100000");
		assert.equal(tier0.bypassLlm, true);
		assert.equal(tier0.tokensSpent, 0);

		const mcpCall = await callMcpServerTool("calendar-rf", {
			toolName: "find_slots",
			arguments: { date: "2026-12-22" },
		});
		assert.equal(mcpCall.wrappedOutput, "10:00, 14:30");
		const mcpCallReq = calls.find((c) => c.url.includes("/api/agent/mcp/calendar-rf/call"));
		assert.ok(mcpCallReq?.idempotencyKey && mcpCallReq.idempotencyKey.length >= 32);

		const offload = await offloadAgentResearch({
			topic: "Клиническая сводка",
			rawContext: "Длинный клинический контекст для сжатия.",
			maxSummaryTokens: 400,
		});
		assert.equal(offload.mode, "lite_model");
		assert.equal(offload.summaryText, "Краткая сводка готова");

		// Strict error throw (no silent null / empty array)
		globalThis.fetch = (async (): Promise<Response> =>
			new Response(JSON.stringify({ ok: false, message: "Доступ запрещён" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(() => fetchAiUsageBuckets());
	});

	it("2. ConfigDiffPreviewCard & SecretInputSheet render inside DentaAssistantDrawer without raw keys or 8zg jargon", () => {
		const diffCardHtml = renderToStaticMarkup(
			React.createElement(ConfigDiffPreviewCard, {
				patches: [{ key: "billing.loyalty.birthday_discount_percent", value: 10 }],
				reason: "Скидка 10% ко Дню Рождения пациента",
				initialDiffs: [
					{
						key: "billing.loyalty.birthday_discount_percent",
						titleRu: "Скидка ко дню рождения пациента (%)",
						scopeType: "org",
						scopeId: null,
						oldValue: 0,
						newValue: 10,
						changed: true,
						isSecret: false,
						saveMode: "instant",
					},
				],
				showTechnicalKeys: false,
			}),
		);
		assert.ok(diffCardHtml.includes("data-testid=\"config-diff-preview-card\""));
		assert.ok(diffCardHtml.includes("Применить изменения"));
		assert.ok(diffCardHtml.includes("bg-[var(--primary)]"));
		assert.equal(
			diffCardHtml.includes("billing.loyalty.birthday_discount_percent"),
			false,
			"Clinical view must hide raw technical setting keys by default",
		);
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(diffCardHtml)), false);

		const itDiffCardHtml = renderToStaticMarkup(
			React.createElement(ConfigDiffPreviewCard, {
				patches: [{ key: "billing.loyalty.birthday_discount_percent", value: 10 }],
				initialDiffs: [
					{
						key: "billing.loyalty.birthday_discount_percent",
						titleRu: "Скидка ко дню рождения (%)",
						scopeType: "org",
						scopeId: null,
						oldValue: 0,
						newValue: 10,
						changed: true,
						isSecret: false,
						saveMode: "instant",
					},
				],
				showTechnicalKeys: true,
			}),
		);
		assert.ok(itDiffCardHtml.includes("billing.loyalty.birthday_discount_percent"));
		assert.ok(itDiffCardHtml.includes("Скрыть ключи"));

		// Verify SSE processor transforms apply_clinic_settings_batch and request_secret_input into structured message props
		const sseState: SseProcessState = {
			accumulatedText: "Подготовил настройку и запрос секретного ключа.",
			accumulatedThought: "",
			resolvedServerSessionId: "",
		};
		let capturedMessages: Array<{ configDiffProposal?: unknown; secretPrompt?: unknown }> = [];
		let detectedSecretKey = "";
		processCopilotSseEvent({
			event: "tool_result",
			data: {
				name: "apply_clinic_settings_batch",
				result: {
					patches: [{ key: "billing.loyalty.birthday_discount_percent", value: 10 }],
					diffs: [
						{
							key: "billing.loyalty.birthday_discount_percent",
							titleRu: "Скидка ко дню рождения (%)",
							scopeType: "org",
							scopeId: null,
							oldValue: 0,
							newValue: 10,
							changed: true,
							isSecret: false,
							saveMode: "instant",
						},
					],
				},
			},
			state: sseState,
			assistantMsgId: "msg-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			setAndTrackMessages: (updater) => {
				const base = [{ id: "msg-1", role: "assistant" as const, text: "", timestamp: "10:00" }];
				capturedMessages = typeof updater === "function" ? updater(base) : updater;
			},
			defaultToolName: "apply_clinic_settings_batch",
		});
		assert.ok(capturedMessages[0]?.configDiffProposal);

		processCopilotSseEvent({
			event: "tool_result",
			data: {
				name: "request_secret_input",
				result: {
					uiAction: "open_secret_vault_prompt",
					secretKey: "integrations.telegram.bot_token",
					providerGroup: "messengers",
					labelRu: "Токен бота уведомлений",
					messageRu: "Ключ сохранится напрямую в зашифрованный сейф клиники.",
				},
			},
			state: sseState,
			assistantMsgId: "msg-1",
			setActiveToolName: NOOP,
			setCurrentThought: NOOP,
			setActiveDiff: NOOP,
			addToolLog: NOOP,
			onSecretPromptDetected: (p) => {
				detectedSecretKey = p.secretKey;
			},
			setAndTrackMessages: (updater) => {
				const base = [{ id: "msg-1", role: "assistant" as const, text: "", timestamp: "10:00" }];
				capturedMessages = typeof updater === "function" ? updater(base) : updater;
			},
			defaultToolName: "request_secret_input",
		});
		assert.equal(detectedSecretKey, "integrations.telegram.bot_token");
		assert.ok(capturedMessages[0]?.secretPrompt);

		// Render inside live DentaAssistantDrawer tree
		const drawerHtml = renderToStaticMarkup(
			React.createElement(DentaAssistantDrawer, {
				isOpen: true,
				onClose: NOOP,
				initialTab: "dialog",
				initialMessages: [
					{
						id: "m-cfg-1",
						role: "assistant",
						text: "Готов применить скидку 10% ко дню рождения после вашего подтверждения.",
						timestamp: "11:00",
						citation: "Клинический протокол СтАР",
						configDiffProposal: {
							id: "cfg-1",
							patches: [{ key: "billing.loyalty.birthday_discount_percent", value: 10 }],
							initialDiffs: [
								{
									key: "billing.loyalty.birthday_discount_percent",
									titleRu: "Скидка ко дню рождения пациента (%)",
									scopeType: "org",
									scopeId: null,
									oldValue: 0,
									newValue: 10,
									changed: true,
									isSecret: false,
									saveMode: "instant",
								},
							],
						},
						secretPrompt: {
							secretKey: "integrations.telegram.bot_token",
							providerGroup: "messengers",
							labelRu: "Токен бота клиники",
						},
					},
				],
			}),
		);
		assert.ok(drawerHtml.includes("data-testid=\"config-diff-preview-card\""));
		assert.ok(drawerHtml.includes("data-testid=\"copilot-secret-prompt-card\""));
		assert.ok(drawerHtml.includes("Ввести секретный ключ"));
		assert.ok(drawerHtml.includes("Область действия"));
		assert.equal(drawerHtml.includes("Скоуп"), false);
		assert.equal(drawerHtml.includes("Клинический протокол СтАР"), false);
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(drawerHtml)), false);

		// Verify SecretInputSheet returns null cleanly when closed (SSR safe) & renders expected contract when open=false
		const closedSheet = renderToStaticMarkup(
			React.createElement(SecretInputSheet, {
				open: false,
				prompt: null,
				onClose: NOOP,
			}),
		);
		assert.equal(closedSheet, "");
	});

	it("3. AiAndVoiceSection & AiSkillsAndTasksPanels show PG18 skills/rules/Auto-Wiring/tasks with 0px MCP Hub", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const sampleSkills: AgentSkillDto[] = [
			{
				id: "sk-1",
				slug: "birthday-campaign-setup",
				title: "Настройка акций ко дню рождения",
				description: "Подбирает параметры программы лояльности с предпросмотром изменений.",
				scopeType: "organization",
				scopeId: null,
				activationMode: "context_matched",
				instructionMd: "# Лояльность",
				bundleFiles: [],
				autoWiringRule: { requiredFeatureFlags: ["billing"] },
				isBuiltin: true,
				isEnabled: true,
				autoWiredActive: true,
			},
		];
		const sampleRules: AgentRuleDto[] = [
			{
				id: "rl-1",
				layer: "org",
				title: "Тихий контроль аллергий",
				ruleMarkdown: "Показывать предупреждение об аллергии без блокировки сохранения.",
				activationMode: "always_on",
				contextMatchers: [],
				source: "owner_custom",
				isEnabled: true,
				reviewedByOwner: true,
			},
		];
		const sampleTasks: AgentScheduledTaskDto[] = [
			{
				id: "tsk-1",
				title: "Утренняя сводка приёмов врачу",
				cronExpression: "30 8 * * 1-5",
				sqlPrecheckKey: "precheck.missing_ids_today",
				promptTemplate: "Сформировать список приёмов и отметок об аллергиях.",
				skillId: null,
				maxCostKopecksPerRun: 500,
				maxDailyCostKopecks: 5000,
				spentTodayKopecks: 0,
				consecutiveFailures: 0,
				isEnabled: true,
				lastRunAt: null,
				lastStatus: "ok",
				lastSummaryRu: "Записей на сегодня: 8",
			},
		];

		qc.setQueryData(["c1c4", "agent", "skills"], sampleSkills);
		qc.setQueryData(["c1c4", "agent", "rules"], sampleRules);
		qc.setQueryData(["c1c4", "agent", "scheduled-tasks"], sampleTasks);

		const skillsHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AiSkillsAndTasksPanels, { view: "skills_rules" }),
			),
		);
		assert.ok(skillsHtml.includes("Настройка акций ко дню рождения"));
		assert.ok(skillsHtml.includes("Тихий контроль аллергий"));
		assert.ok(skillsHtml.includes("Автоподключение"));
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(skillsHtml)), false);

		const autoWiringHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AiSkillsAndTasksPanels, {
					view: "connections",
					getEffectiveSettingValue: (k) => (k === "imaging.enabled" ? false : true),
				}),
			),
		);
		assert.ok(autoWiringHtml.includes("data-testid=\"ai-connections-panel\""));
		assert.ok(autoWiringHtml.includes("Подключено · навыков: 1"));
		assert.ok(autoWiringHtml.includes("Раздел отключён в настройках"));
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(autoWiringHtml)), false);

		const tasksHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AiSkillsAndTasksPanels, { view: "tasks" }),
			),
		);
		assert.ok(tasksHtml.includes("Утренняя сводка приёмов врачу"));
		assert.ok(tasksHtml.includes("По будням в 08:30 (перед сменой)"));
		assert.ok(tasksHtml.includes("Записей на сегодня: 8"));
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(tasksHtml)), false);

		const mainAiHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AiAndVoiceSection, {
					resolvedSubTab: "assistant",
					renderRegistryList: () => null,
				}),
			),
		);
		assert.equal(mainAiHtml.includes("mcp_config.json"), false);
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(mainAiHtml)), false);
	});

	it("4. ItAdminConsoleSection 5th tab 'mcp' renders full MCP Hub, Inspector, SKILL.md, Hooks, Tasks & Usage Buckets with 0px RBAC for doctors", () => {
		assert.equal(canRoleUseItAdminMode("doctor"), false);
		assert.equal(canRoleUseItAdminMode("registrar"), false);
		assert.equal(canRoleUseItAdminMode("admin"), false);
		assert.equal(canRoleUseItAdminMode("owner"), true);
		assert.equal(canRoleUseItAdminMode("system_admin"), true);
		assert.equal(canRoleUseItAdminMode("head_doctor"), true);

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const sampleServers: ClinicMcpServerDto[] = [
			{
				id: "mcp-1",
				slug: "yandex-calendar",
				title: "Яндекс Календарь клиники",
				transportType: "cloud_streamable_http",
				endpointUrl: "https://mcp.yandex.example/sse",
				argsJson: [],
				envSecretKeysJson: [],
				allowedEgressHosts: ["mcp.yandex.example"],
				toolMode: "lazy",
				isPrivateLanAllowed: false,
				instructionsMd: "Сверяйте часовой пояс филиала",
				autoWiringRuleJson: {},
				cachedToolsJson: [{ name: "list_slots", description: "Список свободных окон" }],
				cachedResourcesJson: [{ uri: "cal://today", name: "Расписание на сегодня" }],
				cachedPromptsJson: [{ name: "daily_brief", description: "Сводка дня" }],
				lastHealthOk: true,
				isEnabled: true,
			},
		];
		const sampleHooks: AgentHookDto[] = [
			{
				id: "hk-1",
				hookEvent: "pre_tool_call",
				matcherToolOrTopic: "billing.*",
				actionType: "inject_context",
				actionPayloadJson: { contextText: "Проверять семейный депозит" },
				priority: 100,
				isEnabled: true,
			},
		];
		const sampleBuckets: AiUsageBucketDto[] = [
			{
				costBucket: "copilot",
				requestsCount: 25,
				promptTokens: 12000,
				completionTokens: 3400,
				costKopecks: 4290,
			},
		];
		const sampleTasks: AgentScheduledTaskDto[] = [
			{
				id: "tsk-1",
				title: "Проверка остатков материалов",
				cronExpression: "0 9 * * 1-5",
				sqlPrecheckKey: "precheck.overdue_lab_orders_24h",
				promptTemplate: "Проверить критические остатки на складе.",
				skillId: null,
				maxCostKopecksPerRun: 500,
				maxDailyCostKopecks: 5000,
				spentTodayKopecks: 0,
				consecutiveFailures: 0,
				isEnabled: true,
				lastRunAt: null,
				lastStatus: "ok",
				lastSummaryRu: "Дефицита не обнаружено",
			},
		];

		qc.setQueryData(["c1c4", "mcp", "servers"], sampleServers);
		qc.setQueryData(["c1c4", "agent", "skills"], []);
		qc.setQueryData(["c1c4", "agent", "hooks"], sampleHooks);
		qc.setQueryData(["c1c4", "agent", "scheduled-tasks"], sampleTasks);
		qc.setQueryData(["c1c4", "agent", "usage-buckets"], sampleBuckets);

		const mcpSectionHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminConsoleSection, {
					branches: [{ id: "br-1", name: "Центральный", address: null }],
					auditEntries: [],
					isAuditLoading: false,
					isRollingBack: false,
					onRollbackBatch: NOOP,
					renderRegistryList: () => null,
					initialTab: "mcp",
				}),
			),
		);
		assert.ok(mcpSectionHtml.includes("data-testid=\"it-admin-tab-mcp\""));
		assert.ok(mcpSectionHtml.includes("data-testid=\"it-admin-panel-mcp\""));
		assert.ok(mcpSectionHtml.includes("it-admin-mcp-import-btn"));
		assert.ok(mcpSectionHtml.includes("it-admin-mcp-discover-yandex-calendar"));
		assert.ok(mcpSectionHtml.includes("Яндекс Календарь клиники"));
		assert.ok(mcpSectionHtml.includes("HTTP-поток"));
		assert.ok(mcpSectionHtml.includes("max-md:!grid-cols-2"));
		assert.equal(mcpSectionHtml.includes("Обновлять уже существующие серверы с тем же slug"), false);

		const inspectorHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminMcpInspectorView, {
					servers: sampleServers,
					selectedSlug: "yandex-calendar",
					onSelectSlug: NOOP,
				}),
			),
		);
		assert.ok(inspectorHtml.includes("list_slots"));
		assert.ok(inspectorHtml.includes("cal://today"));
		assert.ok(inspectorHtml.includes("daily_brief"));
		assert.equal(inspectorHtml.includes("instructionsMd"), false);

		const skillsHooksHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminSkillsAndHooksView, {
					skills: [],
					hooks: sampleHooks,
				}),
			),
		);
		assert.ok(skillsHooksHtml.includes("Редактор инструкций навыков"));
		assert.ok(skillsHooksHtml.includes("Перед вызовом инструмента"));
		assert.equal(skillsHooksHtml.includes("SKILL.md"), false);
		assert.equal(skillsHooksHtml.includes("clinic_agent_hooks"), false);

		const tasksUsageHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminTasksAndUsageView, {
					tasks: sampleTasks,
					usageBuckets: sampleBuckets,
				}),
			),
		);
		assert.ok(tasksUsageHtml.includes("Просроченные наряды лаборатории"));
		assert.ok(tasksUsageHtml.includes("Расход ресурсов по контурам"));
		assert.equal(tasksUsageHtml.includes("по ведрам"), false);
		assert.equal(tasksUsageHtml.includes("agent_scheduled_tasks"), false);
		assert.equal(tasksUsageHtml.includes("/api/agent/usage-buckets"), false);
		assert.match(tasksUsageHtml, /42[,.]90/);

		for (const html of [mcpSectionHtml, inspectorHtml, skillsHooksHtml, tasksUsageHtml]) {
			for (const banned of IT_ADMIN_BANNED_8ZG_TERMS) {
				assert.equal(
					html.includes(banned),
					false,
					`IT-Admin MCP UI must not contain banned term "${banned}"`,
				);
			}
		}
	});

	it("5. SettingsWorkspaceShell renders unlocked 'Настроить с ИИ' CTA", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { currentView: "settings" } },
					React.createElement(SettingsWorkspaceShell, {
						activeStaffUser: { id: "u-owner", role: "owner", fullName: "Владелец Клиники" },
						settingsProps: {},
						logic: { setSettingsTab: NOOP },
						flags: {
							hasMarketingModule: true,
							hasAnalyticsModule: true,
							hasClinicalRules: true,
							hasInsuranceCoPay: true,
							hasBpmWorkflows: true,
						},
						organizationId: "11111111-1111-7111-8111-111111111111",
					}),
				),
			),
		);
		assert.ok(html.includes("data-testid=\"settings-ai-setup-chip\""));
		assert.ok(html.includes("Настроить с ассистентом"));
	});

	it("6. Wave F2 UI wiring: settings search, MCP tool call button, proactive pending mapper & prescription payload builder", () => {
		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		qc.setQueryData(["c1c4", "agent", "skills"], []);
		qc.setQueryData(["c1c4", "agent", "rules"], []);

		const skillsHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(AiSkillsAndTasksPanels, { view: "skills_rules" }),
			),
		);
		assert.ok(skillsHtml.includes('data-testid="ai-settings-search-panel"'));
		assert.ok(skillsHtml.includes('data-testid="ai-settings-search-input"'));
		assert.ok(skillsHtml.includes('data-testid="ai-settings-search-submit"'));
		assert.equal(CLINICAL_BANNED_8ZG_REGEX.test(extractVisibleText(skillsHtml)), false);

		const inspectorHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminMcpInspectorView, {
					servers: [
						{
							id: "mcp-2",
							slug: "calendar-rf",
							title: "Календарь",
							transportType: "cloud_streamable_http",
							argsJson: [],
							envSecretKeysJson: [],
							allowedEgressHosts: [],
							toolMode: "lazy",
							isPrivateLanAllowed: false,
							autoWiringRuleJson: {},
							cachedToolsJson: [{ name: "find_slots", description: "Поиск окон" }],
							cachedResourcesJson: [],
							cachedPromptsJson: [],
							isEnabled: true,
						},
					],
					selectedSlug: "calendar-rf",
					onSelectSlug: NOOP,
				}),
			),
		);
		assert.ok(inspectorHtml.includes('data-testid="it-admin-mcp-call-tool-find_slots"'));
		assert.ok(inspectorHtml.includes("Тестовый запуск"));

		const mappedPending = mapProactivePendingResponseToUiState({
			ok: true,
			alerts: [
				{
					id: "al-1",
					urgency: "URGENT",
					title: "Незаполненный дневник",
					description: "Закройте карту приёма.",
					timestamp: "2026-12-25T10:00:00.000Z",
					category: "unknown_custom_category",
					actions: [{ id: "a1", label: "Открыть", kind: "primary" }],
				},
			],
			hitlCards: [
				{
					approvalId: "ap-1",
					patientId: "pat-1",
					patientName: "Петрова А. И.",
					phone: null,
					intent: "Перенос",
					urgency: "CRITICAL",
					incomingSnippet: "Можно на завтра?",
					draftReply: "Да, свободно в 14:00.",
					channel: "telegram",
					confidenceScore: 0.91,
					category: "chairside_triage",
					metadata: {},
					createdAt: "2026-12-25T10:05:00.000Z",
				},
			],
		});
		assert.equal(mappedPending.alerts.length, 1);
		assert.equal(mappedPending.alerts[0]?.category, "clinical_alert");
		assert.equal(mappedPending.hitlCards.length, 1);
		assert.equal(mappedPending.hitlCards[0]?.channel, "telegram");
		assert.equal(mappedPending.hitlCards[0]?.phone, "");
		assert.equal(mappedPending.hitlCards[0]?.status, "pending");

		assert.equal(
			buildPrescriptionApiPayload({
				patientId: "not-a-uuid",
				formType: "standard",
				selectedDrugs: CANONICAL_DENTAL_DRUGS.slice(0, 2),
			}),
			null,
		);
		const validRx = buildPrescriptionApiPayload({
			patientId: "01945000-0000-7000-8000-000000000777",
			formType: "special",
			selectedDrugs: CANONICAL_DENTAL_DRUGS.slice(0, 5),
			diagnosisIcd10: "K04.0",
		});
		assert.ok(validRx);
		assert.equal(validRx.formType, "form_148_1_u_88");
		assert.equal(validRx.validityPeriod, "days_15");
		assert.equal(validRx.items.length, 3, "API schema caps items at 3 per prescription form");
	});
});
