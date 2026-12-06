/**
 * apps/web/src/components/settings/__tests__/m5CleanupAndClinicLookup6G.test.tsx
 *
 * 6G verification suite for M5-Cleanup & S2-B/S3-B:
 * - Canonical clinic public lookup API (POST /api/settings/v2/clinic-public-lookup)
 * - SettingsClinicLegalSection & deriveMigrationSettings suggestion summary/apply roundtrip
 * - DataBackupAuditSection renders canonical MigrationWizard without legacy SettingsImportsTab
 * - useOnboardingStore & SovereignScalePresetsCard live state transitions
 */

import type { ClinicPublicLookupResponse } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataBackupAuditSection } from "../../../features/settings-onboarding/sections/data/DataBackupAuditSection";
import {
	inferRussianTimezoneFromClinicRequisites,
	lookupClinicByInnOrQueryV2,
} from "../../../features/settings-onboarding/onboarding/onboardingV2Api";
import { deriveMigrationSettings } from "../../../hooks/settingsDerivations/migrationDerivations";
import { useMigrationQueries } from "../../../hooks/domains/useMigrationQueries";
import { useOnboardingStore } from "../../../store/onboardingStore";
import { SovereignScalePresetsCard } from "../../onboarding/SovereignScalePresetsCard";
import { SettingsClinicLegalSection } from "../clinic/SettingsClinicLegalSection";
import { clinicPublicLookupFieldLabels } from "../SettingsViewHelpers";

const SAMPLE_LOOKUP_RESPONSE: ClinicPublicLookupResponse = {
	version: "dental-crm-clinic-public-lookup-v1",
	generatedAt: "2026-12-06T12:00:00.000Z",
	providerStatus: "ready",
	provider: "dadata",
	safeQuery: "7707083893",
	suggestions: [
		{
			source: "dadata",
			confidence: 0.99,
			fields: {
				inn: "7707083893",
				kpp: "770701001",
				ogrn: "1027700132195",
				legalName: "ООО «Стоматология Денте»",
				clinicName: "Стоматология Денте",
				address: "г. Москва, ул. Тверская, д. 10",
			},
			warnings: [],
		},
	],
	publicLookupTargets: [],
	warnings: [],
	nextAction: "apply_suggestion",
};

describe("M5-Cleanup: Dual-Stack removal & Clinic Lookup 6G", () => {
	const originalFetch = globalThis.fetch;

	afterEach(() => {
		globalThis.fetch = originalFetch;
		useOnboardingStore.getState().resetWizard();
		vi.restoreAllMocks();
	});

	it("lookupClinicByInnOrQueryV2 hits canonical /api/settings/v2/clinic-public-lookup and validates response", async () => {
		let requestedUrl = "";
		let requestedMethod = "";
		let requestedBody = "";

		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			requestedUrl = typeof input === "string" ? input : input.toString();
			requestedMethod = init?.method ?? "GET";
			requestedBody = typeof init?.body === "string" ? init.body : "";
			return new Response(JSON.stringify({ success: true, data: SAMPLE_LOOKUP_RESPONSE }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}) as typeof fetch;

		const result = await lookupClinicByInnOrQueryV2({
			inn: "7707-0838-93",
			clinicName: "Денте",
		});

		expect(requestedUrl).toBe("/api/settings/v2/clinic-public-lookup");
		expect(requestedMethod).toBe("POST");
		expect(JSON.parse(requestedBody)).toEqual({
			inn: "7707083893",
			clinicName: "Денте",
		});
		expect(result.suggestions).toHaveLength(1);
		expect(result.suggestions[0]?.fields.kpp).toBe("770701001");
		expect(inferRussianTimezoneFromClinicRequisites("7707083893", "")).toBe("Europe/Moscow");
	});

	it("lookupClinicByInnOrQueryV2 rejects non-OK HTTP status without silent fallback", async () => {
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ error: "UpstreamUnavailable", message: "Сервис недоступен" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			})) as typeof fetch;

		await expect(lookupClinicByInnOrQueryV2({ inn: "7707083893" })).rejects.toThrow(/Сервис недоступен/);
	});

	it("SettingsClinicLegalSection renders DaData suggestion and deriveMigrationSettings applies fields cleanly", () => {
		const draft: Record<string, unknown> = { inn: "7707083893" };
		const derived = deriveMigrationSettings({
			clinicProfileDraft: draft,
			clinicPublicLookup: SAMPLE_LOOKUP_RESPONSE,
			updateClinicProfileDraft: (key, value) => {
				draft[key] = value;
			},
		});

		const firstFields = derived.typedClinicPublicLookupSuggestions[0]?.fields ?? {};
		const summary = derived.clinicLookupSuggestionApplySummary(firstFields);
		expect(summary).toContain("Будет подставлено полей:");

		derived.applyClinicLookupSuggestion(firstFields);
		expect(draft.legalName).toBe("ООО «Стоматология Денте»");
		expect(draft.clinicName).toBe("Стоматология Денте");
		expect(draft.kpp).toBe("770701001");

		const html = renderToStaticMarkup(
			React.createElement(SettingsClinicLegalSection, {
				clinicProfileDraft: draft,
				updateClinicProfileDraft: () => {},
				saveClinicProfileFromDraft: () => {},
				clinicProfileSaveState: "saved",
				lookupClinicPublicProfile: () => {},
				isClinicPublicLookupLoading: false,
				clinicPublicLookup: derived.typedClinicPublicLookup,
				applyClinicLookupSuggestion: derived.applyClinicLookupSuggestion,
				humanizeMigrationText: (t: string) => t,
				clinicLookupSuggestionFieldEntries: derived.clinicLookupSuggestionFieldEntries,
				clinicPublicLookupFieldLabels,
			}),
		);

		expect(html).toContain("ООО «Стоматология Денте»");
		expect(html).toContain("7707083893");
		expect(html).not.toContain("SettingsImportsTab");
	});

	it("DataBackupAuditSection (imports tab) renders canonical MigrationWizard without legacy SettingsImportsTab spoiler", () => {
		const html = renderToStaticMarkup(
			React.createElement(DataBackupAuditSection, {
				resolvedSubTab: "imports",
				settingsProps: { organizationId: "org-test-1" },
				auditEntries: [],
				isAuditLoading: false,
				isRollingBack: false,
				onRollbackBatch: () => {},
				renderRegistryList: () => null,
			}),
		);

		expect(html).toContain("migration-wizard");
		expect(html).toContain("Перенос базы клиники");
		expect(html).not.toContain("Расширенный режим: Индивидуальный импорт");
		expect(html).not.toContain("smartImports");
	});

	it("useMigrationQueries exposes live migration routes and contains zero legacy /api/imports/smart/* calls", async () => {
		const calls: string[] = [];
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			calls.push(typeof input === "string" ? input : input.toString());
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		const queries = useMigrationQueries({
			clinicalMutationHeaders: (extra) => ({ ...(extra ?? {}) }),
			clinicalReadHeaders: (extra) => ({ ...(extra ?? {}) }),
		});

		await queries.discover();
		await queries.previewImport({ rawText: "Иванов;+79001112233", sourceKind: "custom_csv" });
		await queries.commitImport({ rawText: "Иванов;+79001112233", sourceKind: "custom_csv" });

		expect(calls).toEqual([
			"/api/migration/discover",
			"/api/imports/patients/intake",
			"/api/imports/patients/commit",
		]);
		expect("runMigrationAutopilot" in queries).toBe(false);
		expect("previewSmartImport" in queries).toBe(false);
		expect("discoverMigrationSources" in queries).toBe(false);
	});

	it("useOnboardingStore and SovereignScalePresetsCard transition scale modes without legacy RapidLaunchWizard", () => {
		const store = useOnboardingStore.getState();
		store.setOperationalMode("small_clinic");
		store.addChair("Кабинет №2", "surgery");
		store.toggleWorkingDay(7);

		const next = useOnboardingStore.getState();
		expect(next.profile.mode).toBe("small_clinic");
		expect(next.chairs.some((c) => c.name === "Кабинет №2")).toBe(true);
		expect(next.schedule.workingDays).toContain(7);

		const presetHtml = renderToStaticMarkup(
			React.createElement(SovereignScalePresetsCard, {
				currentMode: "solo_doctor",
				onSelectMode: () => {},
			}),
		);
		expect(presetHtml).toContain("Соло-врач");
	});
});
