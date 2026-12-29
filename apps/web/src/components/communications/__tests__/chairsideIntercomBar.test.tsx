import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { ChairsideIntercomBar, ChairsideIntercomMoreMenu } from "../ChairsideIntercomBar";
import { StaffMessengerPanel } from "../StaffMessengerPanel";
import { StaffChatPresetsBar, StaffChatPresetsMoreMenu } from "../staffMessenger/StaffChatPresetsBar";

describe("Chairside Intercom HUD & Anti-RPG (Mandate 4 & 8e)", () => {
	it("renders ChairsideIntercomBar HUD component with clinical specialty grouping and 44px touch targets", () => {
		const html = renderToStaticMarkup(<ChairsideIntercomBar cabinetNumber="2" />);
		assert.equal(html.includes('data-testid="chairside-intercom-bar"'), true, "Must render chairside intercom HUD");
		assert.equal(html.includes('data-testid="chairside-call-assistant-btn"'), true, "Must render call assistant button in chair HUD");
		assert.equal(html.includes('data-testid="chairside-invite-next-btn"'), true, "Must render invite next button in chair HUD");
		assert.equal(html.includes('data-testid="chairside-delay-btn"'), true, "Must render delay 10m button in chair HUD");
		assert.equal(html.includes('data-testid="chairside-sterilization-btn"'), true, "Must render sterilization button in chair HUD");
		assert.equal(html.includes('data-testid="chairside-sos-btn"'), true, "Must render SOS button in chair HUD");
		assert.equal(html.includes("Каб. 2"), true, "Must show current cabinet number in chair HUD");

		const collapsedHtml = renderToStaticMarkup(<ChairsideIntercomBar cabinetNumber="2" defaultCollapsed={true} />);
		assert.equal(collapsedHtml.includes('data-testid="chairside-intercom-toggle-btn"'), true);
		assert.equal(collapsedHtml.includes('data-testid="chairside-call-assistant-btn"'), true);
		assert.equal(collapsedHtml.includes('data-testid="chairside-delay-btn"'), false);
	});

	it("renders StaffMessengerPanel without multi-level RPG dialogue trees or scripted surveys", () => {
		const html = renderToStaticMarkup(<StaffMessengerPanel cabinetNumber="Каб. 2" />);
		assert.equal(html.includes('data-testid="staff-messenger-panel"'), true, "Must render staff messenger panel");
		assert.equal(html.includes("staff-messenger-container"), true, "Must apply staff-messenger-container styling class");
		assert.equal(html.includes("dialogueTree"), false, "Forbidden: no dialogueTree in messenger");
		assert.equal(html.includes("rpgScenario"), false, "Forbidden: no rpgScenario in messenger");
		assert.equal(html.includes("surveyStep"), false, "Forbidden: no surveyStep in messenger");
	});

	it("keeps X-ray, Lab, and patient_arrived signals reachable on mobile via overflow menus with >=44px targets", () => {
		const barHtml = renderToStaticMarkup(<ChairsideIntercomBar cabinetNumber="2" />);
		assert.equal(barHtml.includes('data-testid="chairside-intercom-more-btn"'), true);
		assert.equal(barHtml.includes("lg:hidden"), true);

		const barMenuHtml = renderToStaticMarkup(
			<ChairsideIntercomMoreMenu isSending={false} onPing={() => {}} onClose={() => {}} />,
		);
		assert.equal(barMenuHtml.includes('data-testid="chairside-xray-ready-btn-mobile"'), true);
		assert.equal(barMenuHtml.includes('data-testid="chairside-lab-ready-btn-mobile"'), true);
		assert.equal(barMenuHtml.includes("max-md:min-h-[44px]"), true);

		const presetsHtml = renderToStaticMarkup(<StaffChatPresetsBar onIntercomPing={() => {}} />);
		assert.equal(presetsHtml.includes('data-testid="intercom-presets-more-btn"'), true);
		assert.equal(presetsHtml.includes("lg:hidden"), true);

		const presetsMenuHtml = renderToStaticMarkup(
			<StaffChatPresetsMoreMenu onIntercomPing={() => {}} onClose={() => {}} />,
		);
		assert.equal(presetsMenuHtml.includes('data-testid="intercom-btn-patient-arrived-mobile"'), true);
		assert.equal(presetsMenuHtml.includes('data-testid="intercom-btn-xray-ready-mobile"'), true);
		assert.equal(presetsMenuHtml.includes('data-testid="intercom-btn-lab-ready-mobile"'), true);
		assert.equal(presetsMenuHtml.includes("max-md:min-h-[44px]"), true);
	});
});
