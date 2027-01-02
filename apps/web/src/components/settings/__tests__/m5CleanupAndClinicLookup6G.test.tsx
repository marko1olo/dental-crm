/**
 * apps/web/src/components/settings/__tests__/m5CleanupAndClinicLookup6G.test.tsx
 *
 * 6G verification suite for M5-Cleanup & S2-B/S3-B:
 * - Canonical clinic public lookup API (POST /api/settings/v2/clinic-public-lookup)
 * - SettingsClinicLegalSection & deriveMigrationSettings suggestion summary/apply roundtrip
 * - DataBackupAuditSection renders canonical MigrationWizard without legacy SettingsImportsTab
 * - useOnboardingStore & SovereignScalePresetsCard live state transitions
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { ClinicPublicLookupResponse } from "@dental/shared";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
	});

	it("lookupClinicByInnOrQueryV2 hits canonical /api/settings/v2/clinic-public-lookup and validates response", async () => {
		let requestedUrl = "";
		let requestedMethod = "";
		let requestedBody = "";

		const stubFetch: typeof fetch = async (input, init) => {
			requestedUrl = typeof input === "string" ? input : input.toString();
			requestedMethod = init?.method ?? "GET";
			requestedBody = typeof init?.body === "string" ? init.body : "";
			return new Response(JSON.stringify({ success: true, data: SAMPLE_LOOKUP_RESPONSE }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		globalThis.fetch = stubFetch;

		const result = await lookupClinicByInnOrQueryV2({
			inn: "7707-0838-93",
			clinicName: "Денте",
		});

		assert.equal(
			requestedUrl,
			"/api/settings/v2/clinic-public-lookup",
			`СЛОМАНО: lookupClinicByInnOrQueryV2 отправил запрос на "${requestedUrl}" вместо канонического "/api/settings/v2/clinic-public-lookup". Проверь onboardingV2Api.ts — не плоди устаревшие alias-URL.`,
		);
		assert.equal(
			requestedMethod,
			"POST",
			`СЛОМАНО: метод запроса "${requestedMethod}" вместо "POST". ИНН и название клиники нельзя гонять GET-параметрами в логах прокси.`,
		);
		assert.deepEqual(
			JSON.parse(requestedBody),
			{
				inn: "7707083893",
				clinicName: "Денте",
			},
			`СЛОМАНО: неверная нормализация тела запроса (${requestedBody}). Дефисы из ИНН "7707-0838-93" обязаны очищаться до 10 цифр "7707083893" перед отправкой в DaData.`,
		);
		assert.equal(
			result.suggestions.length,
			1,
			`СЛОМАНО: ожидалась 1 подсказка из DaData, получено ${result.suggestions.length}. Админ не увидит реквизиты клиники при автозаполнении.`,
		);
		assert.equal(
			result.suggestions[0]?.fields.kpp,
			"770701001",
			"СЛОМАНО: потерян КПП '770701001' из ответа lookupClinicByInnOrQueryV2. Без КПП счета и акты юрлицам будут недействительными.",
		);
		assert.equal(
			inferRussianTimezoneFromClinicRequisites("7707083893", ""),
			"Europe/Moscow",
			"СЛОМАНО: для московского ИНН 77xx не определилась таймзона Europe/Moscow. При смене суток расписание и кассовые смены съедут на чужую дату.",
		);
	});

	it("lookupClinicByInnOrQueryV2 rejects non-OK HTTP status and malformed payloads without silent fallback", async () => {
		const error503Fetch: typeof fetch = async () =>
			new Response(JSON.stringify({ error: "UpstreamUnavailable", message: "Сервис недоступен" }), {
				status: 503,
				headers: { "Content-Type": "application/json" },
			});
		globalThis.fetch = error503Fetch;

		await assert.rejects(
			() => lookupClinicByInnOrQueryV2({ inn: "7707083893" }),
			/Сервис недоступен/,
			[
				"СЛОМАНО (Анти-враньё I/O, Мандат 8bi): при HTTP 503 от /api/settings/v2/clinic-public-lookup клиент не пробросил ошибку 'Сервис недоступен'.",
				"КЛИНИКА: если проглотить 503 и вернуть пустые подсказки, администратор подумает, что клиники с таким ИНН не существует, и начнёт вбивать реквизиты вручную.",
				"ЗАПРЕЩЕНО: оборачивать fetch в .catch(() => null), возвращать [] при !res.ok или ослаблять assert.rejects.",
				"КУДА СМОТРЕТЬ: apps/web/src/features/settings-onboarding/onboarding/onboardingV2Api.ts (lookupClinicByInnOrQueryV2).",
			].join(" "),
		);

		const malformedFetch: typeof fetch = async () =>
			new Response("<html>502 Bad Gateway</html>", {
				status: 200,
				headers: { "Content-Type": "text/html" },
			});
		globalThis.fetch = malformedFetch;

		await assert.rejects(
			() => lookupClinicByInnOrQueryV2({ inn: "7707083893" }),
			Error,
			"СЛОМАНО (Мандат 8bi): при битом не-JSON ответе прокси (HTML вместо JSON-конверта) lookupClinicByInnOrQueryV2 обязан выбросить ошибку, а не вернуть пустой объект.",
		);

		const emptyDataFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ success: true, data: null }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		globalThis.fetch = emptyDataFetch;

		await assert.rejects(
			() => lookupClinicByInnOrQueryV2({ inn: "7707083893" }),
			Error,
			"СЛОМАНО (Мандат 8bi): при конверте { success: true, data: null } клиент обязан отклонить пустой контракт вместо тихого подлога данных.",
		);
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
		assert.ok(
			summary.includes("Будет подставлено полей:"),
			`СЛОМАНО: сводка автоподстановки "${summary}" не содержит "Будет подставлено полей:". Владелец клиники не поймёт, какие реквизиты будут перезаписаны.`,
		);

		derived.applyClinicLookupSuggestion(firstFields);
		assert.equal(draft.legalName, "ООО «Стоматология Денте»", "СЛОМАНО: не подставилось legalName из DaData в черновик профиля клиники.");
		assert.equal(draft.clinicName, "Стоматология Денте", "СЛОМАНО: не подставилось clinicName из DaData в черновик профиля клиники.");
		assert.equal(draft.kpp, "770701001", "СЛОМАНО: не подставился КПП из DaData в черновик профиля клиники.");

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

		assert.ok(html.includes("ООО «Стоматология Денте»"), "СЛОМАНО: SettingsClinicLegalSection не отрисовал подставленное юрлицо 'ООО «Стоматология Денте»'.");
		assert.ok(html.includes("7707083893"), "СЛОМАНО: SettingsClinicLegalSection не отрисовал ИНН '7707083893'.");
		assert.equal(html.includes("SettingsImportsTab"), false, "СЛОМАНО: в SettingsClinicLegalSection просочилось упоминание устаревшего SettingsImportsTab.");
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

		assert.ok(html.includes("migration-wizard"), "СЛОМАНО: вкладка импорта не рендерит канонический migration-wizard.");
		assert.ok(html.includes("Перенос базы клиники"), "СЛОМАНО: отсутствует заголовок 'Перенос базы клиники' во вкладке импорта.");
		assert.equal(html.includes("Расширенный режим: Индивидуальный импорт"), false, "СЛОМАНО: остался устаревший спойлер 'Расширенный режим: Индивидуальный импорт'.");
		assert.equal(html.includes("smartImports"), false, "СЛОМАНО: в разметке просочился мёртвый идентификатор smartImports.");
	});

	it("useMigrationQueries exposes live migration routes and contains zero legacy /api/imports/smart/* calls", async () => {
		const calls: string[] = [];
		const okFetch: typeof fetch = async (input) => {
			calls.push(typeof input === "string" ? input : input.toString());
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		};
		globalThis.fetch = okFetch;

		const queries = useMigrationQueries({
			clinicalMutationHeaders: (extra) => ({ ...(extra ?? {}) }),
			clinicalReadHeaders: (extra) => ({ ...(extra ?? {}) }),
		});

		await queries.discover();
		await queries.previewImport({ rawText: "Иванов;+79001112233", sourceKind: "custom_csv" });
		await queries.commitImport({ rawText: "Иванов;+79001112233", sourceKind: "custom_csv" });

		assert.deepEqual(
			calls,
			[
				"/api/migration/discover",
				"/api/imports/patients/intake",
				"/api/imports/patients/commit",
			],
			`СЛОМАНО: useMigrationQueries вызвал устаревшие или неверные маршруты: ${JSON.stringify(calls)}. Все импорты обязаны идти через каноническую цепочку discover -> intake -> commit.`,
		);
		assert.equal("runMigrationAutopilot" in queries, false, "СЛОМАНО: удалённый метод runMigrationAutopilot снова появился в useMigrationQueries.");
		assert.equal("previewSmartImport" in queries, false, "СЛОМАНО: удалённый метод previewSmartImport снова появился в useMigrationQueries.");
		assert.equal("discoverMigrationSources" in queries, false, "СЛОМАНО: удалённый метод discoverMigrationSources снова появился в useMigrationQueries.");
	});

	it("useOnboardingStore and SovereignScalePresetsCard transition scale modes without legacy RapidLaunchWizard", () => {
		const store = useOnboardingStore.getState();
		store.setOperationalMode("small_clinic");
		store.addChair("Кабинет №2", "surgery");
		store.toggleWorkingDay(7);

		const next = useOnboardingStore.getState();
		assert.equal(next.profile.mode, "small_clinic", "СЛОМАНО: режим клиники не переключился в 'small_clinic'.");
		assert.equal(next.chairs.some((c) => c.name === "Кабинет №2"), true, "СЛОМАНО: созданный 'Кабинет №2' не сохранился в сторе онбординга.");
		assert.equal(next.schedule.workingDays.includes(7), true, "СЛОМАНО: воскресенье (7) не добавилось в рабочие дни клиники.");

		const presetHtml = renderToStaticMarkup(
			React.createElement(SovereignScalePresetsCard, {
				currentMode: "solo_doctor",
				onSelectMode: () => {},
			}),
		);
		assert.ok(
			presetHtml.includes("Личная практика"),
			"СЛОМАНО: SovereignScalePresetsCard не отрисовал канонический профиль 'Личная практика' (08U / solo_doctor).",
		);
	});
});
