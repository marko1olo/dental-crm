import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
	type CallHistoryItem,
	computeMissedCallsSlaSummary,
	isUnhandledMissedCall,
	useTelephonyStore,
} from "../../../store/telephonyStore";
import { resolveCallbackSlaStatus, resolveCallKind } from "../drawerModules/telephonyDrawerTypes";

describe("Telephony Missed Calls & 15m SLA Calculations", () => {
	beforeEach(() => {
		useTelephonyStore.setState({
			activeCall: null,
			callHistory: [],
			activeLineId: 1,
			isHeld: false,
			isCallDrawerOpen: false,
		});
	});

	it("1.1. Detects unhandled missed and rejected calls correctly", () => {
		const missed: CallHistoryItem = { id: "c1", phone: "+79161112233", patientId: null, patientName: "Новый", status: "missed" };
		assert.strictEqual(isUnhandledMissedCall(missed), true);

		const cbCall: CallHistoryItem = { id: "c2", phone: "+79162223344", patientId: null, patientName: "Перезвон", status: "answered", outcome: "callback_15m" };
		assert.strictEqual(isUnhandledMissedCall(cbCall), true);

		const answered: CallHistoryItem = { id: "c3", phone: "+79163334455", patientId: "p1", patientName: "Иванов", status: "answered", actionTaken: "accepted" };
		assert.strictEqual(isUnhandledMissedCall(answered), false);
	});

	it("1.2. Computes SLA summary with within-SLA countdown and overdue detection", () => {
		const now = 1700000000000;
		const history: CallHistoryItem[] = [
			{ id: "fresh", phone: "+79161110001", patientId: null, patientName: "Свежий", status: "missed", callStartedAt: now - 5 * 60 * 1000 },
			{ id: "overdue", phone: "+79161110002", patientId: null, patientName: "Просроченный", status: "missed", callStartedAt: now - 20 * 60 * 1000 },
			{ id: "handled", phone: "+79161110003", patientId: "p3", patientName: "Обработанный", status: "missed", actionTaken: "accepted", callStartedAt: now - 30 * 60 * 1000 },
		];

		const summary = computeMissedCallsSlaSummary(history, now);
		assert.strictEqual(summary.totalUnhandledCount, 2);
		assert.strictEqual(summary.overdueCount, 1);
		assert.strictEqual(summary.withinSlaCount, 1);
		assert.strictEqual(summary.nearestRemainingSeconds, 10 * 60);

		const item0 = history[0];
		assert.ok(item0, "history[0] must exist");
		const freshStatus = resolveCallbackSlaStatus(item0, now);
		assert.strictEqual(freshStatus.status, "pending_within_sla");
		assert.strictEqual(freshStatus.formattedCountdown, "10:00");

		const item1 = history[1];
		assert.ok(item1, "history[1] must exist");
		const overdueStatus = resolveCallbackSlaStatus(item1, now);
		assert.strictEqual(overdueStatus.status, "overdue_sla");
		assert.ok(overdueStatus.formattedCountdown.includes("Просрочен"));
	});

	it("2.1. Resolves missed, outgoing, and incoming calls cleanly", () => {
		assert.strictEqual(resolveCallKind({ id: "1", phone: "+79991112233", patientId: null, patientName: "", status: "missed" }), "missed");
		assert.strictEqual(resolveCallKind({ id: "2", phone: "+79991112233", patientId: null, patientName: "", status: "answered", direction: "outbound" }), "outgoing");
		assert.strictEqual(resolveCallKind({ id: "3", phone: "+79991112233", patientId: null, patientName: "", status: "answered", direction: "inbound" }), "incoming");
	});
});
