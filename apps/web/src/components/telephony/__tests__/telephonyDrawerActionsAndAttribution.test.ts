import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { useTelephonyStore } from "../../../store/telephonyStore";
import {
	CHANNEL_BADGE_COLORS,
	CHANNEL_DISPLAY_NAMES,
	resolveCallAdvertisingAttribution,
} from "../telephonyAttribution";

describe("Telephony Drawer Actions & Attribution Purity", () => {
	beforeEach(() => {
		useTelephonyStore.setState({
			activeCall: null,
			callHistory: [],
			activeLineId: 1,
			isHeld: false,
			isCallDrawerOpen: false,
		});
	});

	it("3.1. Opens and closes call drawer via facade actions", () => {
		const store = useTelephonyStore.getState();
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);

		store.openCallDrawer();
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, true);

		store.toggleCallDrawer();
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);

		store.setIsCallDrawerOpen(true);
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, true);

		store.closeCallDrawer();
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);
	});

	it("3.2. Record call outcome updates history and closes active call", () => {
		useTelephonyStore.getState().triggerIncomingCall({
			callId: "call-outcome-test",
			phone: "+79165554433",
			patientId: null,
			patientName: "Лид на консультацию",
			status: "answered",
		});

		assert.notStrictEqual(useTelephonyStore.getState().activeCall, null);
		useTelephonyStore.getState().recordCallOutcome("consultation_booked", "Записан на субботу 14:00");

		assert.strictEqual(useTelephonyStore.getState().activeCall, null);
		const latest = useTelephonyStore.getState().callHistory[0];
		assert.strictEqual(latest?.outcome, "consultation_booked");
		assert.strictEqual(latest?.outcomeNote, "Записан на субботу 14:00");
	});

	it("4.1. Resolves channel attribution without color confetti or undefined", () => {
		const call = {
			phone: "+79990001122",
			patientId: null,
			patientName: "Неизвестный",
			utmSource: "yandex_direct",
			utmCampaign: "implants_2026",
			virtualNumber: "+74959998877",
		};

		const attr = resolveCallAdvertisingAttribution(call);
		assert.strictEqual(attr.channelKey, "yandex_direct");
		assert.strictEqual(attr.channelLabel, CHANNEL_DISPLAY_NAMES.yandex_direct);
		assert.notStrictEqual(CHANNEL_BADGE_COLORS[attr.channelKey], undefined);
		assert.ok(attr.notesPayload.includes("implants_2026"));
	});
});
