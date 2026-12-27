/**
 * apps/web/src/components/settings/__tests__/settingsStaffFourCanonicalRolesAndAutonomy.test.ts
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AppLogicProvider } from "../../../contexts/AppLogicContext.js";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";
import { SettingsWorkspaceShell } from "../../../features/settings-onboarding/shell/SettingsWorkspaceShell.js";
import { GranularRoleMatrixView, CANONICAL_ROLE_PROFILES } from "../GranularRoleMatrixView.js";
import { DoctorSnilsValidationWidget } from "../DoctorSnilsValidationWidget.js";
import { StaffProfileFooter } from "../staff/profile/StaffProfileFooter.js";
import { ClinicChairCard } from "../clinic/chairsModules/ClinicChairCard.js";

describe("Settings & Staff Four Canonical Roles & Autonomy Inquisition", () => {
	it("1. Four canonical role keys cover doctor, administrator/registrar, assistant, owner", () => {
		const keys = CANONICAL_ROLE_PROFILES.map((p) => p.id);
		assert.ok(keys.includes("doctor"));
		assert.ok(keys.includes("registrar"));
		assert.ok(keys.includes("assistant"));
		assert.ok(keys.includes("owner"));
	});

	it("2. GranularRoleMatrixView renders 4 canonical profiles without bg-white", () => {
		const html = renderToStaticMarkup(React.createElement(GranularRoleMatrixView, { initialRole: "doctor" }));
		assert.ok(html.includes("Врач"));
		assert.ok(html.includes("Администратор"));
		assert.ok(html.includes("Ассистент"));
		assert.ok(html.includes("Главврач"));
		assert.equal(html.includes("bg-white"), false);
	});

	it("3. ClinicChairCard & live SettingsWorkspaceShell eradicate competitor brands (StomX, IDENT)", () => {
		const chairProps: React.ComponentProps<typeof ClinicChairCard> = {
			chair: {
				id: "ch-1",
				name: "Кресло 1",
				active: true,
			},
			rawScheduleDraft: {
				start: "09:00",
				end: "18:00",
				workingDays: [1, 2, 3, 4, 5],
				perDay: {},
			},
			scheduleSaveState: "idle",
			scheduleSaving: false,
			scheduleSaveLabel: "",
			specialtyLabels: { therapist: "Терапия" },
			typedWeekdayOptions: [{ value: 1, label: "Пн" }],
			updateChairScheduleDraft: () => {},
			toggleChairWorkingDay: () => {},
			updateChairScheduleDay: () => {},
			setChairPresetDays: () => {},
			applyChairHoursToAll: () => {},
			saveChairSchedule: async () => {},
			deleteChair: async () => {},
			showToast: () => {},
			onEditChair: () => {},
		};
		const chairHtml = renderToStaticMarkup(React.createElement(ClinicChairCard, chairProps));
		assert.equal(chairHtml.includes("StomX"), false);

		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const shellHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(
					AppLogicProvider,
					{ value: {} },
					React.createElement(SettingsWorkspaceShell, {
						activeStaffUser: { id: "u-owner", role: "owner", fullName: "Главврач" },
						settingsProps: {},
						logic: { setSettingsTab: () => {} },
						flags: {
							hasMarketingModule: true,
							hasAnalyticsModule: true,
							hasClinicalRules: true,
							hasInsuranceCoPay: true,
							hasBpmWorkflows: true,
						},
						organizationId: "11111111-1111-7111-8111-111111111111",
					}),
				),
			),
		);
		assert.equal(shellHtml.includes("Импорт из IDENT"), false);
		assert.equal(shellHtml.includes("StomX"), false);
		assert.ok(shellHtml.includes('data-testid="settings-view"'));
	});

	it("4. DoctorSnilsValidationWidget renders with var(--paper-soft) and var(--line) tokens, zero bg-white", () => {
		const html = renderToStaticMarkup(React.createElement(DoctorSnilsValidationWidget, { initialSnils: "" }));
		assert.equal(html.includes("bg-white"), false);
		assert.ok(html.includes("var(--paper-soft)") && html.includes("var(--line)"));
	});

	it("5. StaffProfileFooter Save button is enabled when not saving and has >= 44px touch target", () => {
		const html = renderToStaticMarkup(
			React.createElement(StaffProfileFooter, {
				onClose: () => {},
				onSave: () => {},
				isSaving: false,
			}),
		);
		assert.ok(html.includes("min-h-[44px]"));
		assert.equal(hasDisabledButtonAttr(html), false);
	});
});
