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
import { SOVEREIGN_PRESETS } from "../components/onboarding/scalePresetsModules/scalePresetsTypesAndConstants.js";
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
import { applyScalePresetStores } from "../components/onboarding/scalePresetsModules/scalePresetsStoreApplier.js";
import { SovereignPresetConfirmModal } from "../components/onboarding/scalePresetsModules/SovereignPresetConfirmModal.js";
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
		assert.equal(resolveSettingsMobileHeaderTitle("team", "access", "Команда"), "Доступы");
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
		assert.ok(accessHtml.includes("Доступы"));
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
});
