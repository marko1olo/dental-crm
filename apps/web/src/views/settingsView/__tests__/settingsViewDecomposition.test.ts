/**
 * apps/web/src/views/settingsView/__tests__/settingsViewDecomposition.test.ts
 *
 * Verifies unified SettingsView -> SettingsWorkspaceShell architecture,
 * design tokens, legacy compatibility, and removal of deprecated 4-mode switchers.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsView } from "../index.js";
import { SettingsClinicTab } from "../../../components/settings/SettingsClinicTab.js";
import { SettingsClinicLegalSection } from "../../../components/settings/clinic/SettingsClinicLegalSection.js";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { selectSettingsTabHelper } from "../useSettingsViewLogic.js";

describe("SettingsView Unified Shell Architecture", () => {
	it("renders SettingsView via unified SettingsWorkspaceShell without legacy 4-mode switcher", () => {
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const html = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: {} as Parameters<typeof AppLogicProvider>[0]["value"] },
					React.createElement(SettingsView, {
						activeStaffUser: { id: "u-1", role: "owner", fullName: "Орлов А.В." },
					}),
				),
			),
		);
		assert.equal(html.includes('data-testid="settings-view"'), true);
		assert.equal(html.includes("Настройки клиники"), true);
		assert.equal(html.includes('data-testid="settings-search-input"'), true);
		assert.equal(html.includes('data-testid="settings-nav-profile"'), true);
		assert.equal(html.includes('data-testid="settings-nav-clinic"'), true);
		assert.equal(html.includes('data-testid="settings-nav-it_admin"'), false);
		assert.equal(html.includes("btn-settings-role-doctor"), false);
		assert.equal(html.includes("x-dente-admin-secret"), false);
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
