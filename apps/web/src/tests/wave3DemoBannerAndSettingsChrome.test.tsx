import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { executeClearDemoSession } from "../lib/demoSessionExit.js";
import {
	executeDemoBannerExit,
	executeDemoBannerRegister,
	resolveCrossTabDemoBannerState,
} from "../components/demo/DemoModeBanner.js";
import { BookingAntiSpamCard } from "../components/settings/booking/BookingAntiSpamCard.js";
import { BookingDoctorsAndServicesCard } from "../components/settings/booking/BookingDoctorsAndServicesCard.js";
import { ClinicInnSearchBlock } from "../components/settings/clinic/legalModules/ClinicInnSearchBlock.js";
import { SettingsSearchBar } from "../features/settings-onboarding/shell/SettingsSearchBar.js";
import { SovereignScalePresetsCard } from "../components/onboarding/SovereignScalePresetsCard.js";
import { ClinicGeneralInfoSection } from "../components/settings/clinicTabModules/ClinicGeneralInfoSection.js";

describe("Wave 3: Reactive DemoModeBanner Exit & Settings Chrome Consistency", () => {
	it("1. executeClearDemoSession preserves restored live tokens and current hash when preserveRestoredLiveTokens=true", async () => {
		const events: string[] = [];
		await executeClearDemoSession(undefined, {
			preserveRestoredLiveTokens: true,
			disableDemo: () => events.push("disableDemo"),
			clearOfflineCaches: () => events.push("clearOfflineCaches"),
			removeStorageKey: (key) => events.push(`remove:${key}`),
			purgeIdbPhi: async () => {
				events.push("purgeIdbPhi");
				return 2;
			},
			syncTokens: () => events.push("syncTokens"),
			resetClientState: async () => {
				events.push("resetClientState");
			},
			stripDemoUrlParams: () => events.push("stripDemoUrlParams"),
			navigateHash: (hash) => events.push(`navigate:${hash}`),
			dispatchAuthUpdated: () => events.push("auth-updated"),
		});

		assert.deepEqual(events, [
			"disableDemo",
			"clearOfflineCaches",
			"remove:dente_privacy_shield_locked",
			"remove:dente_session_locked",
			"remove:dente_demo_active_role",
			"purgeIdbPhi",
			"syncTokens",
			"stripDemoUrlParams",
			"auth-updated",
		]);
	});

	it("2. executeClearDemoSession deduplicates concurrent double-click calls and resets guard after error", async () => {
		let purgeCalls = 0;
		const runDeps = {
			disableDemo: () => {},
			clearOfflineCaches: () => {},
			removeStorageKey: () => {},
			purgeIdbPhi: async () => {
				purgeCalls += 1;
				await new Promise((resolve) => setTimeout(resolve, 25));
				return 1;
			},
			resetClientState: async () => {},
			stripDemoUrlParams: () => {},
			navigateHash: () => {},
			dispatchAuthUpdated: () => {},
		};
		await Promise.all([
			executeClearDemoSession("#/auth/login", runDeps),
			executeClearDemoSession("#/auth/login", runDeps),
		]);
		assert.equal(purgeCalls, 1, "Concurrent double-click must share the single in-flight cleanup");

		let retryCalls = 0;
		await executeClearDemoSession("#/auth/register", {
			...runDeps,
			purgeIdbPhi: async () => {
				retryCalls += 1;
				throw new Error("boom");
			},
			logWarn: () => {},
		});
		await executeClearDemoSession("#/auth/register", {
			...runDeps,
			purgeIdbPhi: async () => {
				retryCalls += 1;
				return 0;
			},
		});
		assert.equal(retryCalls, 2, "In-flight guard must reset cleanly after an error");
	});

	it("3. executeDemoBannerExit & executeDemoBannerRegister delegate to SSOT without overwriting restored live tokens", async () => {
		const calls: string[] = [];
		executeDemoBannerExit(
			() => calls.push("onExitDemo"),
			{
				hasLiveBackup: () => true,
				restoreLiveSession: () => {
					calls.push("restoreLive");
					return true;
				},
				syncTokens: () => calls.push("syncTokens"),
				clearDemoSession: async (redirectUrl, deps) => {
					calls.push(`clear:${redirectUrl ?? "none"}:preserve=${Boolean(deps?.preserveRestoredLiveTokens)}`);
				},
			},
		);
		assert.deepEqual(calls, ["restoreLive", "syncTokens", "clear:none:preserve=true"]);

		const visitorCalls: string[] = [];
		executeDemoBannerExit(
			() => visitorCalls.push("onExitDemo"),
			{
				hasLiveBackup: () => false,
				restoreLiveSession: () => {
					visitorCalls.push("cleanStaleDemo");
					return false;
				},
				disableDemo: () => visitorCalls.push("disableDemo"),
				syncTokens: () => visitorCalls.push("syncTokens"),
			},
		);
		assert.deepEqual(visitorCalls, ["cleanStaleDemo", "syncTokens", "disableDemo", "onExitDemo"]);

		const fallbackRegisterCalls: string[] = [];
		executeDemoBannerRegister(undefined, {
			restoreLiveSession: () => {
				fallbackRegisterCalls.push("should-not-restore");
				return true;
			},
			clearDemoSession: async (redirectUrl) => {
				fallbackRegisterCalls.push(`clear:${redirectUrl ?? "none"}`);
			},
		});
		assert.deepEqual(fallbackRegisterCalls, ["clear:#/auth/register"]);
	});

	it("4. BookingAntiSpamCard & BookingDoctorsAndServicesCard use concise labels and consistent cases", () => {
		const html = renderToStaticMarkup(
			React.createElement(BookingAntiSpamCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					minHoursBeforeAppointment: 2,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 30,
				},
				onChange: () => {},
			}),
		);
		assert.ok(html.includes("14 дней"));
		assert.equal(html.includes("14 дней (2 недели)"), false);
		assert.equal(html.includes("7 дней (1 неделя)"), false);
		assert.equal(html.includes("30 дней (1 месяц)"), false);
		assert.ok(html.includes("Когда закрывать запись"));
		assert.ok(html.includes("За 2 часа до приёма"));
		assert.equal(html.includes("Закрывать запись за"), false);
		assert.equal(html.includes("Минимум часов до приёма"), false);
		assert.ok(html.includes("xl:grid-cols-2"), "Anti-spam selects stack to 1 col on 768px-1280px viewports so long labels never truncate");

		const html0h = renderToStaticMarkup(
			React.createElement(BookingAntiSpamCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					minHoursBeforeAppointment: 0,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 30,
				},
				onChange: () => {},
			}),
		);
		assert.ok(html0h.includes("Не закрывать"));

		const html12h = renderToStaticMarkup(
			React.createElement(BookingAntiSpamCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					minHoursBeforeAppointment: 12,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 30,
				},
				onChange: () => {},
			}),
		);
		assert.ok(html12h.includes("За 12 часов до приёма"));

		const html24h = renderToStaticMarkup(
			React.createElement(BookingAntiSpamCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					minHoursBeforeAppointment: 24,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 30,
				},
				onChange: () => {},
			}),
		);
		assert.ok(html24h.includes("За 24 часа до приёма"));

		const docsHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorsAndServicesCard, {
				config: {
					requirePhoneOtp: false,
					honeypotSpamShield: true,
					bookingHorizonDays: 14,
					maxActiveBookingsPerPhone: 2,
					minHoursBeforeAppointment: 2,
					onlyDoctorsWithActiveShifts: true,
					showDoctorExperience: true,
					showDoctorPhoto: true,
					allowedServicesMode: "consultations_only",
					slotDurationMinutes: 60,
				},
				onChange: () => {},
			}),
		);
		assert.ok(docsHtml.includes("Шаг записи"));
		assert.equal(docsHtml.includes("Длительность слота визита"), false);
		assert.ok(docsHtml.includes("Показывать стаж и специализацию врача"));
		assert.equal(docsHtml.includes("Отображать стаж и специализацию врача"), false);
		assert.ok(docsHtml.includes("60 минут"));
		assert.equal(docsHtml.includes("60 минут (1 час)"), false);
	});

	it("5. ClinicInnSearchBlock aligns DenteInput and lookup DenteButton heights without legacy .dente-search-clear", () => {
		const html = renderToStaticMarkup(
			React.createElement(ClinicInnSearchBlock, {
				clinicProfileDraft: { inn: "7707083893", clinicName: "", phone: "", address: "" },
				updateClinicProfileDraft: () => {},
				lookupClinicPublicProfile: () => {},
				isClinicPublicLookupLoading: false,
			}),
		);
		assert.equal(html.includes("dente-search-wrap"), false);
		assert.equal(html.includes("dente-search-clear"), false);
		assert.ok(html.includes('inputMode="numeric"'));
		assert.ok(html.includes('type="text"'));
		assert.ok(html.includes('aria-label="Очистить поле"'));
		assert.ok(html.includes("w-7 h-7 max-md:w-11 max-md:h-11"));
		const btnMatch = html.match(/<button\b[^>]*data-testid="btn-lookup-clinic-profile"[^>]*>/);
		assert.ok(btnMatch?.[0]?.includes("h-9 min-h-[36px]"));
		assert.ok(btnMatch?.[0]?.includes("max-md:min-h-[44px]"));
		assert.ok(html.includes("lg:flex-row"), "INN row stacks cleanly on 768px portrait tablets");
		assert.equal(html.includes("..."), false, "No trailing ellipsis in INN search controls");
	});

	it("6. SettingsSearchBar uses concise placeholder 'Поиск настроек' with unified input height", () => {
		const html = renderToStaticMarkup(
			React.createElement(SettingsSearchBar, {
				visibility: { role: "owner", clinicMode: "small_clinic" },
				onSelectSetting: () => {},
			}),
		);
		assert.ok(html.includes('placeholder="Поиск настроек"'));
		assert.ok(html.includes("h-9 min-h-[36px]"));
		assert.ok(html.includes("max-md:min-h-[44px]"));
	});

	it("7. resolveCrossTabDemoBannerState hides ghost demo banner on cross-tab clear/removal without touching unrelated keys", () => {
		assert.equal(resolveCrossTabDemoBannerState({ key: "dente_demo_showcase", newValue: null }), "disable");
		assert.equal(resolveCrossTabDemoBannerState({ key: "dente_demo_showcase", newValue: "false" }), "disable");
		assert.equal(resolveCrossTabDemoBannerState({ key: null, newValue: null }), "disable");
		assert.equal(resolveCrossTabDemoBannerState({ key: "dente_demo_showcase", newValue: "true" }), "enable");
		assert.equal(resolveCrossTabDemoBannerState({ key: "dente_theme", newValue: "dark" }), "ignore");
	});

	it("8. SovereignScalePresetsCard & ClinicGeneralInfoSection avoid duplicate 'клиники' copy and nested borders", () => {
		const presetHtml = renderToStaticMarkup(React.createElement(SovereignScalePresetsCard));
		assert.ok(presetHtml.includes("Профиль клиники"));
		assert.ok(presetHtml.includes("Число кресел, роли, ассистента, направления, оплату и модули можно менять независимо в любой момент."));
		assert.equal(presetHtml.includes("Автоматическая настройка кресел"), false);
		assert.equal(presetHtml.includes("Готовые варианты"), false);
		assert.equal(presetHtml.includes("Масштаб клиники"), false);
		assert.equal(presetHtml.includes("border border-[var(--line)] text-[var(--primary-text)]"), false);

		const generalHtml = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				clinicProfileDraft: { clinicName: "Тест", legalName: "ООО Тест", address: "Москва" },
				capabilities: {
					mode: "small_clinic",
					scalePreset: "standard_clinic",
					presetLabel: "Стандартная клиника (1–3 кресла)",
					capabilities: [],
					hiddenCapabilities: [],
					isSoloDoctor: false,
					isOneChair: false,
					isSmallClinic: true,
					isNetworkClinic: false,
					hasCapability: () => true,
				},
			}),
		);
		assert.equal(generalHtml.includes("border border-[var(--primary)]/20"), false);

		const soloLegacyHtml = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				clinicProfileDraft: { clinicName: "Автономный кабинет врача DENTE", legalName: "ИП Тест", address: "Москва" },
				capabilities: {
					mode: "solo_doctor",
					scalePreset: "solo_doctor",
					presetLabel: "Частный кабинет",
					capabilities: [],
					hiddenCapabilities: [],
					isSoloDoctor: true,
					isOneChair: true,
					isSmallClinic: false,
					isNetworkClinic: false,
					hasCapability: () => false,
				},
			}),
		);
		assert.ok(soloLegacyHtml.includes("Личная практика"), "Legacy solo preset must map to neutral SSOT title");
		assert.equal(soloLegacyHtml.includes("Частный кабинет врача"), false);
		assert.equal(soloLegacyHtml.includes("DENTE"), false, "Default clinic header must not expose DENTE brand");

		const emptyStandardHtml = renderToStaticMarkup(
			React.createElement(ClinicGeneralInfoSection, {
				clinicProfileDraft: {},
				capabilities: {
					mode: "small_clinic",
					scalePreset: "standard_clinic",
					presetLabel: "Стандартная клиника (1–3 кресла)",
					capabilities: [],
					hiddenCapabilities: [],
					isSoloDoctor: false,
					isOneChair: false,
					isSmallClinic: true,
					isNetworkClinic: false,
					hasCapability: () => true,
				},
			}),
		);
		assert.ok(emptyStandardHtml.includes("Небольшая клиника"));
		assert.equal(emptyStandardHtml.includes("Стоматологическая клиника"), false);
		assert.equal(emptyStandardHtml.includes("ИП Врач-стоматолог"), false);
		assert.equal(emptyStandardHtml.includes("DENTE"), false);
	});
});
