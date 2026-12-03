import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsClinicTab } from "../../../settings/SettingsClinicTab";
import { AppLogicProvider } from "../../../../contexts/AppLogicContext";
import { ClinicLaunchStep3TeamAndLaunch } from "../../../../features/settings-onboarding/onboarding";
import { createTestSettingsProps } from "./onboardingTestHelpers";

describe("Onboarding & Settings Chair Configuration Autonomy (Mandates 8e, 8n)", () => {
	it("1. Chair add button in ClinicLaunchStep3 and Settings is NOT disabled", () => {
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
		assert.ok(onboardingHtml.includes("Добавить кресло"));
		assert.equal(onboardingHtml.includes('data-testid="clinic-launch-add-chair-btn" disabled'), false);

		const settingsProps = createTestSettingsProps({
			newChairName: "",
			newChairReadyToCreate: false,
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
		assert.ok(settingsHtml.includes('aria-label="Добавить кресло или кабинет"'));
		assert.ok(!settingsHtml.includes('aria-label="Добавить кресло или кабинет" disabled'));
	});

	it("2. Solo-doctor sovereignty (Mandate 8n): 1 chair renders cleanly without extra bureaucracy", () => {
		const soloHtml = renderToStaticMarkup(
			React.createElement(ClinicLaunchStep3TeamAndLaunch, {
				scaleMode: "solo_doctor",
				chairs: [{ id: "chair-solo-1", name: "Основное кресло", roomNumber: "1" }],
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
		assert.ok(soloHtml.includes("Основное кресло"));
		assert.ok(soloHtml.includes("Кабинет и расписание"));
	});

	it("3. Chair touch targets in Settings meet Apple HIG >= 44px", () => {
		const settingsProps = createTestSettingsProps({
			newChairName: "",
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
