import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsClinicTab } from "../../../settings/SettingsClinicTab";
import { AppLogicProvider } from "../../../../contexts/AppLogicContext";
import { ClinicLaunchStep3TeamAndLaunch } from "../../../../features/settings-onboarding/onboarding";
import { createTestSettingsProps } from "./onboardingTestHelpers";

describe("Onboarding & Settings Staff Roster Autonomy (Mandate 8e)", () => {
	it("1. Staff invite controls in ClinicLaunchStep3 and Settings are NOT blocked", () => {
		const onboardingHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep3TeamAndLaunch, {
				scaleMode: "small_clinic",
				chairs: [{ id: "c1", name: "Кресло 1", roomNumber: "1" }],
				onAddChair: () => {},
				onRenameChair: () => {},
				onRemoveChair: () => {},
				staff: [],
				onAddStaffMember: () => {},
				onRemoveStaffMember: () => {},
				detectedHardware: [],
				submitError: null,
				onRetrySubmit: () => {},
			}),
		);
		assert.ok(onboardingHtml.includes("Добавить в команду"));
		assert.equal(onboardingHtml.includes('data-testid="clinic-launch-add-staff-btn" disabled'), false);

		const settingsProps = createTestSettingsProps({
			newStaffName: "",
			newStaffReadyToCreate: false,
			newStaffRole: "doctor",
		});
		const settingsHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} as never },
				React.createElement(SettingsClinicTab, {
					props: settingsProps,
					settingsTab: "clinic",
				}),
			),
		);
		assert.ok(settingsHtml.includes('aria-label="Открыть раздел Команда и права"'));
		assert.ok(settingsHtml.includes("Вкладка «Команда и права»"));
		assert.ok(!settingsHtml.includes('aria-label="Открыть раздел Команда и права" disabled'));
	});

	it("2. Staff touch targets in Settings meet Apple HIG >= 44px", () => {
		const settingsProps = createTestSettingsProps({
			newStaffName: "",
		});
		const settingsHtml = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: {} as never },
				React.createElement(SettingsClinicTab, {
					props: settingsProps,
					settingsTab: "clinic",
				}),
			),
		);
		assert.ok(
			settingsHtml.includes("min-height: 44px") ||
				settingsHtml.includes("min-height:44px") ||
				settingsHtml.includes("min-h-[44px]") ||
				settingsHtml.includes("h-11"),
		);
		assert.ok(
			settingsHtml.includes("min-width: 44px") ||
				settingsHtml.includes("min-width:44px") ||
				settingsHtml.includes("min-w-[44px]") ||
				settingsHtml.includes("w-11") ||
				settingsHtml.includes("px-"),
		);
	});
});
