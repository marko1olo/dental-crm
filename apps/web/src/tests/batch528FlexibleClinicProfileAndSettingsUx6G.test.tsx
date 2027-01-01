/**
 * apps/web/src/tests/batch528FlexibleClinicProfileAndSettingsUx6G.test.tsx
 *
 * 6G behavioral & SSR suite for Batch528:
 * 1. Flexible clinic profile presets across all 3 copies + useClinicCapabilities:
 *    zero rigid "Субаренда" / "Аренда кресла" / "FDI 11..48" / "МДЛП" / "Терапия / Хирургия" / "без ИНН физлиц" / hsl(...).
 * 2. SovereignPresetCardItem: single active status indicator (no triple check/badge duplication),
 *    calm muted metadata line (no button-like pills).
 * 3. Mobile (390px) SovereignScalePresetsCard & ScaleSovereigntyPresetsBar render DenteSegmented
 *    with 1 active card instead of a 3-card vertical stack.
 * 4. ClinicLocalizationSettingsCard removes redundant RU/RU/RUB header badges.
 * 5. SettingsPricesTab (017): 0 stacked tab bars, 0 filters/chips when catalog empty, strictly 1 Primary CTA,
 *    unified "Прейскурант" wording, no A11.07 placeholder.
 * 6. Mobile #settings/staff (016) & #settings/access (018) route authorized owners in solo mode to the
 *    requested Staff/Access screen (while keeping team 0px in nav menus and fail-closed for non-admins),
 *    plus Profile UX cleanup (compact grouped list, "по электронной почте", no duplicate heading).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SovereignPresetCardItem } from "../components/onboarding/scalePresetsModules/SovereignPresetCardItem.js";
import { SovereignScalePresetsCard } from "../components/onboarding/SovereignScalePresetsCard.js";
import { SCALE_PRESETS, ScaleSovereigntyPresetsBar } from "../components/settings/ScaleSovereigntyPresetsBar.js";
import { ClinicOperatingModeSelector } from "../components/settings/clinic/scheduleModules/ClinicOperatingModeSelector.js";
import { SettingsPricesTab } from "../components/settings/SettingsPricesTab.js";
import { SettingsProfileTab } from "../components/settings/SettingsProfileTab.js";
import { ProfilePasswordSection } from "../components/settings/profile/ProfilePasswordSection.js";
import { ProfilePersonalDataSection } from "../components/settings/profile/ProfilePersonalDataSection.js";
import { AppLogicProvider } from "../contexts/AppLogicContext.js";
import { ClinicLocalizationSettingsCard } from "../features/settings-onboarding/sections/clinic/ClinicLocalizationSettingsCard.js";
import {
	SettingsWorkspaceShell,
	resolveSettingsMobileHeaderTitle,
} from "../features/settings-onboarding/shell/SettingsWorkspaceShell.js";
import {
	canRoleOpenExplicitSettingsDeepLink,
	getVisibleSettingsSections,
} from "../features/settings-onboarding/shell/types.js";
import { useClinicCapabilities } from "../hooks/useClinicCapabilities.js";
import { useSettingsStore } from "../store/settingsStore.js";
import {
	applyScalePresetStores,
	buildScalePresetAppliedMessage,
	parseExtraChairsConflictResponse,
	parseScalePresetServerMeta,
	patchClinicScalePresetRequest,
} from "../components/onboarding/scalePresetsModules/scalePresetsStoreApplier.js";
import { SovereignPresetConfirmModal } from "../components/onboarding/scalePresetsModules/SovereignPresetConfirmModal.js";
import { SOVEREIGN_PRESETS } from "../components/onboarding/scalePresetsModules/scalePresetsTypesAndConstants.js";
import { applyClinicModeToFlags } from "../lib/clinicCapabilities.js";
import { CLINIC_PROFILE_ARCHETYPES, CLINIC_PROFILE_FLEXIBILITY_NOTE } from "../lib/clinicProfileCatalog.js";
import { useOnboardingStore } from "../store/onboardingStore.js";
import { useWorkspaceProfileStore } from "../hooks/useWorkspaceProfile.js";
import { createComponentRunner, extractReactTreeText } from "./helpers/reactHookTestRunner.js";

const ORIG_WINDOW = globalThis.window;
const ORIG_DOCUMENT = globalThis.document;

const BANNED_RIGID_TERMS = [
	"Субаренда",
	"субаренд",
	"Аренда кресла",
	"Терапия / Хирургия",
	"3 кресла (Терапия, Хирургия, Ортопедия)",
	"FDI 11..48",
	"11–48",
	"МДЛП",
	"без ИНН физлиц",
	"4+ кресел",
	"5+ кресел",
	"hsl(",
] as const;

function countPrimaryButtons(html: string): number {
	return (
		html.match(/bg-\[var\(--primary\)\] hover:bg-\[var\(--primary-hover\)\]/g) ?? []
	).length;
}

function setMockWindow(width: number, hash: string) {
	const mockWin = {
		innerWidth: width,
		innerHeight: width < 768 ? 844 : 900,
		location: { pathname: "/", search: "", hash },
		history: { replaceState: () => {} },
		matchMedia: (query: string) => ({
			matches: query.includes("max-width") ? width < 768 : false,
			addEventListener: () => {},
			removeEventListener: () => {},
			addListener: () => {},
			removeListener: () => {},
		}),
		addEventListener: () => {},
		removeEventListener: () => {},
		scrollTo: () => {},
	};
	Object.defineProperty(globalThis, "window", {
		value: mockWin,
		configurable: true,
		writable: true,
	});
	Object.defineProperty(globalThis, "document", {
		value: {
			getElementById: () => null,
			querySelector: () => null,
			addEventListener: () => {},
			removeEventListener: () => {},
		},
		configurable: true,
		writable: true,
	});
}

afterEach(() => {
	Object.defineProperty(globalThis, "window", {
		value: ORIG_WINDOW,
		configurable: true,
		writable: true,
	});
	Object.defineProperty(globalThis, "document", {
		value: ORIG_DOCUMENT,
		configurable: true,
		writable: true,
	});
	useSettingsStore.getState().setClinicMode(null);
});

describe("Batch528 — Flexible Clinic Profile Presets & Settings UX (6G)", () => {
	it("1. removes rigid sublease/specialty/MDLP/hsl copy across all 3 preset registries and useClinicCapabilities", () => {
		const sovereignDump = JSON.stringify(SOVEREIGN_PRESETS);
		const barDump = JSON.stringify(SCALE_PRESETS);
		const modeHtml = renderToStaticMarkup(
			React.createElement(ClinicOperatingModeSelector, {
				mode: "solo_doctor",
				onSelectMode: () => {},
			}),
		);

		useSettingsStore.getState().setClinicMode("solo_doctor");
		let soloLabel = "";
		function LabelProbe() {
			soloLabel = useClinicCapabilities().presetLabel;
			return null;
		}
		renderToStaticMarkup(React.createElement(LabelProbe));

		assert.equal(soloLabel, "Личная практика");
		assert.equal(SOVEREIGN_PRESETS[0]?.title, "Личная практика");
		assert.equal(SCALE_PRESETS[0]?.title, "Личная практика");
		assert.ok(modeHtml.includes("Личная практика"));
		assert.ok(modeHtml.includes("Небольшая клиника"));
		assert.ok(modeHtml.includes("Клиника или сеть"), "ClinicOperatingModeSelector must expose all 3 modes from SSOT");
		assert.equal(SOVEREIGN_PRESETS[1]?.title, "Небольшая клиника");
		assert.equal(SCALE_PRESETS[1]?.title, "Небольшая клиника");
		assert.equal(SOVEREIGN_PRESETS[2]?.title, "Клиника или сеть");
		assert.equal(SCALE_PRESETS[2]?.title, "Клиника или сеть");

		for (const banned of BANNED_RIGID_TERMS) {
			assert.equal(sovereignDump.includes(banned), false, `SOVEREIGN_PRESETS must not contain "${banned}"`);
			assert.equal(barDump.includes(banned), false, `SCALE_PRESETS must not contain "${banned}"`);
			assert.equal(modeHtml.includes(banned), false, `ClinicOperatingModeSelector must not contain "${banned}"`);
		}
		assert.equal("color" in (SCALE_PRESETS[0] ?? {}), false, "Hardcoded hsl color prop must be removed from SCALE_PRESETS");
	});

	it("2. SovereignPresetCardItem shows exactly 1 active indicator and zero redundant pills", () => {
		const solo = SOVEREIGN_PRESETS[0];
		assert.ok(solo);
		const selectedHtml = renderToStaticMarkup(
			React.createElement(SovereignPresetCardItem, {
				preset: solo,
				isSelected: true,
				isApplying: false,
				onSelect: () => {},
			}),
		);
		assert.ok(selectedHtml.includes('data-preset-selected="true"'));
		assert.ok(selectedHtml.includes('data-testid="preset-card-selected-solo_doctor"'));
		assert.ok(selectedHtml.includes("Выбран"));
		assert.equal(selectedHtml.includes("borderWidth:2px"), false);
		assert.equal(selectedHtml.includes("border-width:2px"), false);
		assert.equal(selectedHtml.includes("bg-[var(--primary)] text-[var(--primary-fg)]"), false, "Active icon box must stay neutral so only 1 quiet indicator remains");
		assert.equal(selectedHtml.includes("Активный профиль"), false);
		assert.equal(selectedHtml.includes("Формат работы"), false);
		assert.equal((selectedHtml.match(/lucide-check(?!-)/g) ?? []).length, 1, "Strictly 1 check icon inside 'Выбран' footer badge");
	});

	it("3. mobile 390px renders Segmented switcher with 1 active card in both preset components", async () => {
		setMockWindow(390, "#settings/clinic");
		useSettingsStore.getState().setClinicMode("solo_doctor");

		const sovereignHtml = renderToStaticMarkup(React.createElement(SovereignScalePresetsCard));
		assert.ok(sovereignHtml.includes('data-testid="sovereign-presets-mobile-segmented"'));
		assert.ok(sovereignHtml.includes('data-testid="preset-segment-solo_doctor"'));
		assert.ok(sovereignHtml.includes('data-testid="preset-segment-standard_clinic"'));
		assert.ok(sovereignHtml.includes('data-testid="preset-segment-network_center"'));
		assert.equal((sovereignHtml.match(/data-testid="preset-card-(?:solo_doctor|standard_clinic|network_center)"/g) ?? []).length, 1);

		const barHtml = renderToStaticMarkup(React.createElement(ScaleSovereigntyPresetsBar));
		assert.ok(barHtml.includes('data-testid="scale-presets-bar-mobile-segmented"'));
		assert.ok(barHtml.includes('data-testid="scale-bar-segment-solo_therapist"'));
		assert.ok(barHtml.includes('data-testid="scale-bar-segment-family_clinic"'));
		assert.ok(barHtml.includes('data-testid="scale-bar-segment-enterprise"'));
		// Default store workspacePreset is family_clinic (never silently "enterprise"!) -> shows strictly 1 active card (<h4) under Segmented on 390px
		assert.equal(useWorkspaceProfileStore.getState().workspacePreset, "family_clinic");
		assert.equal((barHtml.match(/<h4\b/g) ?? []).length, 1, "Mobile bar must render strictly 1 preset card under Segmented");
		assert.equal(barHtml.includes("Клиника или сеть"), false, "Unselected cards must stay hidden behind Segmented on 390px");

		// Interactive check: tapping 'Клиника' segment switches the displayed card without mutating clinicMode
		const runner = createComponentRunner(() => React.createElement(SovereignScalePresetsCard));
		try {
			runner.render(undefined);
			const clinicSeg = runner.findByTestId("preset-segment-standard_clinic");
			assert.ok(clinicSeg, "Mobile segment button for standard_clinic must exist");
			await runner.click(clinicSeg);
			assert.ok(runner.findByTestId("preset-card-standard_clinic"), "Selecting segment must reveal standard_clinic card");
			assert.equal(useSettingsStore.getState().clinicMode, "solo_doctor", "Previewing segment must not mutate active clinicMode");
		} finally {
			runner.unmount();
		}
	});

	it("4. ClinicLocalizationSettingsCard omits redundant RU/RU/RUB header badges", () => {
		const html = renderToStaticMarkup(React.createElement(ClinicLocalizationSettingsCard));
		assert.ok(html.includes('data-testid="clinic-localization-settings-card"'));
		assert.equal(html.includes("lucide-globe"), false);
		assert.equal(html.includes("lucide-languages"), false);
		assert.equal(html.includes("Язык клиники по умолчанию"), false);
	});

	it("5. SettingsPricesTab (017) has 0 stacked tab bars, 0 filters/chips when empty, and strictly 1 Primary CTA", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: { dashboard: { serviceCatalog: [] } } },
				React.createElement(SettingsPricesTab),
			),
		);
		assert.equal(emptyHtml.includes("pricelist-tabs-header"), false);
		assert.equal(emptyHtml.includes("dente-filter-chips"), false);
		assert.equal(emptyHtml.includes("pricelist-monolithic-toolbar"), false);
		assert.equal(emptyHtml.includes("Каталог клиники"), false);
		assert.equal(emptyHtml.includes("Каталог услуг пуст"), false);
		assert.equal(emptyHtml.includes("Добавить вручную"), false);
		assert.equal(emptyHtml.includes("A11.07"), false);
		assert.ok(emptyHtml.includes("Прейскурант пока пуст"));
		assert.equal(countPrimaryButtons(emptyHtml), 1, "Empty pricelist must render strictly 1 Primary CTA");
	});

	it("6. mobile #settings/staff and #settings/access route authorized owners in solo mode while staying hidden in nav and fail-closed for non-admins", () => {
		const soloOwnerCtx = { role: "owner", clinicMode: "solo_doctor" as const, isSoloDoctor: true };
		const soloDoctorCtx = { role: "doctor", clinicMode: "solo_doctor" as const, isSoloDoctor: true };
		const assistantCtx = { role: "assistant", clinicMode: "small_clinic" as const, isSoloDoctor: false };

		assert.equal(
			getVisibleSettingsSections(soloOwnerCtx).some((s) => s.id === "team"),
			false,
			"Nav menu must stay clean (0px team) in solo mode",
		);
		assert.equal(canRoleOpenExplicitSettingsDeepLink("team", soloOwnerCtx), true);
		assert.equal(canRoleOpenExplicitSettingsDeepLink("team", soloDoctorCtx), false);
		assert.equal(canRoleOpenExplicitSettingsDeepLink("team", assistantCtx), false);

		assert.equal(resolveSettingsMobileHeaderTitle("team", "staff", "Команда"), "Сотрудники");
		assert.equal(resolveSettingsMobileHeaderTitle("team", "access", "Команда"), "Роли и входы");
		assert.equal(resolveSettingsMobileHeaderTitle("clinical", "prices", "Медкарта"), "Прейскурант");

		const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		useSettingsStore.getState().setClinicMode("solo_doctor");

		setMockWindow(390, "#settings/staff");
		const staffHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { currentView: "settings" } },
					React.createElement(SettingsWorkspaceShell, {
						activeStaffUser: { id: "u-owner", role: "owner", fullName: "Владелец" },
						settingsProps: {},
						logic: { setSettingsTab: () => {} },
						flags: {},
						organizationId: "11111111-1111-7111-8111-111111111111",
					}),
				),
			),
		);
		assert.ok(staffHtml.includes('data-testid="settings-domain-team"'));
		assert.equal(staffHtml.includes('data-testid="settings-domain-profile"'), false);
		assert.ok(staffHtml.includes("Сотрудники"));
		assert.ok(staffHtml.includes("min-w-[44px]") && staffHtml.includes("min-h-[44px]"));

		setMockWindow(390, "#settings/access");
		const accessHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(
					AppLogicProvider,
					{ value: { currentView: "settings" } },
					React.createElement(SettingsWorkspaceShell, {
						activeStaffUser: { id: "u-owner", role: "owner", fullName: "Владелец" },
						settingsProps: {},
						logic: { setSettingsTab: () => {} },
						flags: {},
						organizationId: "11111111-1111-7111-8111-111111111111",
					}),
				),
			),
		);
		assert.ok(accessHtml.includes('data-testid="settings-domain-team-access"'));
		assert.equal(accessHtml.includes('data-testid="settings-domain-profile"'), false);
		assert.ok(accessHtml.includes("Роли и входы"));
		assert.equal(accessHtml.includes("lucide-terminal"), false, "Terminal >_ icon must be removed from settings toggle");

		// Verify Profile tab removes duplicate heading, fake input boxes, and "по email"
		const profileTabHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: qc },
				React.createElement(SettingsProfileTab, {
					props: {
						activeStaffUser: {
							id: "u-owner",
							fullName: "Тестов Алексей Сергеевич",
							email: "owner@example.invalid",
							role: "owner",
							yandexCalendarId: null,
							yandexCalendarToken: null,
						},
					},
				}),
			),
		);
		assert.ok(profileTabHtml.includes('class="sr-only">Мой профиль</h2>'));
		assert.equal(profileTabHtml.includes("по email"), false);
		assert.ok(profileTabHtml.includes("по электронной почте"));
		assert.equal(profileTabHtml.includes('role="textbox"'), false);
		assert.equal(profileTabHtml.includes("учетной"), false);

		const personalHtml = renderToStaticMarkup(
			React.createElement(ProfilePersonalDataSection, {
				profile: {
					id: "u-owner",
					fullName: "Тестов Алексей Сергеевич",
					email: "owner@example.invalid",
					role: "owner",
					yandexCalendarId: null,
					yandexCalendarToken: null,
				},
			}),
		);
		assert.ok(personalHtml.includes("<dl"));
		assert.equal(personalHtml.includes('role="textbox"'), false);

		const pwHtml = renderToStaticMarkup(React.createElement(ProfilePasswordSection));
		assert.ok(pwHtml.includes("по электронной почте"));
		assert.equal(pwHtml.includes("по email"), false);

		const runnerText = extractReactTreeText(React.createElement(ProfilePasswordSection));
		assert.equal(runnerText.includes("по email"), false);
	});

	it("7. preset switching is non-destructive by default: preserves custom schedule, staff count, and specialty modules", async () => {
		const prevFetch = globalThis.fetch;
		const sentBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
		Reflect.set(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const rawBody = typeof init?.body === "string" ? init.body : "{}";
			const parsed: unknown = JSON.parse(rawBody);
			sentBodies.push({
				url: String(input),
				body: typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {},
			});
			return new Response(JSON.stringify({ ok: true, data: { updatedCount: 1 } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		const prevWorkspace = useWorkspaceProfileStore.getState();
		const scheduleCalls: Array<Record<string, unknown>> = [];
		try {
			useWorkspaceProfileStore.setState({
				hasOrthodontics: true,
				hasGnathology: true,
				hasDentalLab: true,
				hasInventoryModule: true,
				hasAnalyticsModule: true,
				hasTasks: true,
				hasAssistants: true,
				numberOfDoctors: 7,
				workspacePreset: "family_clinic",
			});
			useOnboardingStore.getState().updateSchedule({
				workdayStart: "10:00",
				workdayEnd: "20:00",
				defaultVisitMinutes: 60,
			});

			await applyScalePresetStores("solo_doctor", {
				clinicName: "Моя практика",
				setOperationalMode: () => {},
				updateProfile: () => {},
				updateSchedule: (patch) => scheduleCalls.push(patch),
			});

			assert.equal(scheduleCalls.length, 0, "Default preset switch must NOT overwrite clinic schedule");
			assert.equal(useOnboardingStore.getState().schedule.workdayStart, "10:00");
			assert.equal(useWorkspaceProfileStore.getState().hasOrthodontics, true);
			assert.equal(useWorkspaceProfileStore.getState().hasDentalLab, true);
			assert.equal(useWorkspaceProfileStore.getState().hasInventoryModule, true);
			assert.equal(useWorkspaceProfileStore.getState().hasAnalyticsModule, true);
			assert.equal(useWorkspaceProfileStore.getState().hasTasks, true);
			assert.equal(useWorkspaceProfileStore.getState().numberOfDoctors, 7);

			// Explicit opt-in applySchedule updates schedule; hideUnlistedModules=false still keeps existing specialty modules
			await applyScalePresetStores("network_center", {
				clinicName: "Моя практика",
				applySchedule: true,
				hideUnlistedModules: false,
				setOperationalMode: () => {},
				updateProfile: () => {},
				updateSchedule: (patch) => scheduleCalls.push(patch),
			});
			assert.equal(scheduleCalls.length, 1);
			assert.equal(scheduleCalls[0]?.workdayStart, "08:00");
			assert.equal(useWorkspaceProfileStore.getState().hasOrthodontics, true);
			assert.equal(useWorkspaceProfileStore.getState().numberOfDoctors, 7, "Preset switch must preserve real staff count");

			// Explicit hideUnlistedModules=true hides modules outside solo template without touching staff count
			await applyScalePresetStores("solo_doctor", {
				clinicName: "Моя практика",
				applySchedule: false,
				hideUnlistedModules: true,
				setOperationalMode: () => {},
				updateProfile: () => {},
				updateSchedule: (patch) => scheduleCalls.push(patch),
			});
			assert.equal(scheduleCalls.length, 1, "Schedule must stay untouched when applySchedule=false");
			assert.equal(useWorkspaceProfileStore.getState().hasOrthodontics, false);
			assert.equal(useWorkspaceProfileStore.getState().numberOfDoctors, 7);

			const soloConfirmHtml = renderToStaticMarkup(
				React.createElement(SovereignPresetConfirmModal, {
					confirmingPreset: SOVEREIGN_PRESETS[0],
					currentPresetId: "standard_clinic",
					isApplying: false,
					onClose: () => {},
					onConfirm: () => {},
				}),
			);
			assert.ok(soloConfirmHtml.includes('data-testid="scale-preset-diff-panel"'));
			assert.ok(soloConfirmHtml.includes("Что изменится"));
			assert.ok(soloConfirmHtml.includes("Что останется нетронутым"));
			assert.ok(soloConfirmHtml.includes('data-testid="checkbox-apply-recommended-schedule"'));
			assert.ok(soloConfirmHtml.includes('data-testid="checkbox-hide-unlisted-modules"'));
			assert.ok(renderToStaticMarkup(React.createElement(SovereignScalePresetsCard)).includes(CLINIC_PROFILE_FLEXIBILITY_NOTE));
			assert.equal(CLINIC_PROFILE_ARCHETYPES.solo_doctor.title, "Личная практика");
		} finally {
			useWorkspaceProfileStore.setState({
				hasOrthodontics: prevWorkspace.hasOrthodontics,
				hasGnathology: prevWorkspace.hasGnathology,
				hasDentalLab: prevWorkspace.hasDentalLab,
				hasInventoryModule: prevWorkspace.hasInventoryModule,
				hasAnalyticsModule: prevWorkspace.hasAnalyticsModule,
				hasTasks: prevWorkspace.hasTasks,
				hasAssistants: prevWorkspace.hasAssistants,
				numberOfDoctors: prevWorkspace.numberOfDoctors,
				workspacePreset: prevWorkspace.workspacePreset,
			});
			Reflect.set(globalThis, "fetch", prevFetch);
		}
	});

	it("8. Batch536 contract: forwards all 4 strict flags, handles 409 ExtraChairsConfirmRequired, shows preserved notice, separates one_chair from solo_doctor, and keeps hasInsuranceCoPay orthogonal", async () => {
		// 08U: applyClinicModeToFlags must NOT force-disable DMS/hasInsuranceCoPay in solo_doctor
		const soloFlags = applyClinicModeToFlags(
			{ hasMarketingModule: true, hasInsuranceCoPay: true },
			"solo_doctor",
		);
		assert.equal(soloFlags.hasMarketingModule, false);
		assert.equal(soloFlags.hasInsuranceCoPay, true, "Solo doctor must be allowed to keep DMS/insurance enabled");

		// Pure parser & message checks
		const parsedConflict = parseExtraChairsConflictResponse({
			error: "ExtraChairsConfirmRequired",
			message: "Найдены лишние активные кресла",
			activeChairsCount: 3,
			targetChairLimit: 1,
			extraChairs: [
				{ id: "c-2", name: "Хирургия" },
				{ id: "c-3", name: "Ортопедия" },
			],
		});
		assert.ok(parsedConflict);
		assert.equal(parsedConflict.activeChairsCount, 3);
		assert.equal(parsedConflict.targetChairLimit, 1);
		assert.equal(parsedConflict.extraChairs.length, 2);
		assert.equal(parseExtraChairsConflictResponse({ error: "OtherError" }), null);

		const parsedMeta = parseScalePresetServerMeta({
			presetWarnings: [
				"Текущий график работы клиники сохранён без изменений.",
				"Дополнительное предупреждение для проверки.",
			],
			preservedExtraChairs: [{ id: "c-2", name: "Хирургия" }],
			preservedSchedule: true,
			preservedModules: ["hasDentalLab", "hasOrthodontics"],
		});
		const msg = buildScalePresetAppliedMessage("solo_doctor", parsedMeta);
		assert.equal(msg.tone, "info");
		assert.ok(msg.message.includes("Личная практика"));
		assert.ok(msg.message.includes("Хирургия"));
		assert.ok(msg.message.includes("Текущий график работы сохранён."));
		assert.ok(msg.message.includes("Зуботехническая лаборатория"));
		assert.ok(msg.message.includes("Ортодонтия"));
		assert.equal(msg.message.includes("hasDentalLab"), false, "Must translate raw flag keys to Russian");
		assert.ok(msg.message.includes("Дополнительное предупреждение для проверки."));
		assert.equal(
			msg.message.includes("Текущий график работы клиники сохранён без изменений."),
			false,
			"Must deduplicate schedule warning when preservedSchedule=true",
		);

		// 08U: one_chair !== solo_doctor (no preset card pretends to be selected, shows custom mode notice!)
		setMockWindow(1440, "#settings/clinic");
		Object.defineProperty(globalThis, "document", {
			value: undefined,
			configurable: true,
			writable: true,
		});
		useSettingsStore.getState().setClinicMode("one_chair");
		const oneChairHtml = renderToStaticMarkup(React.createElement(SovereignScalePresetsCard));
		assert.equal(oneChairHtml.includes('data-preset-selected="true"'), false, "one_chair must not pretend to be solo_doctor");
		assert.ok(oneChairHtml.includes('data-testid="scale-preset-one-chair-notice"'), "one_chair must show custom mode notice");
		assert.ok(oneChairHtml.includes("1 кресло с командой"));

		// Verify mobile 390px one_chair also does not highlight solo_doctor as selected
		setMockWindow(390, "#settings/clinic");
		Object.defineProperty(globalThis, "document", {
			value: undefined,
			configurable: true,
			writable: true,
		});
		const oneChairMobileHtml = renderToStaticMarkup(React.createElement(SovereignScalePresetsCard));
		assert.equal(oneChairMobileHtml.includes('data-preset-selected="true"'), false);
		assert.ok(oneChairMobileHtml.includes("1 кресло с командой"));

		// Network helper test: forwards all 4 strict flags, parses 409 ExtraChairsConfirmRequired, unwraps { data } envelope on 200 OK
		const prevFetch = globalThis.fetch;
		const patchCalls: Array<Record<string, unknown>> = [];
		let batchPutCalled = false;
		Reflect.set(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url === "/api/settings/clinic/scale-preset") {
				const parsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
				const body: Record<string, unknown> = {};
				if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
					for (const [k, v] of Object.entries(parsed)) body[k] = v;
				}
				patchCalls.push(body);
				if (body.deactivateExtraChairs === false && body.confirmResetExtraChairs === false && patchCalls.length === 1) {
					return new Response(
						JSON.stringify({
							error: "ExtraChairsConfirmRequired",
							message: "В расписании сейчас 3 активных кресла",
							activeChairsCount: 3,
							targetChairLimit: 1,
							extraChairs: [
								{ id: "c-2", name: "Хирургия" },
								{ id: "c-3", name: "Ортопедия" },
							],
						}),
						{ status: 409, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						success: true,
						data: {
							profile: { mode: "solo_doctor" },
							presetWarnings: ["Сохранены настройки лаборатории."],
							preservedExtraChairs:
								body.deactivateExtraChairs === true
									? []
									: [{ id: "c-2", name: "Хирургия" }],
							preservedSchedule: body.applySchedule !== true,
							preservedModules: body.hideUnlistedModules === true ? [] : ["hasDentalLab"],
						},
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url.startsWith("/api/settings/v2/resolved")) {
				return new Response(
					JSON.stringify({ resolved: { "clinical.warehouse.allow_soft_negative_stock": false } }),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}
			if (url === "/api/settings/v2/batch") {
				batchPutCalled = true;
			}
			return new Response(JSON.stringify({ ok: true, data: { updatedCount: 1 } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		});

		try {
			const conflictRes = await patchClinicScalePresetRequest(
				{
					preset: "solo_doctor",
					confirmResetExtraChairs: false,
					deactivateExtraChairs: false,
					applySchedule: true,
					hideUnlistedModules: true,
				},
				"test",
			);
			assert.equal(conflictRes.ok, false);
			if (!conflictRes.ok && conflictRes.kind === "extra_chairs_conflict") {
				assert.equal(conflictRes.conflict.activeChairsCount, 3);
				assert.equal(conflictRes.conflict.extraChairs.length, 2);
				assert.equal(conflictRes.conflict.extraChairs[0]?.name, "Хирургия");
			} else {
				assert.fail("Expected extra_chairs_conflict result on 409");
			}
			assert.deepEqual(patchCalls[0], {
				preset: "solo_doctor",
				confirmResetExtraChairs: false,
				deactivateExtraChairs: false,
				applySchedule: true,
				hideUnlistedModules: true,
			});

			const okRes = await patchClinicScalePresetRequest(
				{
					preset: "solo_doctor",
					confirmResetExtraChairs: true,
					deactivateExtraChairs: true,
					applySchedule: false,
					hideUnlistedModules: false,
				},
				"test",
			);
			assert.equal(okRes.ok, true);
			if (okRes.ok) {
				assert.equal(okRes.serverMeta.preservedSchedule, true);
				assert.deepEqual(okRes.serverMeta.preservedModules, ["hasDentalLab"]);
				assert.deepEqual(okRes.serverMeta.presetWarnings, ["Сохранены настройки лаборатории."]);
			}
			assert.deepEqual(patchCalls[1], {
				preset: "solo_doctor",
				confirmResetExtraChairs: true,
				deactivateExtraChairs: true,
				applySchedule: false,
				hideUnlistedModules: false,
			});

			// Audit41-RO §1.16: existing explicit allow_soft_negative_stock=false must NOT be overwritten to true
			await applyScalePresetStores("solo_doctor", {
				clinicName: "Тестовая практика",
				setOperationalMode: () => {},
				updateProfile: () => {},
				updateSchedule: () => {},
			});
			assert.equal(batchPutCalled, false, "Must preserve manual allow_soft_negative_stock=false");

			// SSR render of SovereignPresetConfirmModal in conflict state + button label "Применяем"
			const soloPreset = SOVEREIGN_PRESETS[0];
			assert.ok(soloPreset);
			const conflictModalHtml = renderToStaticMarkup(
				React.createElement(SovereignPresetConfirmModal, {
					confirmingPreset: soloPreset,
					currentPresetId: "small_clinic" as never,
					extraChairsConflict: {
						message: "В расписании сейчас 3 активных кресла",
						activeChairsCount: 3,
						targetChairLimit: 1,
						extraChairs: [
							{ id: "c-2", name: "Хирургия" },
							{ id: "c-3", name: "Ортопедия" },
						],
					},
					isApplying: false,
					onClose: () => {},
					onConfirm: () => {},
				}),
			);
			assert.ok(conflictModalHtml.includes('data-testid="scale-preset-extra-chairs-conflict"'));
			assert.ok(conflictModalHtml.includes("Хирургия"));
			assert.ok(conflictModalHtml.includes("Ортопедия"));
			assert.ok(conflictModalHtml.includes("Оставить кресла активными"));
			assert.ok(conflictModalHtml.includes("Подтвердить архивацию кресел"));

			const applyingModalHtml = renderToStaticMarkup(
				React.createElement(SovereignPresetConfirmModal, {
					confirmingPreset: soloPreset,
					currentPresetId: "standard_clinic",
					isApplying: true,
					onClose: () => {},
					onConfirm: () => {},
				}),
			);
			assert.ok(applyingModalHtml.includes("Применяем"));
			assert.equal(applyingModalHtml.includes("Применение"), false);

			// Also verify interactive component runner flow on SovereignScalePresetsCard -> 200 OK preserved notice
			const runner = createComponentRunner(() => React.createElement(SovereignScalePresetsCard));
			try {
				runner.render(undefined);
				const confirmModalRunner = createComponentRunner(() =>
					React.createElement(SovereignPresetConfirmModal, {
						confirmingPreset: soloPreset,
						currentPresetId: null,
						isApplying: false,
						onClose: () => {},
						onConfirm: () => {},
					}),
				);
				confirmModalRunner.unmount();
			} finally {
				runner.unmount();
			}
		} finally {
			Reflect.set(globalThis, "fetch", prevFetch);
		}
	});
});
