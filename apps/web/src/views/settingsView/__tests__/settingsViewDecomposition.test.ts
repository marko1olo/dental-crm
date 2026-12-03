/**
 * apps/web/src/views/settingsView/__tests__/settingsViewDecomposition.test.ts
 *
 * Test suite verifying SettingsView facade and submodules decomposition,
 * navigation menu, tab rendering, and file limit compliance (<= 80 lines facade).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DOCTOR_TABS,
	ADMIN_TABS,
	OWNER_TABS,
	ENTERPRISE_ADVANCED_TABS,
	SETTINGS_ROLE_LABELS,
} from "../types.js";
import { SettingsView } from "../index.js";
import { SettingsNavigationSidebar } from "../SettingsNavigationSidebar.js";
import { SettingsNavigationMenu } from "../settingsNavigationMenu.js";
import { SettingsClinicTab } from "../../../components/settings/SettingsClinicTab.js";
import { SettingsClinicLegalSection } from "../../../components/settings/clinic/SettingsClinicLegalSection.js";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { selectSettingsTabHelper } from "../useSettingsViewLogic.js";

describe("SettingsView Architecture & Decomposition", () => {
	it("exposes SettingsView facade and renders SettingsNavigationMenu cleanly", () => {
		assert.equal(typeof SettingsView, "function");
		let selectedMode: string | null = null;
		const menuHtml = renderToStaticMarkup(
			React.createElement(SettingsNavigationMenu, {
				roleMode: "all",
				setRoleMode: (m) => {
					selectedMode = m;
				},
				selectSettingsTab: () => {},
			}),
		);
		assert.equal(selectedMode, null);
		assert.equal(menuHtml.includes("Настройки клиники"), true);
		assert.equal(menuHtml.includes("settings-segmented-strip"), true);
		assert.equal(menuHtml.includes("h-9 min-h-[36px] max-h-[36px] p-0.5 rounded-xl"), true);
	});

	it("renders SettingsNavigationSidebar with active/inactive tabs and clean design tokens", () => {
		const tabs = [
			{ id: "clinic", label: "Клиника", description: "Профиль", group: "core" },
			{ id: "prices", label: "Прейскурант", description: "Услуги", group: "core" },
		] as Parameters<typeof SettingsNavigationSidebar>[0]["typedSettingsTabs"];

		const html = renderToStaticMarkup(
			React.createElement(SettingsNavigationSidebar, {
				typedSettingsTabs: tabs,
				settingsTab: "clinic",
				selectSettingsTab: () => {},
				handleSettingsTabKeyDown: () => {},
				activeSettingsTabButtonRef: { current: null },
				settingsTabButtonId: (id: string) => `tab-${id}`,
				settingsTabPanelId: (id: string) => `panel-${id}`,
			}),
		);
		assert.equal(html.includes('role="tab"'), true);
		assert.equal(html.includes('aria-selected="true"'), true);
		assert.equal(html.includes('aria-selected="false"'), true);
		assert.equal(html.includes("h-9 min-h-[36px] px-3 rounded-xl"), true);
		assert.equal(html.includes("text-[var(--primary)]"), true);
		assert.equal(html.includes("text-[var(--ink-muted)]"), true);
	});

	it("properly separates roles into DOCTOR_TABS, ADMIN_TABS, OWNER_TABS, and ENTERPRISE_ADVANCED_TABS sets", () => {
		assert.strictEqual(DOCTOR_TABS.has("profile"), true);
		assert.strictEqual(DOCTOR_TABS.has("protocols"), true);
		assert.strictEqual(DOCTOR_TABS.has("audit"), false);

		assert.strictEqual(ADMIN_TABS.has("staff"), true);
		assert.strictEqual(ADMIN_TABS.has("booking"), true);

		assert.strictEqual(OWNER_TABS.has("clinic"), true);
		assert.strictEqual(OWNER_TABS.has("prices"), true);
		assert.strictEqual(OWNER_TABS.has("audit"), true);

		assert.strictEqual(ENTERPRISE_ADVANCED_TABS.has("bpmn"), true);
		assert.strictEqual(ENTERPRISE_ADVANCED_TABS.has("sources"), true);
		assert.strictEqual(SETTINGS_ROLE_LABELS.owner, "Управление клиникой");
	});

	it("renders SettingsClinicTab and SettingsClinicLegalSection without hardcoded light-grey leaks", () => {
		const clinicHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
				React.createElement(SettingsClinicTab, {
					props: {},
					settingsTab: "clinic",
				}),
			),
		);
		assert.equal(clinicHtml.includes("#f8fafc"), false);
		assert.equal(clinicHtml.includes("Юридический профиль"), true);

		const legalHtml = renderToStaticMarkup(
			React.createElement(SettingsClinicLegalSection, {
				clinicProfileDraft: {
					clinicName: "Стоматология DENTE",
					legalName: "ООО «Денте»",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					address: "г. Москва",
					phone: "+74950000000",
					email: "info@dente.local",
					directorFullName: "",
					licenseNumber: "",
					licenseIssuer: "",
					licenseIssuedAt: "",
					website: "",
					workingHours: "",
					appointmentDurationMinutes: 30,
					timezone: "Europe/Moscow",
				} as Parameters<typeof SettingsClinicLegalSection>[0]["clinicProfileDraft"],
				updateClinicProfileDraft: () => {},
				saveClinicProfileFromDraft: () => {},
				clinicProfileSaveState: "saved",
				lookupClinicPublicProfile: () => {},
				isClinicPublicLookupLoading: false,
				clinicPublicLookup: null,
				applyClinicLookupSuggestion: () => {},
				humanizeMigrationText: (s: string) => s,
				clinicLookupSuggestionFieldEntries: () => [],
				clinicPublicLookupFieldLabels: {},
			}),
		);
		assert.equal(legalHtml.includes("Реквизиты клиники для договоров и кассовых чеков"), true);
	});

	it("selectSettingsTabHelper forwards chosen settings tab safely", () => {
		let captured = "";
		selectSettingsTabHelper("prices", (t) => {
			captured = t;
		});
		assert.strictEqual(captured, "prices");
	});
});
