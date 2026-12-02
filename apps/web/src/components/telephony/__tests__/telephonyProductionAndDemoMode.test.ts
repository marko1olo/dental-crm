import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
const vi = {
	restoreAllMocks: () => {},
	fn: <TArgs extends unknown[], TReturn>(impl?: (...args: TArgs) => TReturn) => {
		const calls: TArgs[] = [];
		const fn = (...args: TArgs): TReturn | undefined => {
			calls.push(args);
			return impl ? impl(...args) : undefined;
		};
		fn.mock = { calls };
		return fn;
	},
	stubGlobal: (key: string, val: unknown) => {
		Object.defineProperty(globalThis, key, { value: val, configurable: true, writable: true });
	},
};
import { disableDemoShowcaseMode, enableDemoShowcaseMode, isDemoShowcaseMode } from "../../../lib/demoMode";
import { useAppStore } from "../../../store/appStore";
import { assertNoSyntheticCallsInProduction, useTelephonyStore } from "../../../store/telephonyStore";
import { TelephonyHeaderCapsule } from "../headerCapsule/TelephonyHeaderCapsule";

describe("Telephony Production Purity & Demo Showcase Invariants", () => {
	const initialAppState = useAppStore.getState();

	beforeEach(() => {
		useTelephonyStore.getState().clearHistory();
		useTelephonyStore.setState({ activeCall: null, isCallDrawerOpen: false });
		useAppStore.setState({
			selectedWorkspaceRole: initialAppState.selectedWorkspaceRole,
			currentView: initialAppState.currentView,
		});
		disableDemoShowcaseMode();
	});

	afterEach(() => {
		useAppStore.setState({
			selectedWorkspaceRole: initialAppState.selectedWorkspaceRole,
			currentView: initialAppState.currentView,
		});
		disableDemoShowcaseMode();
		vi.restoreAllMocks();
	});

	test("1.1. assertNoSyntheticCallsInProduction returns true in production mode", () => {
		disableDemoShowcaseMode();
		assert.strictEqual(isDemoShowcaseMode(), false);
		assert.strictEqual(assertNoSyntheticCallsInProduction(), true);
	});

	test("1.2. Production blocks triggerIncomingCall with empty or stub phone numbers", () => {
		disableDemoShowcaseMode();
		const store = useTelephonyStore.getState();
		store.triggerIncomingCall({ phone: "", patientId: null, patientName: "", provider: "mango", status: "ringing" });
		assert.strictEqual(useTelephonyStore.getState().activeCall, null);
		assert.strictEqual(useTelephonyStore.getState().callHistory.length, 0);

		store.triggerIncomingCall({ phone: "   ", patientId: null, patientName: "", provider: "mango", status: "ringing" });
		assert.strictEqual(useTelephonyStore.getState().activeCall, null);
	});

	test("1.3. Production does not invent fake patient names for unknown caller", () => {
		disableDemoShowcaseMode();
		const store = useTelephonyStore.getState();
		store.triggerIncomingCall({ phone: "+7 999 111-22-33", patientId: null, patientName: "", provider: "mango", status: "ringing" });
		const active = useTelephonyStore.getState().activeCall;
		assert.ok(active);
		assert.strictEqual(active.phone, "+79991112233");
		assert.ok(!active.patientName || active.patientName === "Неизвестный номер");
	});

	test("2.1. In demo mode, anonymous incoming call preserves unknown caller without synthetic Smirnova (DEF-TEL-01)", () => {
		enableDemoShowcaseMode();
		assert.strictEqual(isDemoShowcaseMode(), true);
		const store = useTelephonyStore.getState();
		store.triggerIncomingCall({ phone: "", patientId: null, patientName: "", provider: "mango", status: "ringing" });
		const active = useTelephonyStore.getState().activeCall;
		assert.ok(active);
		assert.notStrictEqual(active.patientName, "Смирнова Анна Сергеевна");
		assert.strictEqual(active.patientId, null);
		assert.strictEqual(active.phone, "+79162345678");
	});

	test("2.2. In demo mode, explicit phone call preserves actual phone and does not mutate caller to Smirnova (DEF-TEL-04)", () => {
		enableDemoShowcaseMode();
		const store = useTelephonyStore.getState();
		store.triggerIncomingCall({ phone: "+7 900 123-45-67", patientId: null, patientName: "Неизвестный номер", provider: "uis", status: "ringing" });
		const active = useTelephonyStore.getState().activeCall;
		assert.ok(active);
		assert.strictEqual(active.phone, "+79001234567");
		assert.strictEqual(active.patientName, "Неизвестный номер");
		assert.strictEqual(active.patientId, null);
	});

	test("3.1. Doctor immunity hides header capsule for doctor role and sterile clinical views", () => {
		const prevHash = typeof window !== "undefined" ? window.location.hash : "";
		if (typeof window !== "undefined") {
			window.location.hash = "";
		}
		try {
			useAppStore.setState({ selectedWorkspaceRole: "doctor", currentView: "schedule" });
			assert.strictEqual(renderToString(React.createElement(TelephonyHeaderCapsule)), "");

			useAppStore.setState({ selectedWorkspaceRole: "doctor", currentView: "patients" });
			assert.strictEqual(renderToString(React.createElement(TelephonyHeaderCapsule)), "");

			useAppStore.setState({ selectedWorkspaceRole: "administrator", currentView: "visit" });
			assert.strictEqual(renderToString(React.createElement(TelephonyHeaderCapsule)), "");

			useAppStore.setState({ selectedWorkspaceRole: "administrator", currentView: "odontogram" });
			assert.strictEqual(renderToString(React.createElement(TelephonyHeaderCapsule)), "");

			useAppStore.setState({ selectedWorkspaceRole: "administrator", currentView: "periodontics" });
			assert.strictEqual(renderToString(React.createElement(TelephonyHeaderCapsule)), "");

			useAppStore.setState({ selectedWorkspaceRole: "administrator", currentView: "schedule" });
			const adminHtml = renderToString(React.createElement(TelephonyHeaderCapsule));
			assert.ok(adminHtml.includes("topbar-chairside-telephony-btn"), "Administrator on schedule must see telephony capsule");

			useAppStore.setState({ selectedWorkspaceRole: "registrar", currentView: "finances" });
			const regHtml = renderToString(React.createElement(TelephonyHeaderCapsule));
			assert.ok(regHtml.includes("topbar-chairside-telephony-btn"), "Registrar on finances must see telephony capsule");
		} finally {
			if (typeof window !== "undefined") {
				window.location.hash = prevHash;
			}
		}
	});
});
