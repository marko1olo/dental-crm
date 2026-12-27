/**
 * apps/web/src/features/settings-onboarding/__tests__/s5bS6MobileAndItAdmin.test.tsx
 *
 * Wave S5-B + S6 Behavioral Tests:
 * 1. RBAC 0px IT-Admin visibility across non-privileged roles (doctor/assistant/registrar/admin)
 *    vs owner/system_admin/head_doctor.
 * 2. Full ItAdminConsoleSection tabs (vault/clone/queues/diagnostics) + zero 8zg dev-jargon.
 * 3. Config-as-Code & IT-Admin API roundtrips (Idempotency-Key headers, strict error throws, download blob).
 * 4. SovereignPresetConfirmModal downsizing protection (Mandate 8e unlocked CTA + checkbox).
 * 5. P2 branding rename ("ИИ-ассистент и голос", zero "ИИ DENTA и голос") + all 9 Settings sections.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	SETTINGS_SECTIONS,
	type ClinicConfigBundleV2,
	type ConfigAuditSnapshot,
	type SettingsSectionId,
	type SettingsStaffRole,
} from "@dental/shared/settings";
import { AuditLogsPanel } from "../../../AuditLogsPanel.js";
import { SecurityAudit152FzPanel } from "../../../components/settings/auditModules/AuditLogEventsTable.js";
import {
	ACTION_LABELS,
	normalizeAuditRow,
} from "../../../components/settings/auditModules/AuditLogFilterBar.js";
import { SovereignPresetConfirmModal } from "../../../components/onboarding/scalePresetsModules/SovereignPresetConfirmModal.js";
import { SOVEREIGN_PRESETS } from "../../../components/onboarding/scalePresetsModules/scalePresetsTypesAndConstants.js";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { HttpResponseError } from "../../../lib/apiResponseHandler.js";
import {
	applyConfigBundle,
	downloadSanitizedDiagnosticsBundle,
	exportConfigBundleAuditSnapshot,
	fetchConfigBundleAuditSnapshots,
	fetchConfigBundleExport,
	fetchOpsQueues,
	fetchOutboundWebhooks,
	fetchRestoreDrillRunsList,
	fetchWorkstationProfilesList,
	previewConfigBundleDiff,
	retryOpsQueueItem,
	rotateVaultSecrets,
	testOutboundWebhook,
	triggerRestoreDrillNow,
} from "../sections/it-admin/itAdminApi.js";
import { ItAdminBranchCloneTab } from "../sections/it-admin/ItAdminBranchCloneTab.js";
import { ItAdminConsoleSection } from "../sections/it-admin/ItAdminConsoleSection.js";
import { SettingsAuditHistoryPanel } from "../shell/SettingsAuditHistoryPanel.js";
import { SettingsSectionContent } from "../shell/SettingsSectionContent.js";
import { SettingsWorkspaceShell } from "../shell/SettingsWorkspaceShell.js";
import type { SettingsVisibilityContext } from "../shell/types.js";
import type { EffectiveSettingEntryDto } from "../shell/useSettingsV2.js";

const NOOP = () => {};
const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
});

const BANNED_8ZG_TERMS = [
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

function renderShellForRole(role: SettingsStaffRole): string {
	const qc = new QueryClient({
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
						currentView: "settings",
					},
				},
				React.createElement(SettingsWorkspaceShell, {
					activeStaffUser: { id: `user-${role}`, role, fullName: "Тест Сотрудник" },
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
}

function buildEffectiveEntry(key: string): EffectiveSettingEntryDto {
	return {
		key,
		value: null,
		effectiveScope: "default",
		effectiveScopeId: null,
		valueVersion: 1,
		updatedAt: null,
	};
}

describe("Wave S5-B + S6: Mobile HIG, IT-Admin Console & Config-as-Code", () => {
	it("1. IT-Admin toggle and console occupy 0px for doctor/assistant/registrar/admin and render for owner/system_admin/head_doctor", () => {
		for (const nonPrivileged of ["doctor", "assistant", "registrar", "admin"] as const) {
			const html = renderShellForRole(nonPrivileged);
			assert.equal(
				html.includes("settings-toggle-it-admin"),
				false,
				`Role ${nonPrivileged} must NOT see settings-toggle-it-admin (0px invariant)`,
			);
			assert.equal(
				html.includes("it-admin-console-section"),
				false,
				`Role ${nonPrivileged} must NOT render it-admin-console-section`,
			);
		}

		for (const privileged of ["owner", "system_admin", "head_doctor"] as const) {
			const html = renderShellForRole(privileged);
			assert.ok(
				html.includes("settings-toggle-it-admin"),
				`Role ${privileged} must have access to settings-toggle-it-admin`,
			);
		}
	});

	it("2. SettingsSectionContent renders full ItAdminConsoleSection across all 4 tabs without banned 8zg dev-jargon", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const visibility: SettingsVisibilityContext = {
			role: "owner",
			clinicMode: "network_clinic",
			isSoloDoctor: false,
			showItAdmin: true,
			flags: {
				hasMarketingModule: true,
				hasAnalyticsModule: true,
				hasClinicalRules: true,
				hasInsuranceCoPay: true,
				hasBpmWorkflows: true,
			},
		};

		const viaSectionHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { currentView: "settings" } },
					React.createElement(SettingsSectionContent, {
						sectionId: "it_admin",
						activeSubTab: "",
						onSelectSubTab: NOOP,
						visibility,
						settingsProps: {},
						logic: { setSettingsTab: NOOP },
						flags: visibility.flags,
						scopeType: "org",
						branches: [
							{ id: "br-1", name: "Центральный филиал", address: "ул. Ленина, 1" },
							{ id: "br-2", name: "Северный филиал", address: "пр. Мира, 15" },
						],
						highlightedKey: null,
						getEffectiveEntry: buildEffectiveEntry,
						onChangeRegistryValue: NOOP,
						onResetRegistrySetting: NOOP,
						auditEntries: [],
						isAuditLoading: false,
						isRollingBack: false,
						onRollbackBatch: NOOP,
						showItAdminMeta: true,
					}),
				),
			),
		);

		assert.ok(viaSectionHtml.includes('data-testid="it-admin-console-section"'));
		assert.ok(viaSectionHtml.includes('data-testid="it-admin-tab-vault"'));
		assert.ok(viaSectionHtml.includes('data-testid="it-admin-tab-clone"'));
		assert.ok(viaSectionHtml.includes('data-testid="it-admin-tab-queues"'));
		assert.ok(viaSectionHtml.includes('data-testid="it-admin-tab-diagnostics"'));
		assert.equal(viaSectionHtml.includes("Инженерная консоль администратора"), true);
		assert.equal(viaSectionHtml.includes("bg-white"), false);

		const expectedTabTestIds: Readonly<Record<"vault" | "clone" | "queues" | "diagnostics", string>> = {
			vault: "it-admin-secrets-tab",
			clone: "it-admin-branch-clone-tab",
			queues: "it-admin-queues-tab",
			diagnostics: "it-admin-diagnostics-tab",
		};

		for (const tab of ["vault", "clone", "queues", "diagnostics"] as const) {
			const tabHtml = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(ItAdminConsoleSection, {
						branches: [
							{ id: "br-1", name: "Центральный", address: null },
							{ id: "br-2", name: "Южный", address: null },
						],
						auditEntries: [],
						isAuditLoading: false,
						isRollingBack: false,
						onRollbackBatch: NOOP,
						renderRegistryList: () => React.createElement("div", null, "registry-slot"),
						initialTab: tab,
					}),
				),
			);
			assert.ok(tabHtml.includes(`data-testid="${expectedTabTestIds[tab]}"`));
			for (const banned of BANNED_8ZG_TERMS) {
				assert.equal(
					tabHtml.includes(banned),
					false,
					`IT-Admin tab "${tab}" must not contain banned UI jargon "${banned}"`,
				);
			}
		}
	});

	it("3. Shared settings registry uses 'ИИ-ассистент и голос' and all 9 core sections render inside SettingsSectionContent", () => {
		const aiMeta = SETTINGS_SECTIONS.find((s) => s.id === "ai");
		assert.ok(aiMeta);
		assert.equal(aiMeta.titleRu, "ИИ-ассистент и голос");
		assert.equal(
			SETTINGS_SECTIONS.some((s) => s.titleRu.includes("ИИ DENTA")),
			false,
		);

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const visibility: SettingsVisibilityContext = {
			role: "owner",
			clinicMode: "network_clinic",
			isSoloDoctor: false,
			showItAdmin: false,
			flags: {
				hasMarketingModule: true,
				hasAnalyticsModule: true,
				hasClinicalRules: true,
				hasInsuranceCoPay: true,
				hasBpmWorkflows: true,
			},
		};

		const coreSections: readonly SettingsSectionId[] = [
			"profile",
			"clinic",
			"team",
			"clinical",
			"finance",
			"hardware",
			"integrations",
			"ai",
			"data",
		];

		for (const sectionId of coreSections) {
			const html = renderToStaticMarkup(
				React.createElement(
					QueryClientProvider,
					{ client: qc },
					React.createElement(
						AppLogicProvider,
						{ value: { currentView: "settings" } },
						React.createElement(SettingsSectionContent, {
							sectionId,
							activeSubTab: "",
							onSelectSubTab: NOOP,
							visibility,
							settingsProps: {},
							logic: { setSettingsTab: NOOP },
							flags: visibility.flags,
							scopeType: "org",
							branches: [],
							highlightedKey: null,
							getEffectiveEntry: buildEffectiveEntry,
							onChangeRegistryValue: NOOP,
							onResetRegistrySetting: NOOP,
							auditEntries: [],
							isAuditLoading: false,
							isRollingBack: false,
							onRollbackBatch: NOOP,
							showItAdminMeta: false,
						}),
					),
				),
			);
			assert.ok(
				html.includes(`data-testid="settings-section-${sectionId}"`),
				`Section ${sectionId} must render settings-section-${sectionId}`,
			);
			assert.equal(html.includes("ИИ DENTA и голос"), false);
		}
	});

	it("4. SovereignPresetConfirmModal downsizing to solo_doctor keeps CTA enabled (8e) and renders explicit 44px chair reset checkbox", () => {
		const soloPreset = SOVEREIGN_PRESETS.find((p) => p.id === "solo_doctor");
		assert.ok(soloPreset);
		const html = renderToStaticMarkup(
			React.createElement(SovereignPresetConfirmModal, {
				confirmingPreset: soloPreset,
				currentPresetId: "small_clinic",
				isApplying: false,
				onClose: NOOP,
				onConfirm: NOOP,
			}),
		);
		assert.ok(html.includes('data-testid="checkbox-confirm-reset-chairs"'));
		assert.ok(html.includes("min-h-[44px]"));
		assert.ok(html.includes("Подтвердить и применить"));
		assert.equal(hasDisabledButtonAttr(html), false);
	});

	it("5. itAdminApi sends strict endpoints + Idempotency-Key on mutations and throws HttpResponseError on 500", async () => {
		const sampleBundle: ClinicConfigBundleV2 = {
			schemaVersion: 2,
			exportedAt: "2026-12-06T12:00:00.000Z",
			sourceOrganizationName: "Клиника DENTE",
			sourceBranchName: "Центральный",
			scope: "branch",
			settings: {
				"schedule.grid_step_minutes": 15,
			},
			requiredSecretKeys: ["integrations.telegram.bot_token"],
		};

		const requests: Array<{
			url: string;
			method: string;
			headers: Headers;
			body: string | null;
		}> = [];

		globalThis.fetch = async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const headers = new Headers(init?.headers);
			const body = typeof init?.body === "string" ? init.body : null;
			requests.push({ url, method, headers, body });

			if (url.startsWith("/api/settings/v2/config-bundle/export")) {
				return new Response(JSON.stringify({ ok: true, bundle: sampleBundle }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url === "/api/settings/v2/config-bundle/preview-diff") {
				return new Response(
					JSON.stringify({
						ok: true,
						targetScope: "branch",
						targetClinicId: "22222222-2222-7222-8222-222222222222",
						targetBranchName: "Южный",
						sourceBundle: sampleBundle,
						added: [
							{
								key: "schedule.grid_step_minutes",
								titleRu: "Шаг сетки расписания",
								section: "clinic",
								subsection: "schedule",
								riskLevel: "safe",
								currentValue: 30,
								nextValue: 15,
							},
						],
						changed: [],
						unchanged: [],
						skippedProtectedKeys: [],
						requiredSecretKeys: ["integrations.telegram.bot_token"],
						roleMatrixChanged: false,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/settings/v2/config-bundle/apply") {
				return new Response(
					JSON.stringify({
						ok: true,
						batchId: "33333333-3333-7333-8333-333333333333",
						targetScope: "branch",
						targetClinicId: "22222222-2222-7222-8222-222222222222",
						appliedCount: 1,
						appliedKeys: ["schedule.grid_step_minutes"],
						roleMatrixUpdated: false,
						skippedProtectedKeys: [],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/settings/v2/secrets/rotate") {
				return new Response(
					JSON.stringify({ ok: true, totalCount: 3, rotatedCount: 3 }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.startsWith("/api/system/ops/queues?")) {
				return new Response(
					JSON.stringify({
						summaries: [{ domain: "fiscal", pendingCount: 1, failedOrDlqCount: 1 }],
						items: [
							{
								domain: "fiscal",
								id: "job-1",
								title: "Чек ККТ #42",
								status: "dlq",
								attempts: 3,
								maxAttempts: 3,
								lastError: "OFD timeout",
								createdAt: "2026-12-06T11:00:00.000Z",
								updatedAt: null,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/system/ops/queues/fiscal/job-1/retry") {
				return new Response(
					JSON.stringify({ ok: true, domain: "fiscal", id: "job-1", newStatus: "pending" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/platform/webhooks") {
				return new Response(
					JSON.stringify({
						subscriptions: [
							{
								id: "wh-1",
								targetUrl: "https://example.invalid/hook",
								eventTypes: ["appointment.created"],
								isActive: true,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/platform/webhooks/wh-1/test") {
				return new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url === "/api/settings/v2/workstations") {
				return new Response(
					JSON.stringify({
						ok: true,
						workstations: [
							{
								id: "ws-1",
								deviceFingerprint: "fp-1",
								displayName: "Ресепшен 1",
								platform: "win32",
								clinicId: null,
								chairId: null,
								nodeRole: "client_workstation",
								hardwareTier: "balanced",
								lowSpecOverride: "auto",
								lanIp: "192.168.1.25",
								appVersion: "2.4.0",
								isActive: true,
								lastSeenAt: "2026-12-06T11:50:00.000Z",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.startsWith("/api/fleet/restore-drill/runs")) {
				return new Response(
					JSON.stringify({
						runs: [
							{
								id: "run-1",
								status: "passed",
								verifiedTableCount: 42,
								totalTableCount: 42,
								authTagVerified: true,
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/fleet/restore-drill/run") {
				return new Response(
					JSON.stringify({ ok: true, deferred: false, status: "passed", message: "Проверка завершена" }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/system/diagnostics-bundle") {
				return new Response("PK-mock", {
					status: 200,
					headers: { "Content-Type": "application/zip" },
				});
			}
			return new Response(JSON.stringify({ error: "NotMocked" }), { status: 404 });
		};

		const exported = await fetchConfigBundleExport("22222222-2222-7222-8222-222222222222");
		assert.equal(exported.schemaVersion, 2);

		const diff = await previewConfigBundleDiff({
			sourceBundle: exported,
			targetClinicId: "22222222-2222-7222-8222-222222222222",
		});
		assert.equal(diff.added.length, 1);

		const applyRes = await applyConfigBundle({
			targetClinicId: "22222222-2222-7222-8222-222222222222",
			selectedKeys: ["schedule.grid_step_minutes"],
			bundle: exported,
		});
		assert.equal(applyRes.appliedCount, 1);
		assert.ok(applyRes.batchId);

		const rotRes = await rotateVaultSecrets();
		assert.equal(rotRes.rotatedCount, 3);

		const queues = await fetchOpsQueues("fiscal");
		assert.equal(queues.items[0]?.id, "job-1");
		const retried = await retryOpsQueueItem("fiscal", "job-1");
		assert.equal(retried.newStatus, "pending");

		const hooks = await fetchOutboundWebhooks();
		assert.equal(hooks.length, 1);
		await testOutboundWebhook("wh-1");

		const workstations = await fetchWorkstationProfilesList();
		assert.equal(workstations[0]?.displayName, "Ресепшен 1");
		const runs = await fetchRestoreDrillRunsList();
		assert.equal(runs[0]?.status, "passed");
		const drillRes = await triggerRestoreDrillNow();
		assert.equal(drillRes.status, "passed");
		await downloadSanitizedDiagnosticsBundle();

		const applyReq = requests.find((r) => r.url === "/api/settings/v2/config-bundle/apply");
		assert.ok(applyReq?.headers.get("Idempotency-Key"));
		const retryReq = requests.find((r) => r.url === "/api/system/ops/queues/fiscal/job-1/retry");
		assert.ok(retryReq?.headers.get("Idempotency-Key"));
		const bundleReq = requests.find((r) => r.url === "/api/system/diagnostics-bundle");
		assert.ok(bundleReq?.headers.get("Idempotency-Key"));

		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Внутренняя ошибка сервера" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => fetchOpsQueues("all"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
	});

	it("6. ConfigAuditSnapshot API, ItAdminBranchCloneTab, SettingsAuditHistoryPanel & Owner Audit UI render 1-line BEFORE->AFTER without 8zg jargon", async () => {
		const sampleSnapshot: ConfigAuditSnapshot = {
			batchId: "33333333-3333-7333-8333-333333333333",
			targetScope: "branch",
			targetClinicId: "22222222-2222-7222-8222-222222222222",
			targetBranchName: "Филиал Южный",
			sourceOrganizationName: "Клиника DENTE",
			sourceBranchName: "Филиал Эталон",
			actorUserId: "44444444-4444-7444-8444-444444444444",
			actorDisplayName: "Орлов А.В.",
			appliedAt: "2026-12-06T14:20:00.000Z",
			appliedCount: 2,
			roleMatrixUpdated: false,
			revertedAt: null,
			revertBatchId: null,
			reason: "Клонирование настроек в филиал «Филиал Южный»",
			summaryLineRu:
				"Клонирование в филиал «Филиал Южный» (2 изм.): Начало рабочего дня: 10:00 → 08:00; Окончание рабочего дня: По умолчанию → 21:30",
			added: [
				{
					key: "schedule.workday.end_time",
					titleRu: "Окончание рабочего дня",
					section: "clinic",
					subsection: "schedule",
					riskLevel: "safe",
					beforeValue: "20:00",
					afterValue: "21:30",
					beforeTextRu: "20:00",
					afterTextRu: "21:30",
				},
			],
			changed: [
				{
					key: "schedule.workday.start_time",
					titleRu: "Начало рабочего дня",
					section: "clinic",
					subsection: "schedule",
					riskLevel: "safe",
					beforeValue: "10:00",
					afterValue: "08:00",
					beforeTextRu: "10:00",
					afterTextRu: "08:00",
				},
			],
			skippedProtectedCount: 1,
		};

		globalThis.fetch = async (input) => {
			const url = String(input);
			if (url.startsWith("/api/settings/v2/config-bundle/audit-snapshots?")) {
				return new Response(JSON.stringify({ ok: true, snapshots: [sampleSnapshot] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (url.includes("/export?format=markdown")) {
				return new Response(
					JSON.stringify({
						ok: true,
						format: "markdown",
						fileName: "dente-config-diff-2026-12-06.md",
						content: "# Отчёт об изменении конфигурации клиники\n\n10:00 → 08:00",
						snapshot: sampleSnapshot,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ error: "NotMocked" }), { status: 404 });
		};

		const snapshots = await fetchConfigBundleAuditSnapshots({ limit: 10 });
		assert.equal(snapshots.length, 1);
		assert.equal(snapshots[0]?.summaryLineRu, sampleSnapshot.summaryLineRu);

		const exported = await exportConfigBundleAuditSnapshot(
			sampleSnapshot.batchId,
			"markdown",
		);
		assert.equal(exported.fileName, "dente-config-diff-2026-12-06.md");

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const cloneHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(ItAdminBranchCloneTab, {
					branches: [
						{ id: "br-1", name: "Эталон", address: null },
						{ id: "br-2", name: "Филиал Южный", address: null },
					],
					onRollbackBatch: NOOP,
					isRollingBack: false,
					initialSnapshots: [sampleSnapshot],
				}),
			),
		);

		assert.ok(cloneHtml.includes('data-testid="clone-audit-snapshots-card"'));
		assert.ok(cloneHtml.includes(sampleSnapshot.summaryLineRu));
		assert.ok(cloneHtml.includes("Скачать отчёт"));
		assert.ok(cloneHtml.includes("Филиал Южный"));
		assert.equal(cloneHtml.includes("Филиал «Филиал Южный»"), false);
		assert.ok(
			cloneHtml.includes(
				`data-testid="btn-rollback-snapshot-${sampleSnapshot.batchId}"`,
			),
		);
		for (const banned of BANNED_8ZG_TERMS) {
			assert.equal(
				cloneHtml.includes(banned),
				false,
				`ItAdminBranchCloneTab must not contain banned term "${banned}"`,
			);
		}

		const historyHtml = renderToStaticMarkup(
			React.createElement(SettingsAuditHistoryPanel, {
				isLoading: false,
				isRollingBack: false,
				onRollbackBatch: NOOP,
				entries: [
					{
						id: "e1",
						batchId: sampleSnapshot.batchId,
						scopeType: "branch",
						scopeId: "22222222-2222-7222-8222-222222222222",
						settingKey: "schedule.workday.start_time",
						isSecret: false,
						oldValueJson: "10:00",
						newValueJson: "08:00",
						changeSource: "branch_clone",
						actorUserId: sampleSnapshot.actorUserId,
						actorDisplayName: "Орлов А.В.",
						reason: "Клонирование настроек в филиал «Филиал Южный»",
						revertedAt: null,
						revertedByUserId: null,
						revertBatchId: null,
						createdAt: "2026-12-06T14:20:00.000Z",
					},
				],
			}),
		);
		assert.ok(
			historyHtml.includes(
				`data-testid="history-clone-batch-${sampleSnapshot.batchId}"`,
			),
		);
		assert.ok(historyHtml.includes("10:00 → 08:00"));
		assert.ok(historyHtml.includes("Скачать отчёт"));
		assert.ok(historyHtml.includes("Филиал Южный"));
		assert.equal(historyHtml.includes("Филиал «Филиал Южный»"), false);
		assert.ok(
			historyHtml.includes(`data-testid="btn-rollback-batch-${sampleSnapshot.batchId}"`),
		);
		for (const banned of BANNED_8ZG_TERMS) {
			assert.equal(
				historyHtml.includes(banned),
				false,
				`SettingsAuditHistoryPanel must not contain banned term "${banned}"`,
			);
		}

		// Owner audit tab components: AuditLogsPanel (no banned "uuid" placeholder), FilterBar & SecurityAudit152FzPanel
		const auditPanelHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				React.createElement(AuditLogsPanel),
			),
		);
		assert.ok(auditPanelHtml.includes('data-testid="audit-logs-panel"'));
		assert.ok(auditPanelHtml.includes('data-testid="audit-logs-search"'));
		assert.ok(auditPanelHtml.includes('data-testid="audit-logs-export"'));
		assert.equal(auditPanelHtml.includes('placeholder="uuid"'), false);
		assert.equal(auditPanelHtml.includes("Номер пакета"), false);

		assert.equal(
			ACTION_LABELS["config_bundle.apply"]?.label,
			"Клонирование и обновление настроек",
		);
		const normalized = normalizeAuditRow({
			id: "ev-1",
			action: "config_bundle.apply",
			entityType: "config_bundle",
			entityId: sampleSnapshot.batchId,
			reason: sampleSnapshot.summaryLineRu,
			createdAt: "2026-12-06T14:20:00.000Z",
		});
		assert.equal(normalized.actionType, "config_bundle.apply");
		assert.equal(normalized.reason, sampleSnapshot.summaryLineRu);

		const secAuditHtml = renderToStaticMarkup(
			React.createElement(SecurityAudit152FzPanel, {
				auditEvents: [
					{
						id: "ev-1",
						organizationId: "11111111-1111-7111-8111-111111111111",
						actorUserId: sampleSnapshot.actorUserId,
						entityType: "config_bundle",
						entityId: sampleSnapshot.batchId,
						action: "config_bundle.apply",
						reason: sampleSnapshot.summaryLineRu,
						createdAt: "2026-12-06T14:20:00.000Z",
					},
				],
				onOpenAuditTrailModal: NOOP,
			}),
		);
		assert.ok(secAuditHtml.includes("Клонирование и обновление настроек"));
		assert.ok(secAuditHtml.includes(sampleSnapshot.summaryLineRu));
	});
});
