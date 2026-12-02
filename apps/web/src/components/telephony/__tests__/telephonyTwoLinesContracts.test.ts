import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	formatPhoneDisplay,
	fuzzyMatchPhone,
	normalizePhoneDigits,
	useTelephonyStore,
} from "../../../store/telephonyStore";
import { IncomingCallPatientContextCard } from "../incomingCallPopupModules/IncomingCallPatientContextCard";
import type { IncomingCallPopupController } from "../incomingCallPopupModules/types";

describe("Telephony Two-Line Contracts & Solo Doctor Sovereignty", () => {
	it("3. Rapid duplicate ringing event suppression within 2 seconds", () => {
		useTelephonyStore.setState({
			callHistory: [],
			line1: { lineId: 1, call: null, state: "idle", durationSeconds: 0, isMuted: false },
			line2: { lineId: 2, call: null, state: "idle", durationSeconds: 0, isMuted: false },
		});

		const callData = {
			callId: "dup-call-100",
			phone: "+79998887766",
			patientId: null,
			patientName: "Повторный вызов",
		};

		useTelephonyStore.getState().triggerIncomingCall(callData);
		assert.equal(useTelephonyStore.getState().callHistory.length, 1);

		useTelephonyStore.getState().triggerIncomingCall(callData);
		assert.equal(useTelephonyStore.getState().callHistory.length, 1);
	});

	it("4. Phone formatting and fuzzy matching invariants", () => {
		assert.equal(normalizePhoneDigits("+7 (916) 123-45-67"), "79161234567");
		assert.equal(fuzzyMatchPhone("+7 (916) 123-45-67", "89161234567"), true);
		assert.equal(fuzzyMatchPhone("9161234567", "79161234567"), true);
		assert.equal(fuzzyMatchPhone("+7 (999) 000-00-00", "+7 (999) 111-11-11"), false);

		assert.equal(formatPhoneDisplay("79161234567"), "+7 (916) 123-45-67");
		assert.equal(formatPhoneDisplay("89161234567"), "+7 (916) 123-45-67");
	});

	it("5. Anti-Matryoshka two-line UI contracts render cleanly in IncomingCallPatientContextCard", () => {
		const mockCtrl: Partial<IncomingCallPopupController> = {
			currentCall: {
				callId: "line1-call",
				phone: "+79991112233",
				patientId: null,
				patientName: "Пациент Линия 1",
				direction: "inbound",
				status: "answered",
				startedAt: new Date().toISOString(),
			},
			activeLineId: 1,
			secondaryLine: {
				lineId: 2,
				state: "ringing",
				durationSeconds: 0,
				isMuted: false,
				call: {
					callId: "line2-call",
					phone: "+79994445566",
					patientId: null,
					patientName: "Вторая Линия",
					direction: "inbound",
					status: "ringing",
					startedAt: new Date().toISOString(),
				},
			},
			callerName: "Пациент Линия 1",
			formattedPhone: "+7 (999) 111-22-33",
			initials: "ПЛ",
			avatarColors: { bg: "#0d9488", text: "#ffffff" },
			isKnownPatient: false,
			patientCategory: "Первичный",
			financialSummary: { hasDebt: false, balanceRub: 0, debtRub: 0, hasInsurance: false, insuranceCompany: null },
			somaticAlerts: [],
			upcomingAppointment: null,
			lastVisitSummary: null,
			activeTreatmentPlan: null,
			callAttribution: null,
			handleSwitchAndAnswerSecondaryLine: () => {},
			handleResumeSecondaryLine: () => {},
		};
		const html = renderToStaticMarkup(
			React.createElement(IncomingCallPatientContextCard, {
				ctrl: mockCtrl as IncomingCallPopupController,
			}),
		);
		assert.ok(html.includes('data-testid="incoming-secondary-line-banner"'));
		assert.ok(html.includes('data-testid="answer-secondary-line-btn"'));
		assert.ok(html.includes("Вторая Линия"));
	});

	it("6. Solo-doctor sovereignty: 1-click callback 15m scheduling calculation", () => {
		useTelephonyStore.setState({
			callHistory: [],
			activeCall: null,
		});

		useTelephonyStore.getState().triggerIncomingCall({
			callId: "call-busy-chair",
			phone: "+79991234567",
			patientId: null,
			patientName: "Срочный Пациент",
			status: "ringing",
		});

		const before = Date.now();
		useTelephonyStore.getState().recordCallOutcome("callback_15m");
		const history = useTelephonyStore.getState().callHistory;

		assert.equal(history.length, 1);
		assert.equal(history[0]?.outcome, "callback_15m");
		assert.ok(history[0]?.callbackDueAt);

		const dueTime = new Date(history[0]!.callbackDueAt!).getTime();
		const expectedMinTime = before + 15 * 60 * 1000 - 1000;
		const expectedMaxTime = Date.now() + 15 * 60 * 1000 + 1000;
		assert.ok(dueTime >= expectedMinTime && dueTime <= expectedMaxTime);
	});
});
