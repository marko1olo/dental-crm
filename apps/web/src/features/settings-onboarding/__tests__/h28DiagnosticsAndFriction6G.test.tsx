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
	clearLastComPortSearchStatus,
	exportScrubbedFrictionSnapshot,
	formatComPortSearchStatusText,
	getFrictionEvents,
	getFrictionSummary72h,
	getLastComPortSearchStatus,
	recordAbandonedModal,
	recordFormValidationError,
	recordIncompleteFirstLogin,
	recordKktComDisconnect,
	recordRageClickCandidate,
	recordSlowScreenLoad,
	saveLastComPortSearchStatus,
} from "../../../services/telemetry/zeroPhiFrictionTracker.js";
import { useClinicShellStore } from "../../../store/useClinicShellStore.js";
import { resolveSettingsRouteFromHash } from "../../../utils/routeUtils.js";
import { DataBackupAuditSection } from "../sections/data/DataBackupAuditSection.js";
import { HardwareAndWorkstationSection } from "../sections/hardware/HardwareAndWorkstationSection.js";
import {
	ClinicDiagnosticsPanel,
	canAccessClinicDiagnosticsPanel,
	extractComSearchStatusFromDesktopOutcome,
	humanizeSelfHealOutcomeMessage,
	readCurrentLowSpecEnabled,
	resolveFrictionCategoryActionMeta,
	toggleLowSpecModeFromDiagnostics,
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
	clearLastComPortSearchStatus();
	clearInMemoryStorageCache();
	useClinicShellStore.getState().setLowSpecMode(false);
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

	it("4. COM/USB auto-search status formats strictly in clinicTimezone, persists across clears of friction events, and scrubs PII", () => {
		const saved = saveLastComPortSearchStatus({
			state: "found_verified",
			port: "COM7",
			probeOk: true,
			statusCode: 200,
			checkedPortsCount: 2,
			checkedPorts: ["COM1", "COM7"],
			checkedAtIso: "2026-12-15T10:30:00.000Z",
			detailText: "Иванов Иван +7 916 555-44-33",
		});
		assert.equal(saved.detailText?.includes("Иванов"), false);
		assert.equal(saved.detailText?.includes("916"), false);

		// Clearing friction events does NOT wipe COM status; explicit clear does
		clearFrictionEvents();
		assert.equal(getLastComPortSearchStatus()?.port, "COM7");

		const moscowText = formatComPortSearchStatusText(saved, "Europe/Moscow");
		assert.equal(moscowText, "Найден порт COM7 · тест 200 OK · 13:30");

		const vladivostokText = formatComPortSearchStatusText(saved, "Asia/Vladivostok");
		assert.equal(vladivostokText, "Найден порт COM7 · тест 200 OK · 20:30");

		const notFoundText = formatComPortSearchStatusText(
			{
				state: "not_found",
				port: null,
				probeOk: false,
				statusCode: null,
				checkedPortsCount: 2,
				checkedPorts: ["COM1", "COM3"],
				checkedAtIso: "2026-12-15T10:30:00.000Z",
				detailText: null,
			},
			"Europe/Moscow",
		);
		assert.equal(notFoundText, "Касса не найдена (проверено: COM1, COM3) · 13:30");

		const desktopOnlyText = formatComPortSearchStatusText(
			{
				state: "desktop_only",
				port: null,
				probeOk: null,
				statusCode: null,
				checkedPortsCount: 0,
				checkedPorts: [],
				checkedAtIso: "2026-12-15T10:30:00.000Z",
				detailText: null,
			},
			"Europe/Moscow",
		);
		assert.equal(desktopOnlyText, "Доступно в приложении для ПК · 13:30");

		const extracted = extractComSearchStatusFromDesktopOutcome(
			{
				action: "rebind_usb_com",
				status: "repaired",
				message: "Перепривязан порт",
				port: "COM9",
				probeOk: true,
				statusCode: 200,
				checkedAtIso: "2026-12-15T10:30:00.000Z",
				checkedPortsCount: 1,
				checkedPorts: ["COM9"],
			},
			0,
			[],
			"2026-12-15T10:30:00.000Z",
		);
		assert.equal(extracted.state, "found_verified");
		assert.equal(extracted.port, "COM9");
		assert.equal(extracted.statusCode, 200);

		clearLastComPortSearchStatus();
		assert.equal(getLastComPortSearchStatus(), null);
	});

	it("5. Interactive friction rows route kkt_com_disconnect to hardware and toggle low-spec-mode for slow_screen_load", () => {
		const ownerCtx: SettingsVisibilityContext = {
			role: "owner",
			clinicMode: "clinic",
			isSoloDoctor: false,
		};

		const classes = new Set<string>();
		const attrs = new Map<string, string>();
		const prevDocument = globalThis.document;
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			value: {
				createElement: () => ({
					getContext: () => null,
				}),
				documentElement: {
					classList: {
						contains: (cls: string) => classes.has(cls),
						add: (cls: string) => classes.add(cls),
						remove: (cls: string) => classes.delete(cls),
					},
					getAttribute: (name: string) => attrs.get(name) ?? null,
					setAttribute: (name: string, val: string) => attrs.set(name, val),
					removeAttribute: (name: string) => attrs.delete(name),
				},
			},
		});

		try {
			assert.equal(readCurrentLowSpecEnabled(), false);
			const turnedOn = toggleLowSpecModeFromDiagnostics();
			assert.equal(turnedOn, true);
			assert.equal(classes.has("low-spec-mode"), true);
			assert.equal(attrs.get("data-low-spec"), "true");
			assert.equal(useClinicShellStore.getState().lowSpecMode, true);

			const turnedOff = toggleLowSpecModeFromDiagnostics();
			assert.equal(turnedOff, false);
			assert.equal(classes.has("low-spec-mode"), false);
			assert.equal(attrs.has("data-low-spec"), false);
			assert.equal(useClinicShellStore.getState().lowSpecMode, false);
		} finally {
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: prevDocument,
			});
		}

		const kktMeta = resolveFrictionCategoryActionMeta("kkt_com_disconnect", false);
		assert.equal(kktMeta.targetSection, "hardware");
		assert.equal(kktMeta.targetSubTab, "devices");
		assert.equal(kktMeta.targetHardwareDomain, "kkt");

		const humanizedRebind = humanizeSelfHealOutcomeMessage(
			"rebind_usb_com",
			"Диагностика 'rebind_usb_com' зафиксирована на сервере.",
		);
		assert.equal(humanizedRebind.includes("rebind_usb_com"), false);
		const humanizedDicom = humanizeSelfHealOutcomeMessage(
			"restart_dicom_scp",
			"DICOM SCP не запущен (требуется автостарт или локальный хост).",
		);
		assert.equal(humanizedDicom.includes("DICOM SCP"), false);

		const slowMetaOff = resolveFrictionCategoryActionMeta("slow_screen_load", false);
		assert.equal(slowMetaOff.isLowSpecToggle, true);
		assert.equal(slowMetaOff.actionLabel, "Включить");

		const slowMetaOn = resolveFrictionCategoryActionMeta("slow_screen_load", true);
		assert.equal(slowMetaOn.actionLabel, "Выключить");

		const summary = {
			windowStartedAtIso: "2026-12-10T09:00:00.000Z",
			windowEndsAtIso: "2026-12-13T09:00:00.000Z",
			isWithin72hWindow: true,
			remainingHours: 48,
			totalEventsCount: 3,
			categories: [
				{
					kind: "kkt_com_disconnect" as const,
					titleRu: "Обрывы связи с кассой",
					count: 1,
					lastOccurredAtIso: "2026-12-11T11:00:00.000Z",
				},
				{
					kind: "slow_screen_load" as const,
					titleRu: "Долгая загрузка экранов",
					count: 2,
					lastOccurredAtIso: "2026-12-11T11:05:00.000Z",
				},
			],
			recentEvents: [],
		};

		const comStatus = {
			state: "found_verified" as const,
			port: "COM7",
			probeOk: true,
			statusCode: 200,
			checkedPortsCount: 1,
			checkedPorts: ["COM7"],
			checkedAtIso: "2026-12-15T10:30:00.000Z",
			detailText: null,
		};

		const html = renderWithProviders(
			React.createElement(ClinicDiagnosticsPanel, {
				visibility: ownerCtx,
				clinicTimezone: "Europe/Moscow",
				initialFrictionSummary: summary,
				initialComSearchStatus: comStatus,
			}),
		);

		assert.ok(html.includes('data-testid="clinic-diag-kkt-com-status"'));
		assert.ok(html.includes("Найден порт COM7 · тест 200 OK · 13:30"));
		assert.ok(html.includes('data-testid="btn-clinic-diag-reset-com-status"'));
		assert.ok(html.includes('data-testid="clinic-friction-action-kkt_com_disconnect"'));
		assert.ok(html.includes('data-testid="clinic-friction-action-slow_screen_load"'));
		assert.ok(html.includes('data-testid="clinic-friction-low-spec-status"'));
		assert.ok(html.includes("Упрощённый режим для 4 ГБ ПК: выключен"));
		assert.ok(html.includes("Оборудование"));

		// Strictly 1 Primary CTA button even with interactive friction rows and reset button
		const primaryMatches = html.match(/<button[^>]*bg-\[var\(--primary\)\]/g) ?? [];
		assert.equal(primaryMatches.length, 1);

		const visibleText = stripTags(html);
		for (const banned of BANNED_8ZG_WORDS) {
			assert.equal(
				visibleText.toLowerCase().includes(banned.toLowerCase()),
				false,
				`Updated ClinicDiagnosticsPanel exposed banned 8zg term "${banned}"`,
			);
		}
	});
});
