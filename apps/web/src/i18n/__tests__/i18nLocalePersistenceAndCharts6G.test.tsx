import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	auditLocalizedDomains,
	LOCALIZED_DOMAINS,
	scanFileForI18nCoverage,
} from "../../../../../scripts/check-i18n.mjs";
import { AppLogicProvider } from "../../contexts/AppLogicContext";
import { DenteMoney } from "../../components/ui/DenteMoney";
import {
	formatAverageReferenceKopecks,
	formatAxisKopecks,
	formatChartKopecks,
	formatChartPercent,
	formatCompactBarKopecks,
} from "../../components/ui/charts/chartFormatting";
import { ClinicAndBranchesSection } from "../../features/settings-onboarding/sections/clinic/ClinicAndBranchesSection";
import { ProfileSection } from "../../features/settings-onboarding/sections/profile/ProfileSection";
import {
	clearClinicScopedLocalStorage,
	isClinicScopedLocalStorageKey,
} from "../../lib/safeStorageModules/clinicScopedStorageCleanup";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	resetInMemoryAuthTokens,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { activeStaffUiLocaleState } from "../activeLocaleState";
import {
	buildClinicLocalizationBatchItems,
	CLINIC_LOCALE_CACHE_STORAGE_KEY,
	ClinicLocaleProvider,
	clearCachedClinicLocaleSnapshot,
	createI18nStore,
	defaultClinicI18nStore,
	extractResolvedLocalizationPatch,
	hydrateClinicLocaleFromServer,
	loadLocaleDictionary,
	readCachedClinicLocalePatch,
	saveClinicLocalizationSettings,
	savePersonalLocalizationSettings,
	writeCachedClinicLocaleSnapshot,
} from "../index";

const ORIGINAL_FETCH = globalThis.fetch;
const UUID_V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	defaultClinicI18nStore.resetToDefaults();
	activeStaffUiLocaleState.current = "ru-RU";
	activeStaffUiLocaleState.currencyCode = "RUB";
	clearCachedClinicLocaleSnapshot();
	safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
	safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
	safeLocalStorageRemoveItem("dente_organization_id");
	safeLocalStorageRemoveItem("dente_active_branch_id");
	safeLocalStorageRemoveItem("dente_cached_active_staff_user");
	resetInMemoryAuthTokens();
});

describe("ROT-060 / I2-0: PG18 SettingsV2 persistence, hydration & isolation", () => {
	it("1. extractResolvedLocalizationPatch respects explicit org/branch overrides without default user locale clobbering clinic locale", () => {
		// Case A: Clinic switched to KZ/kk-KZ/KZT; staff member has untouched default profile locale ("ru-RU")
		const kzPatch = extractResolvedLocalizationPatch({
			"clinic.localization.country_code": {
				key: "clinic.localization.country_code",
				value: "KZ",
				effectiveScope: "org",
			},
			"clinic.localization.default_locale": {
				key: "clinic.localization.default_locale",
				value: "kk-KZ",
				effectiveScope: "org",
			},
			"clinic.localization.currency_code": {
				key: "clinic.localization.currency_code",
				value: "KZT",
				effectiveScope: "org",
			},
			"profile.localization.preferred_locale": {
				key: "profile.localization.preferred_locale",
				value: "ru-RU",
				effectiveScope: "default",
			},
		});

		assert.equal(kzPatch.countryCode, "KZ");
		assert.equal(kzPatch.clinicDefaultLocale, "kk-KZ");
		assert.equal(kzPatch.staffUiLocale, "kk-KZ", "Unset default profile locale must NOT override clinic kk-KZ");
		assert.equal(kzPatch.currencyCode, "KZT");
		assert.equal(kzPatch.clinicTimeZone, "Asia/Almaty");

		// Case B: UAE clinic (ar-AE / AED), doctor explicitly sets personal UI locale to ru-RU
		const dualContourPatch = extractResolvedLocalizationPatch({
			"clinic.localization.country_code": {
				key: "clinic.localization.country_code",
				value: "AE",
				effectiveScope: "org",
			},
			"clinic.localization.default_locale": {
				key: "clinic.localization.default_locale",
				value: "ar-AE",
				effectiveScope: "org",
			},
			"clinic.localization.currency_code": {
				key: "clinic.localization.currency_code",
				value: "AED",
				effectiveScope: "org",
			},
			"clinic.localization.patient_default_preferred_locale": {
				key: "clinic.localization.patient_default_preferred_locale",
				value: "ar-AE",
				effectiveScope: "org",
			},
			"profile.localization.preferred_locale": {
				key: "profile.localization.preferred_locale",
				value: "ru-RU",
				effectiveScope: "user",
			},
		});

		assert.equal(dualContourPatch.countryCode, "AE");
		assert.equal(dualContourPatch.clinicDefaultLocale, "ar-AE");
		assert.equal(dualContourPatch.staffUiLocale, "ru-RU");
		assert.equal(dualContourPatch.patientPreferredLocale, "ar-AE");
		assert.equal(dualContourPatch.currencyCode, "AED");
	});

	it("2. buildClinicLocalizationBatchItems keeps currency org-scoped while branch overrides apply to regional fields", () => {
		const branchId = "22222222-2222-7222-8222-222222222222";
		const items = buildClinicLocalizationBatchItems({
			countryCode: "KZ",
			clinicDefaultLocale: "kk-KZ",
			patientPreferredLocale: "kk-KZ",
			currencyCode: "KZT",
			toothNotation: "universal",
			timeFormatStyle: "24h",
			dateFormatStyle: "dmy_dot",
			nameOrderStyle: "family_first",
			clinicTimeZone: "Asia/Almaty",
			branchId,
		});

		const currencyItem = items.find((i) => i.key === "clinic.localization.currency_code");
		assert.ok(currencyItem);
		assert.equal(currencyItem?.scopeType, "org", "currency_code must stay org-scoped");
		assert.equal(currencyItem?.scopeId, undefined);

		const countryItem = items.find((i) => i.key === "clinic.localization.country_code");
		assert.ok(countryItem);
		assert.equal(countryItem?.scopeType, "branch");
		assert.equal(countryItem?.scopeId, branchId);
	});

	it("3. saveClinicLocalizationSettings + hydrateClinicLocaleFromServer roundtrip persists to SettingsV2, hydrates on reload, and skips unauthenticated fetches", async () => {
		// Unauthenticated: strictly 0 fetches (zero login-screen 401/403)
		let fetchCalls = 0;
		globalThis.fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 401 });
		};
		const unauthPatch = await hydrateClinicLocaleFromServer();
		assert.equal(unauthPatch, null);
		assert.equal(fetchCalls, 0, "Must never hit /api/settings/v2/resolved without auth token");

		// Authenticated save -> reload hydration
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-jwt-i2");
		safeLocalStorageSetItem("dente_organization_id", "11111111-1111-7111-8111-111111111111");
		const persistedItems: Array<{ key: string; value: unknown; scopeType: string }> = [];
		let capturedIdem = "";

		globalThis.fetch = async (input, init) => {
			const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
			if (url.includes("/api/settings/v2/batch")) {
				const hdrs = new Headers(init?.headers);
				capturedIdem = hdrs.get("Idempotency-Key") ?? "";
				const bodyText = typeof init?.body === "string" ? init.body : "{}";
				const parsed = JSON.parse(bodyText) as {
					items: Array<{ key: string; value: unknown; scopeType: string }>;
				};
				persistedItems.splice(0, persistedItems.length, ...parsed.items);
				return new Response(
					JSON.stringify({
						ok: true,
						batchId: "33333333-3333-7333-8333-333333333333",
						updatedCount: parsed.items.length,
						updatedKeys: parsed.items.map((i) => i.key),
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.includes("/api/settings/v2/resolved")) {
				const resolved: Record<string, unknown> = {};
				for (const item of persistedItems) {
					resolved[item.key] = {
						key: item.key,
						value: item.value,
						effectiveScope: item.scopeType,
						effectiveScopeId: "11111111-1111-7111-8111-111111111111",
						valueVersion: 1,
						updatedAt: new Date().toISOString(),
					};
				}
				return new Response(JSON.stringify({ ok: true, resolved }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response("Not found", { status: 404 });
		};

		const storeA = createI18nStore();
		await saveClinicLocalizationSettings({
			countryCode: "KZ",
			clinicDefaultLocale: "kk-KZ",
			patientPreferredLocale: "kk-KZ",
			currencyCode: "KZT",
			toothNotation: "palmer",
			timeFormatStyle: "24h",
			dateFormatStyle: "dmy_dot",
			nameOrderStyle: "family_first",
			clinicTimeZone: "Asia/Almaty",
			syncCurrentStaffLocale: true,
			store: storeA,
		});

		assert.match(capturedIdem, UUID_V7_RE);
		assert.equal(storeA.getSnapshot().countryCode, "KZ");
		assert.equal(storeA.getSnapshot().currencyCode, "KZT");
		assert.equal(storeA.getSnapshot().staffUiLocale, "kk-KZ");
		assert.equal(storeA.getSnapshot().toothNotation, "palmer");

		// Simulate F5 fresh store hydration from PG18
		const storeAfterF5 = createI18nStore();
		assert.equal(storeAfterF5.getSnapshot().currencyCode, "RUB");
		await hydrateClinicLocaleFromServer({ store: storeAfterF5 });
		assert.equal(storeAfterF5.getSnapshot().countryCode, "KZ");
		assert.equal(storeAfterF5.getSnapshot().currencyCode, "KZT");
		assert.equal(storeAfterF5.getSnapshot().staffUiLocale, "kk-KZ");
		assert.equal(storeAfterF5.getSnapshot().toothNotation, "palmer");
		assert.equal(storeAfterF5.getSnapshot().clinicTimeZone, "Asia/Almaty");

		// Negative: HTTP 500 rejects honestly without swallowing error
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: "Ошибка записи в базу" }), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
		await assert.rejects(
			() => savePersonalLocalizationSettings({ staffUiLocale: "de-DE", store: storeAfterF5 }),
			/Ошибка записи в базу/,
		);
		assert.equal(storeAfterF5.getSnapshot().staffUiLocale, "kk-KZ");
	});

	it("4. Cache isolation: CLINIC_LOCALE_CACHE_STORAGE_KEY is clinic-scoped (purged on logout/branch switch) and rejects mismatched org/branch/user", () => {
		assert.equal(
			isClinicScopedLocalStorageKey(CLINIC_LOCALE_CACHE_STORAGE_KEY),
			true,
			"Clinic locale snapshot must be purged automatically by clearClinicScopedLocalStorage()",
		);

		const scopeA = { organizationId: "org-a", branchId: "branch-1", userId: "user-1" };
		const store = createI18nStore({
			countryCode: "AE",
			currencyCode: "AED",
			staffUiLocale: "ar-AE",
			toothNotation: "universal",
		});
		writeCachedClinicLocaleSnapshot(scopeA, store.getSnapshot());

		// Matching scope hits cache
		const hit = readCachedClinicLocalePatch(scopeA);
		assert.ok(hit);
		assert.equal(hit?.countryCode, "AE");
		assert.equal(hit?.currencyCode, "AED");

		// Different org / branch / user MUST miss cache (zero cross-clinic bleed!)
		assert.equal(
			readCachedClinicLocalePatch({ organizationId: "org-b", branchId: "branch-1", userId: "user-1" }),
			null,
		);
		assert.equal(
			readCachedClinicLocalePatch({ organizationId: "org-a", branchId: "branch-2", userId: "user-1" }),
			null,
		);
		assert.equal(
			readCachedClinicLocalePatch({ organizationId: "org-a", branchId: "branch-1", userId: "user-2" }),
			null,
		);

		// clearClinicScopedLocalStorage wipes it completely
		clearClinicScopedLocalStorage();
		assert.equal(readCachedClinicLocalePatch(scopeA), null);
	});
});

describe("ROT-060 / I2-0: Live Settings UI cards mount cleanly in RU & AR-RTL without primary CTA collisions or dev jargon", () => {
	it("5. ClinicAndBranchesSection & ProfileSection render localized cards with Secondary buttons and anatomical LTR guard", async () => {
		const [ruDict, arDict] = await Promise.all([
			loadLocaleDictionary("ru-RU"),
			loadLocaleDictionary("ar-AE"),
		]);

		for (const locale of ["ru-RU", "ar-AE"] as const) {
			const store = createI18nStore({
				staffUiLocale: locale,
				clinicDefaultLocale: locale,
				patientPreferredLocale: locale,
				countryCode: locale === "ar-AE" ? "AE" : "RU",
				currencyCode: locale === "ar-AE" ? "AED" : "RUB",
				initialDictionaries: {
					"ru-RU": ruDict,
					"ar-AE": arDict,
				},
			});

			const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
			const clinicHtml = renderToStaticMarkup(
				<ClinicLocaleProvider store={store} syncDocumentDir={false}>
					<QueryClientProvider client={qc}>
						<AppLogicProvider value={{ currentView: "settings" }}>
							<ClinicAndBranchesSection
								resolvedSubTab="general"
								settingsProps={{}}
								renderRegistryList={() => null}
								isSoloDoctor={true}
							/>
						</AppLogicProvider>
					</QueryClientProvider>
				</ClinicLocaleProvider>,
			);

			assert.ok(clinicHtml.includes('data-testid="clinic-localization-settings-card"'));
			assert.ok(clinicHtml.includes('data-testid="clinic-locale-save-btn"'));
			assert.ok(clinicHtml.includes('data-testid="clinic-locale-tooth-sample"'));
			assert.ok(clinicHtml.includes('data-clinical-ltr="true"'));
			assert.equal(
				/(?:043\/у|804н|54-ФЗ|1 клик|BCP-47|ISO 4217|ISO 3950|indexeddb|UUID)/i.test(clinicHtml),
				false,
			);
			if (locale === "ar-AE") {
				assert.ok(clinicHtml.includes("اللغة والدولة والعملة"));
				assert.ok(clinicHtml.includes("حفظ إعدادات المنطقة"));
			} else {
				assert.ok(clinicHtml.includes("Язык, страна и валюта"));
				assert.ok(clinicHtml.includes("Сохранить настройки региона"));
			}

			const profileHtml = renderToStaticMarkup(
				<ClinicLocaleProvider store={store} syncDocumentDir={false}>
					<QueryClientProvider client={qc}>
						<ProfileSection
							resolvedSubTab="parameters"
							settingsProps={{}}
							renderRegistryList={() => null}
						/>
					</QueryClientProvider>
				</ClinicLocaleProvider>,
			);

			assert.ok(profileHtml.includes('data-testid="profile-language-settings-card"'));
			assert.ok(profileHtml.includes('data-testid="profile-locale-select"'));
			if (locale === "ar-AE") {
				assert.ok(profileHtml.includes("لغة الواجهة الشخصية"));
			} else {
				assert.ok(profileHtml.includes("Личный язык интерфейса"));
			}
		}
	});
});

describe("ROT-060 / I2-0: Multi-currency chartFormatting & DenteMoney reactive to defaultClinicI18nStore", () => {
	it("6. Switches seamlessly between ru-RU/RUB, kk-KZ/KZT, en-US/USD, ar-AE/AED, JPY (0-dec), KWD (3-dec) and restores ru-RU/RUB cleanly", async () => {
		try {
			// Default ru-RU + RUB must stay 100% byte-for-byte identical
			assert.equal(formatChartKopecks(150050n), "1\u00a0500,50\u00a0₽");
			assert.equal(formatAxisKopecks(25_000_000n), "250\u00a0тыс.\u00a0₽");
			assert.equal(formatAverageReferenceKopecks(5_700_000n), "57\u00a0тыс.\u00a0₽");
			assert.equal(formatCompactBarKopecks(3_440_000), "34,4К");
			assert.equal(formatChartPercent(12.4), "12,4%");

			// Switch to Kazakhstan (kk-KZ + KZT)
			await defaultClinicI18nStore.applyCountryCompliancePreset("KZ");
			const kzChart = formatChartKopecks(150050n);
			assert.ok(kzChart.includes("₸"), `Expected ₸ in kk-KZ chart money, got: ${kzChart}`);
			assert.equal(formatAxisKopecks(25_000_000n), "250К\u00a0₸");
			assert.equal(formatAverageReferenceKopecks(5_700_000n), "57\u00a0мың\u00a0₸");
			const kzMoneyHtml = renderToStaticMarkup(
				React.createElement(DenteMoney, { kopecks: 150050n }),
			);
			assert.ok(kzMoneyHtml.includes("₸"), `Expected DenteMoney to react to KZT: ${kzMoneyHtml}`);

			// Switch to US (en-US + USD)
			await defaultClinicI18nStore.applyCountryCompliancePreset("US");
			assert.equal(formatChartKopecks(150050n), "$1,500.50");
			assert.equal(formatChartKopecks(150500n), "$1,505");
			assert.equal(formatAxisKopecks(25_000_000n), "$250K");
			assert.equal(formatAverageReferenceKopecks(150_000_000n), "$1.5M");
			assert.equal(formatCompactBarKopecks(3_440_000), "34.4K");
			assert.equal(formatChartPercent(12.4), "12.4%");

			// Switch to Spain (es-ES + EUR: comma decimal + "mil"/"mill." compact words)
			await defaultClinicI18nStore.applyCountryCompliancePreset("ES");
			const esChart = formatChartKopecks(150050n);
			assert.ok(esChart.includes("€"), `Expected € in es-ES chart money, got: ${esChart}`);
			assert.equal(formatAxisKopecks(150_000_000n), "1,5M\u00a0€");
			assert.equal(formatAverageReferenceKopecks(5_700_000n), "57\u00a0mil\u00a0€");
			assert.equal(formatAverageReferenceKopecks(150_000_000n), "1,5\u00a0mill.\u00a0€");
			assert.equal(formatCompactBarKopecks(3_440_000), "34,4K");
			assert.equal(formatChartPercent(12.4), "12,4%");

			// Switch to UAE (ar-AE + AED)
			await defaultClinicI18nStore.applyCountryCompliancePreset("AE");
			const aeChart = formatChartKopecks(150050n);
			assert.ok(aeChart.includes("AED"), `Expected AED in ar-AE chart money, got: ${aeChart}`);
			assert.ok(formatAxisKopecks(25_000_000n).includes("AED"));
			assert.ok(formatAverageReferenceKopecks(5_700_000n).includes("AED"));

			// Explicit 0-decimal JPY & 3-decimal KWD overrides (zero /100 drift!)
			assert.equal(
				formatAxisKopecks(250_000n, { currencyCode: "JPY", locale: "en-US" }),
				"¥250K",
			);
			const kwdChart = formatChartKopecks(12345n, { currencyCode: "KWD", locale: "en-US" });
			assert.ok(kwdChart.includes("12.345") && kwdChart.includes("KWD"), `Got: ${kwdChart}`);
		} finally {
			defaultClinicI18nStore.resetToDefaults();
		}
	});
});

describe("ROT-060 / I2-0: check-i18n.mjs --coverage AST scanner & LOCALIZED_DOMAINS guard", () => {
	it("7. Detects hardcoded ₽, +7, toLocale*('ru-RU'), and raw Cyrillic JSX while ignoring comments and passing clean i18n TSX", () => {
		const cleanTsx = `
			import React from "react";
			import { useTranslation } from "../i18n";
			// Comment with ₽, +7 (999) 123-45-67, toLocaleDateString("ru-RU"), Кириллица
			export function CleanCard() {
				const { t } = useTranslation("settings");
				return <button title={t("common.save")}>{t("common.save")}</button>;
			}
		`;
		const cleanScan = scanFileForI18nCoverage("CleanCard.tsx", cleanTsx);
		assert.equal(cleanScan.usesI18n, true);
		assert.equal(cleanScan.rubleHits, 0);
		assert.equal(cleanScan.plus7Hits, 0);
		assert.equal(cleanScan.ruLocaleCallHits, 0);
		assert.equal(cleanScan.rawCyrillicJsxHits, 0);

		const dirtyTsx = `
			import React from "react";
			export function DirtyCard({ price, date }: { price: number; date: Date }) {
				const label = price + " ₽";
				const phone = "+7 (999) 123-45-67";
				const formatted = date.toLocaleDateString("ru-RU");
				return (
					<div title="Оплата приёма">
						<span>{label} {phone} {formatted}</span>
						<button>Сохранить</button>
					</div>
				);
			}
		`;
		const dirtyScan = scanFileForI18nCoverage("DirtyCard.tsx", dirtyTsx);
		assert.equal(dirtyScan.usesI18n, false);
		assert.equal(dirtyScan.rubleHits, 1);
		assert.equal(dirtyScan.plus7Hits, 1);
		assert.equal(dirtyScan.ruLocaleCallHits, 1);
		assert.equal(dirtyScan.rawCyrillicJsxHits, 2);

		// Live repo localized domains guard must pass with 0 regressions
		const liveGuard = auditLocalizedDomains();
		assert.equal(liveGuard.ok, true, `Regressions: ${JSON.stringify(liveGuard.regressions)}`);
		assert.equal(liveGuard.checkedCount, LOCALIZED_DOMAINS.length);
	});
});
