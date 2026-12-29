import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SETTINGS_BY_KEY } from "@dental/shared/settings";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { useCopilotStore } from "../store/copilotStore";
import { AiAndVoiceSection } from "../features/settings-onboarding/sections/ai/AiAndVoiceSection";
import { DataBackupAuditSection } from "../features/settings-onboarding/sections/data/DataBackupAuditSection";
import { FinanceAndCashboxSection } from "../features/settings-onboarding/sections/finance/FinanceAndCashboxSection";
import { HardwareAndWorkstationSection } from "../features/settings-onboarding/sections/hardware/HardwareAndWorkstationSection";
import {
	BotMessagePreviewCard,
	CLINICAL_BOT_PRESETS,
	IntegrationsSection,
	TelegramStudioModal,
	buildZipArchive,
	generateBotSourceEntries,
} from "../features/settings-onboarding/sections/integrations";
import { SettingsRegistryFieldList } from "../features/settings-onboarding/shell/SettingsRegistryFieldList";
import { SettingsSectionContent } from "../features/settings-onboarding/shell/SettingsSectionContent";
import { SettingsWorkspaceShell } from "../features/settings-onboarding/shell/SettingsWorkspaceShell";
import {
	CANONICAL_TESTER_TARGETS,
	ClinicSecretVaultInput,
	ConnectionTesterCard,
	ConnectionTestersOverviewCard,
	buildVaultSecretsQueryKey,
	deleteVaultSecret,
	fetchTesterTargetsSummary,
	fetchVaultSecrets,
	inferSecretProviderGroup,
	runConnectionTest,
	sanitizeClinicalText,
	saveVaultSecret,
} from "../features/settings-onboarding/shared";
import { resolveActiveClinicQueryOrgId } from "../lib/query/clinicQueryKeys";

const BANNED_8ZG_WORDS = [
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
	"Google Cloud",
	"Google Gemini",
];

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
	setRuntimeDemoMode(null);
});

function withProviders(node: React.ReactElement, queryClient?: QueryClient): string {
	const qc =
		queryClient ??
		new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{
					value: {
						auth: {
							denteClinicalReadHeaders: () => ({ Accept: "application/json" }),
							denteClinicalMutationHeaders: () => ({ "Content-Type": "application/json" }),
						},
						dashboard: {
							clinicSettings: {
								profile: {
									organizationId: "11111111-1111-7111-8111-111111111111",
									clinicName: "Тест Стоматология",
								},
							},
						},
					} as Parameters<typeof AppLogicProvider>[0]["value"],
				},
				node,
			),
		),
	);
}

describe("Horizon-S4B: 10 Live Testers, Vault Secrets, Integrations, AI Center & Data/Audit (6Г)", () => {
	it("1. Все 10 серверных тестеров вызываются через POST /api/settings/v2/test-connection/:target с Idempotency-Key и без admin secret", async () => {
		assert.equal(CANONICAL_TESTER_TARGETS.length, 10);

		const recordedCalls: Array<{ url: string; method: string; headers: HeadersInit | undefined }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			recordedCalls.push({ url, method: init?.method ?? "GET", headers: init?.headers });
			return new Response(
				JSON.stringify({
					ok: true,
					data: {
						ok: true,
						status: "ok",
						latencyMs: 14,
						checkedAt: "2026-12-04T12:00:00.000Z",
						summaryRu: "Соединение установлено",
					},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		for (const target of CANONICAL_TESTER_TARGETS) {
			const result = await runConnectionTest(target, { channel: target });
			assert.equal(result.ok, true);
			assert.equal(result.status, "ok");
			assert.equal(result.summaryRu, "Соединение установлено");
		}

		assert.equal(recordedCalls.length, 10);
		for (const call of recordedCalls) {
			assert.equal(call.method, "POST");
			assert.ok(call.url.startsWith("/api/settings/v2/test-connection/"));
			const headersObj = new Headers(call.headers);
			assert.ok(headersObj.get("Idempotency-Key"), "Обязателен Idempotency-Key");
			assert.equal(headersObj.get("x-dente-admin-secret"), null);
		}
	});

	it("2. Connection tester честно выбрасывает HttpResponseError при 400/403/500 и никогда не возвращает фейковый успех", async () => {
		for (const statusCode of [400, 403, 500]) {
			globalThis.fetch = (async () =>
				new Response(
					JSON.stringify({ ok: false, message: `Ошибка канала ${statusCode}` }),
					{ status: statusCode, headers: { "Content-Type": "application/json" } },
				)) as typeof fetch;

			await assert.rejects(
				() => runConnectionTest("acquiring"),
				(err: unknown) =>
					err instanceof HttpResponseError &&
					err.status === statusCode &&
					err.message.includes(`Ошибка канала ${statusCode}`),
			);
		}

		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ message: "Таймаут опроса" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await assert.rejects(() => fetchTesterTargetsSummary(), HttpResponseError);
	});

	it("2b. ConnectionTesterCard в демо-режиме показывает спокойный статус «Недоступно в демо» без 403", () => {
		setRuntimeDemoMode(true);
		const html = withProviders(React.createElement(ConnectionTesterCard, { target: "dadata" }));
		assert.ok(html.includes("Недоступно в демо"), "В демо-режиме бейдж обязан показывать «Недоступно в демо»");
		assert.equal(html.includes("403"), false, "В демо-режиме не должно быть ошибки 403");
		setRuntimeDemoMode(false);
		const prodHtml = withProviders(React.createElement(ConnectionTesterCard, { target: "dadata" }));
		assert.ok(prodHtml.includes("Не проверялось"), "В рабочем режиме без истории проверок статус — «Не проверялось»");
	});

	it("3. ConnectionTesterCard рендерит все 10 целей без disabled кнопок, без Primary CTA заборов и без 8zg жаргона", () => {
		for (const target of CANONICAL_TESTER_TARGETS) {
			const html = withProviders(React.createElement(ConnectionTesterCard, { target }));
			assert.ok(html.includes(`data-testid="connection-tester-card-${target}"`));
			assert.ok(html.includes(`data-testid="connection-tester-btn-${target}"`));
			assert.equal(html.includes("disabled="), false);
			assert.equal(html.includes("bg-[var(--primary)] text-white"), false);
			for (const banned of BANNED_8ZG_WORDS) {
				assert.equal(
					html.includes(banned),
					false,
					`Tester ${target} must not expose dev jargon: ${banned}`,
				);
			}
		}

		const sanitized = sanitizeClinicalText("Шлюз WebSocket LLM UUID <50мс RAG ReAct");
		assert.equal(sanitized.includes("WebSocket"), false);
		assert.equal(sanitized.includes("LLM"), false);
		assert.equal(sanitized.includes("RAG"), false);
		assert.equal(sanitized.includes("<50мс"), false);
	});

	it("4. ClinicSecretVault API и компонент маскируют секреты (••••1234) и встраиваются в SettingsRegistryFieldList", async () => {
		const calls: Array<{ url: string; method: string }> = [];
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			calls.push({ url, method });
			if (method === "GET") {
				return new Response(
					JSON.stringify({
						ok: true,
						secrets: [
							{
								id: "sec-1",
								organizationId: "org-1",
								scopeType: "org",
								scopeId: null,
								secretKey: "ai.llm.gemini_api_key",
								providerGroup: "ai",
								maskedHint: "••••9876",
								lastVerifyOk: true,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (method === "PUT") {
				return new Response(
					JSON.stringify({
						ok: true,
						secret: {
							id: "sec-1",
							organizationId: "org-1",
							scopeType: "org",
							scopeId: null,
							secretKey: "ai.llm.gemini_api_key",
							providerGroup: "ai",
							maskedHint: "••••4321",
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		const loaded = await fetchVaultSecrets("ai");
		assert.equal(loaded[0]?.maskedHint, "••••9876");
		const saved = await saveVaultSecret({
			scopeType: "org",
			secretKey: "ai.llm.gemini_api_key",
			providerGroup: "ai",
			plaintextValue: "AIzaSyTestSecret4321",
		});
		assert.equal(saved.maskedHint, "••••4321");
		await deleteVaultSecret("sec-1");
		assert.equal(calls.length, 3);

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const orgId = resolveActiveClinicQueryOrgId();
		qc.setQueryData(buildVaultSecretsQueryKey(orgId, "ai"), loaded);

		const vaultHtml = withProviders(
			React.createElement(ClinicSecretVaultInput, {
				secretKey: "ai.llm.gemini_api_key",
				providerGroup: "ai",
				label: "Ключ ассистента",
			}),
			qc,
		);
		assert.ok(vaultHtml.includes("••••9876"));
		assert.equal(vaultHtml.includes("AIzaSyTestSecret"), false);

		assert.equal(inferSecretProviderGroup("ai.llm.gemini_api_key"), "ai");
		assert.equal(inferSecretProviderGroup("integrations.gov.dadata_api_key"), "lookup");
		assert.equal(inferSecretProviderGroup("integrations.telephony.api_key"), "telephony");

		const registryHtml = withProviders(
			React.createElement(SettingsRegistryFieldList, {
				sectionId: "ai",
				visibility: { role: "owner", clinicMode: "small_clinic" },
				scopeType: "org",
				highlightedKey: null,
				getEffectiveEntry: (key) => ({
					key,
					value: SETTINGS_BY_KEY[key]?.defaultValue ?? null,
					sourceScope: "default",
					isOverriddenAtActiveScope: false,
				}),
				onChangeValue: () => {},
				onResetToInherited: () => {},
			}),
			qc,
		);
		assert.ok(registryHtml.includes('data-testid="secret-vault-field-ai.llm.gemini_api_key"'));
		assert.equal(registryHtml.includes("Настраивается в сейфе секретов"), false);
	});

	it("5. Домен 7 (IntegrationsSection), BotZip и TelegramStudioModal рендерятся консолидированно и без legacy bloat", () => {
		const htmlMessengers = withProviders(
			React.createElement(IntegrationsSection, {
				resolvedSubTab: "messengers",
				flags: { hasMarketingModule: true, hasBpmWorkflows: true },
				clinicName: "Денте Плюс",
				getEffectiveSettingValue: (k) =>
					k === "integrations.telegram.public_webhook_base_url" ? "https://clinic.ru" : "",
				onChangeRegistryValue: () => {},
				renderRegistryList: () => null,
			}),
		);
		assert.ok(htmlMessengers.includes('data-testid="settings-domain-integrations"'));
		assert.ok(htmlMessengers.includes('data-testid="integrations-overview-grid"'));
		assert.ok(htmlMessengers.includes('data-testid="telegram-channel-panel"'));
		assert.ok(htmlMessengers.includes('data-testid="connection-tester-card-messengers"'));

		const htmlParams = withProviders(
			React.createElement(IntegrationsSection, {
				resolvedSubTab: "parameters",
				flags: {},
				renderRegistryList: () => null,
			}),
		);
		assert.ok(htmlParams.includes('data-testid="connection-tester-card-telephony"'));
		assert.ok(htmlParams.includes('data-testid="connection-tester-card-dadata"'));
		assert.ok(htmlParams.includes('data-testid="connection-tester-card-cloud_relay"'));

		const entries = generateBotSourceEntries({
			channel: "telegram",
			clinicName: "Клиника Тест",
			botToken: "123:ABC",
			welcomeText: "Здравствуйте!",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: true,
				priceFaq: true,
				adminEscalation: true,
			},
		});
		const zip = buildZipArchive(entries);
		assert.equal(zip[0], 0x50);
		assert.equal(zip[1], 0x4b);

		const modalHtml = withProviders(
			React.createElement(TelegramStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialChannel: "telegram",
			}),
		);
		assert.ok(modalHtml.includes('role="dialog"'));
		assert.ok(modalHtml.includes('data-testid="bot-message-preview-card"'));
		const closeButtons = modalHtml.match(/aria-label="Закрыть"/g) ?? [];
		assert.equal(closeButtons.length, 1);

		const previewHtml = withProviders(
			React.createElement(BotMessagePreviewCard, {
				preset: CLINICAL_BOT_PRESETS.solo_doctor,
				channel: "max",
				clinicName: "Клиника DENTE",
			}),
		);
		assert.equal(previewHtml.includes("1С:Медицина"), false);
		assert.ok(previewHtml.includes("MAX Мессенджер"));
	});

	it("6. Домен 8 (AiAndVoiceSection) поддерживает 152-ФЗ, BYOK + ai_voice тестер и имеет 0 дев-жаргона 8zg", () => {
		const changedKeys: Array<{ key: string; value: unknown }> = [];
		const html = withProviders(
			React.createElement(AiAndVoiceSection, {
				resolvedSubTab: "assistant",
				getEffectiveSettingValue: (k) =>
					k === "ai.privacy.mode" ? "rf_only" : k === "ai.privacy.strip_phi" ? true : undefined,
				onChangeRegistryValue: (key, value) => changedKeys.push({ key, value }),
				renderRegistryList: () => null,
			}),
		);
		assert.ok(html.includes('data-testid="settings-domain-ai"'));
		assert.ok(html.includes('data-testid="ai-152fz-privacy-card"'));
		assert.ok(html.includes('data-testid="ai-strip-phi-toggle"'));
		assert.ok(html.includes('data-testid="connection-tester-card-ai_voice"'));
		assert.ok(html.includes("Только РФ"));
		assert.ok(html.includes("Навыки и правила"));
		assert.ok(html.includes("Разделы"));
		assert.ok(html.includes("Задания"));
		assert.equal(html.includes("152-ФЗ"), false);
		for (const banned of BANNED_8ZG_WORDS) {
			assert.equal(html.includes(banned), false, `AiAndVoiceSection exposed 8zg word: ${banned}`);
		}
		assert.equal(changedKeys.length, 0);
	});

	it("7. Домен 9 (DataBackupAuditSection), Hardware, Finance & IT-Admin подключают оставшиеся тестеры без дублей", () => {
		const backupHtml = withProviders(
			React.createElement(DataBackupAuditSection, {
				resolvedSubTab: "backup",
				settingsProps: { organizationId: "org-1" },
				auditEntries: [],
				isAuditLoading: false,
				isRollingBack: false,
				onRollbackBatch: () => {},
				renderRegistryList: () => null,
			}),
		);
		assert.ok(backupHtml.includes('data-testid="settings-domain-data-backup"'));
		assert.ok(backupHtml.includes('data-testid="connection-tester-card-backup_storage"'));
		assert.ok(backupHtml.includes('data-testid="secret-vault-field-data.backup.s3_access_key"'));
		assert.ok(backupHtml.includes('data-testid="secret-vault-field-data.backup.s3_secret_key"'));
		assert.ok(backupHtml.includes('data-testid="persistence-panel"'));
		const vaultOccurrences = backupHtml.match(/data-testid="offline-vault-modal"/g) ?? [];
		assert.equal(vaultOccurrences.length, 1, "OfflineBackupVaultPanel не должен дублироваться");

		const historyHtml = withProviders(
			React.createElement(DataBackupAuditSection, {
				resolvedSubTab: "history",
				settingsProps: {},
				auditEntries: [
					{
						id: "aud-1",
						batchId: "batch-1",
						settingKey: "ai.privacy.mode",
						scopeType: "org",
						scopeId: "org-1",
						isSecret: false,
						oldValueJson: "disabled",
						newValueJson: "rf_only",
						actorUserId: "u-1",
						actorDisplayName: "Владелец",
						changeSource: "ui",
						reason: null,
						revertedAt: null,
						revertedByUserId: null,
						revertBatchId: null,
						createdAt: "2026-12-04T10:00:00.000Z",
					},
				],
				isAuditLoading: false,
				isRollingBack: false,
				onRollbackBatch: () => {},
				renderRegistryList: () => null,
			}),
		);
		assert.ok(historyHtml.includes('data-testid="settings-domain-data-history"'));
		assert.ok(historyHtml.includes("История изменений настроек"));
		assert.ok(historyHtml.includes('data-testid="btn-rollback-batch-batch-1"'));

		const hwHtml = withProviders(
			React.createElement(HardwareAndWorkstationSection, {
				resolvedSubTab: "devices",
				renderRegistryList: () => null,
			}),
		);
		assert.ok(hwHtml.includes('data-testid="connection-tester-card-kkt"'));
		assert.ok(hwHtml.includes('data-testid="connection-tester-card-printer"'));
		assert.ok(hwHtml.includes('data-testid="connection-tester-card-radiology_bridge"'));

		const finHtml = withProviders(
			React.createElement(FinanceAndCashboxSection, {
				resolvedSubTab: "cashbox",
				flags: {},
				renderRegistryList: () => null,
			}),
		);
		assert.ok(finHtml.includes('data-testid="connection-tester-card-acquiring"'));

		const overviewHtml = withProviders(React.createElement(ConnectionTestersOverviewCard));
		for (const target of CANONICAL_TESTER_TARGETS) {
			assert.ok(overviewHtml.includes(`data-testid="connection-tester-card-${target}"`));
		}
	});

	it("8. SettingsWorkspaceShell чип «Настроить с ИИ» открывает DentaAssistantDrawer и соблюдает RBAC", () => {
		const shellHtml = withProviders(
			React.createElement(SettingsWorkspaceShell, {
				activeStaffUser: { id: "u-owner", role: "owner", fullName: "Владелец" },
				settingsProps: {},
				logic: { setSettingsTab: () => {} },
				flags: { hasMarketingModule: true, hasBpmWorkflows: true },
				organizationId: "11111111-1111-7111-8111-111111111111",
			}),
		);
		assert.ok(shellHtml.includes('data-testid="settings-ai-setup-chip"'));
		assert.ok(shellHtml.includes("Настроить с ассистентом"));

		useCopilotStore.getState().setIsStudioOpen(false);
		useCopilotStore.getState().expandToStudio();
		assert.equal(useCopilotStore.getState().isStudioOpen, true);
		useCopilotStore.getState().setIsStudioOpen(false);

		const itAdminHtml = withProviders(
			React.createElement(SettingsSectionContent, {
				sectionId: "it_admin",
				activeSubTab: "console",
				onSelectSubTab: () => {},
				visibility: { role: "system_admin", clinicMode: "network_clinic", showItAdmin: true },
				settingsProps: {},
				logic: {},
				flags: {},
				scopeType: "org",
				highlightedKey: null,
				getEffectiveEntry: (k) => ({
					key: k,
					value: SETTINGS_BY_KEY[k]?.defaultValue ?? null,
					sourceScope: "default",
					isOverriddenAtActiveScope: false,
				}),
				onChangeRegistryValue: () => {},
				onResetRegistrySetting: () => {},
				auditEntries: [],
				isAuditLoading: false,
				isRollingBack: false,
				onRollbackBatch: () => {},
				showItAdminMeta: true,
			}),
		);
		assert.ok(itAdminHtml.includes('data-testid="connection-testers-overview-card"'));
		assert.ok(itAdminHtml.includes('data-testid="connection-tester-card-cloud_relay"'));
	});
});
