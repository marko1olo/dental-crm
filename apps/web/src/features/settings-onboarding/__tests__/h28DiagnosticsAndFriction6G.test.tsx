import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage.js";
import {
	FRICTION_WINDOW_72H_MS,
	clearFrictionEvents,
	exportScrubbedFrictionSnapshot,
	getFrictionEvents,
	getFrictionSummary72h,
	recordAbandonedModal,
	recordFormValidationError,
	recordIncompleteFirstLogin,
	recordKktComDisconnect,
	recordRageClickCandidate,
	recordSlowScreenLoad,
} from "../../../services/telemetry/zeroPhiFrictionTracker.js";
import { resolveSettingsRouteFromHash } from "../../../utils/routeUtils.js";
import { DataBackupAuditSection } from "../sections/data/DataBackupAuditSection.js";
import { HardwareAndWorkstationSection } from "../sections/hardware/HardwareAndWorkstationSection.js";
import {
	ClinicDiagnosticsPanel,
	canAccessClinicDiagnosticsPanel,
} from "../sections/system/ClinicDiagnosticsPanel.js";
import { SettingsSectionContent } from "../shell/SettingsSectionContent.js";
import { getVisibleSubTabsForSection, type SettingsVisibilityContext } from "../shell/types.js";

const NOOP = () => {};

const BANNED_8ZG_WORDS = [
	"UUID",
	"IPC",
	"JSON",
	"DOM",
	"LLM",
	"RAG",
	"ReAct",
	"BiDi",
	"WebSocket",
	"indexeddb",
	"1 клик",
	"<50мс",
	"<300мс",
	"54-ФЗ",
	"ФФД",
	"043/у",
	"804н",
	"DENTETB2",
	"Ed25519",
	"Outbox",
];

function stripTags(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function renderWithProviders(element: React.ReactElement): string {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return renderToStaticMarkup(
		React.createElement(
			QueryClientProvider,
			{ client: qc },
			React.createElement(
				AppLogicProvider,
				{ value: { currentView: "settings" } },
				element,
			),
		),
	);
}

afterEach(() => {
	clearFrictionEvents();
	clearInMemoryStorageCache();
});

describe("H-28: Zero-PHI Friction Tracker & ClinicDiagnosticsPanel (W53 + W55)", () => {
	it("1. zeroPhiFrictionTracker records all 72h friction points, enforces thresholds, prunes after 72h, and strips all PII/secrets", () => {
		const baseMs = Date.parse("2026-12-10T09:00:00.000Z");
		clearFrictionEvents(baseMs);

		// Fast load (<2500ms) is ignored; slow load (>=2500ms) is recorded
		assert.equal(recordSlowScreenLoad("schedule", 800, baseMs), null);
		const slow = recordSlowScreenLoad("schedule_Иванов_Иван_+79991112233", 4200, baseMs + 1000);
		assert.ok(slow);
		assert.equal(slow.kind, "slow_screen_load");

		// KKT disconnect + incomplete login + form error with accidental PII/DSN
		recordKktComDisconnect({
			portHint: "COM4",
			protocol: "atol",
			errorCode: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig1234",
			nowMs: baseMs + 2000,
		});
		recordIncompleteFirstLogin({
			stageKey: "step_2_clinic_Смирнов_А._В.",
			reasonCode: "postgres://user:SecretDbPass@127.0.0.1:5432/dente",
			durationMs: 45_000,
			nowMs: baseMs + 3000,
		});
		recordFormValidationError({
			screenKey: "patient_form",
			formKey: "registration",
			fieldKey: "phone_89165554433_snils_112-233-445_95",
			errorCode: "K02.1 email: test@clinic.ru",
			nowMs: baseMs + 4000,
		});

		// Rage clicks: 3 clicks -> null; 4th click inside 2s -> recorded
		assert.equal(recordRageClickCandidate("btn_save", "visit", baseMs + 5000), null);
		assert.equal(recordRageClickCandidate("btn_save", "visit", baseMs + 5300), null);
		assert.equal(recordRageClickCandidate("btn_save", "visit", baseMs + 5600), null);
		const rage = recordRageClickCandidate("btn_save", "visit", baseMs + 5900);
		assert.ok(rage);
		assert.equal(rage.kind, "rage_click");

		// Abandoned modal: <15s ignored, >=15s recorded
		assert.equal(recordAbandonedModal({ screenKey: "cashbox", modalKey: "pay", openDurationMs: 5000, nowMs: baseMs + 6000 }), null);
		const abandoned = recordAbandonedModal({ screenKey: "cashbox", modalKey: "pay", openDurationMs: 28_000, nowMs: baseMs + 7000 });
		assert.ok(abandoned);

		const summary = getFrictionSummary72h(baseMs + 8000);
		assert.equal(summary.totalEventsCount, 9); // 1 slow + 1 kkt + 1 login + 1 form + 4 rage clicks count + 1 abandoned
		assert.equal(summary.isWithin72hWindow, true);
		assert.ok(summary.categories.length >= 5);

		const snapshotJson = JSON.stringify(exportScrubbedFrictionSnapshot(baseMs + 8000));
		for (const leaked of [
			"Иванов",
			"Смирнов",
			"9991112233",
			"89165554433",
			"112-233-445",
			"K02.1",
			"test@clinic.ru",
			"eyJhbGciOiJIUzI1NiJ9",
			"SecretDbPass",
		]) {
			assert.equal(
				snapshotJson.includes(leaked),
				false,
				`Friction snapshot leaked PII/secret: ${leaked}`,
			);
		}

		// After 72h + 10s, old events are pruned automatically
		const after72h = getFrictionEvents(baseMs + FRICTION_WINDOW_72H_MS + 10_000);
		assert.equal(after72h.length, 0);
	});

	it("2. Strict 0px role gating hides ClinicDiagnosticsPanel for multi-chair doctor/assistant/registrar/accountant, shows for owner & solo_doctor", () => {
		for (const deniedRole of ["doctor", "assistant", "registrar", "accountant", "manager"] as const) {
			const ctx: SettingsVisibilityContext = {
				role: deniedRole,
				clinicMode: "clinic",
				isSoloDoctor: false,
			};
			assert.equal(canAccessClinicDiagnosticsPanel(ctx), false, `Role ${deniedRole} must be denied`);

			const panelHtml = renderWithProviders(
				React.createElement(ClinicDiagnosticsPanel, { visibility: ctx }),
			);
			assert.equal(panelHtml, "", `ClinicDiagnosticsPanel must render 0px for ${deniedRole}`);

			const hwHtml = renderWithProviders(
				React.createElement(HardwareAndWorkstationSection, {
					resolvedSubTab: "parameters",
					visibility: ctx,
					renderRegistryList: () => null,
				}),
			);
			assert.equal(hwHtml.includes('data-testid="clinic-diagnostics-panel"'), false);

			const dataSubTabs = getVisibleSubTabsForSection("data", ctx);
			assert.equal(dataSubTabs.some((t) => t.id === "diagnostics"), false);
		}

		for (const allowedCtx of [
			{ role: "owner", clinicMode: "clinic", isSoloDoctor: false },
			{ role: "admin", clinicMode: "clinic", isSoloDoctor: false },
			{ role: "doctor", clinicMode: "solo_doctor", isSoloDoctor: true },
		] satisfies SettingsVisibilityContext[]) {
			assert.equal(canAccessClinicDiagnosticsPanel(allowedCtx), true);
			const dataSubTabs = getVisibleSubTabsForSection("data", allowedCtx);
			assert.equal(dataSubTabs.some((t) => t.id === "diagnostics"), true);
		}
	});

	it("3. ClinicDiagnosticsPanel renders 5 health lights, 1 Primary CTA, zero 8zg jargon, and integrates in Data & Hardware settings", () => {
		const ownerCtx: SettingsVisibilityContext = {
			role: "owner",
			clinicMode: "clinic",
			isSoloDoctor: false,
			flags: {
				hasMarketingModule: true,
				hasAnalyticsModule: true,
				hasClinicalRules: true,
				hasInsuranceCoPay: true,
				hasBpmWorkflows: true,
			},
		};

		const summary = {
			windowStartedAtIso: "2026-12-10T09:00:00.000Z",
			windowEndsAtIso: "2026-12-13T09:00:00.000Z",
			isWithin72hWindow: true,
			remainingHours: 48,
			totalEventsCount: 2,
			categories: [
				{
					kind: "kkt_com_disconnect" as const,
					titleRu: "Обрывы связи с кассой",
					count: 2,
					lastOccurredAtIso: "2026-12-11T11:00:00.000Z",
				},
			],
			recentEvents: [],
		};

		const dataHtml = renderWithProviders(
			React.createElement(DataBackupAuditSection, {
				resolvedSubTab: "diagnostics",
				visibility: ownerCtx,
				settingsProps: {},
				auditEntries: [],
				isAuditLoading: false,
				isRollingBack: false,
				onRollbackBatch: NOOP,
				renderRegistryList: () => null,
			}),
		);
		assert.ok(dataHtml.includes('data-testid="settings-domain-data-diagnostics"'));
		assert.ok(dataHtml.includes('data-testid="clinic-diagnostics-panel"'));

		const panelHtml = renderWithProviders(
			React.createElement(ClinicDiagnosticsPanel, {
				visibility: ownerCtx,
				initialFrictionSummary: summary,
			}),
		);
		assert.ok(panelHtml.includes("Диагностика и самовосстановление"));
		assert.ok(panelHtml.includes("Пакет диагностики без медданных"));
		assert.ok(panelHtml.includes('data-testid="clinic-diag-light-database"'));
		assert.ok(panelHtml.includes('data-testid="clinic-diag-light-kkt"'));
		assert.ok(panelHtml.includes('data-testid="clinic-diag-light-sync"'));
		assert.ok(panelHtml.includes('data-testid="clinic-diag-light-hardware"'));
		assert.ok(panelHtml.includes('data-testid="clinic-diag-light-friction"'));
		assert.ok(panelHtml.includes('data-testid="clinic-friction-summary-box"'));
		assert.ok(panelHtml.includes("Обрывы связи с кассой"));

		// Exactly 1 Primary CTA button
		const primaryMatches = panelHtml.match(/<button[^>]*bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(primaryMatches.length, 1, "Must contain strictly 1 Primary CTA button");
		assert.equal(panelHtml.includes("bg-white"), false, "No raw bg-white classes");

		const visibleText = stripTags(panelHtml);
		for (const banned of BANNED_8ZG_WORDS) {
			assert.equal(
				visibleText.toLowerCase().includes(banned.toLowerCase()),
				false,
				`ClinicDiagnosticsPanel exposed banned 8zg term "${banned}"`,
			);
		}

		// Route hash resolution for #settings/data?tab=diagnostics
		const resolved = resolveSettingsRouteFromHash("#settings/data?tab=diagnostics");
		assert.equal(resolved.section, "data");
		assert.equal(resolved.subTab, "diagnostics");

		// SettingsSectionContent renders diagnostics subtab for owner
		const sectionHtml = renderWithProviders(
			React.createElement(SettingsSectionContent, {
				sectionId: "data",
				activeSubTab: "diagnostics",
				onSelectSubTab: NOOP,
				visibility: ownerCtx,
				settingsProps: {},
				logic: { setSettingsTab: NOOP },
				flags: ownerCtx.flags,
				scopeType: "org",
				branches: [],
				highlightedKey: null,
				getEffectiveEntry: (key) => ({
					key,
					value: null,
					effectiveScope: "default",
					effectiveScopeId: null,
					valueVersion: 1,
					updatedAt: null,
				}),
				onChangeRegistryValue: NOOP,
				onResetRegistrySetting: NOOP,
				auditEntries: [],
				isAuditLoading: false,
				isRollingBack: false,
				onRollbackBatch: NOOP,
				showItAdminMeta: false,
			}),
		);
		assert.ok(sectionHtml.includes('data-testid="clinic-diagnostics-panel"'));
	});
});
