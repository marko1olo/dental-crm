/**
 * batch569TopbarAtsIndicator6G.test.tsx
 *
 * Red Team 6G verification for Batch569:
 * Honest ATS/PBX status indicators across Topbar, Softphone Popover,
 * Incoming Call Capsule Bar, Incoming Call Header Bar, and Clinic Control Center.
 *
 * Core invariant:
 * - Bare Fastify realtime WebSocket (isWsConnected=true) without PBX/cloud webhook
 *   must NOT light up any green/emerald/ok-fg indicator or pulse red/amber alarms.
 * - localPbxOnline=true OR cloudWebhookActive=true lights up calm semantic --ok-fg.
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TelephonyHeaderCapsule } from "../components/telephony/headerCapsule/TelephonyHeaderCapsule";
import { TelephonySoftphonePopover } from "../components/telephony/headerCapsule/TelephonySoftphonePopover";
import { IncomingCallCapsuleBar } from "../components/telephony/incomingCallPopupModules/IncomingCallCapsuleBar";
import { IncomingCallHeaderBar } from "../components/telephony/incomingCallPopupModules/IncomingCallHeaderBar";
import { createMockIncomingCallController } from "../components/telephony/__tests__/telephonyTestFixtures";
import { resolveAgentTelephonyState } from "../components/headerModules/headerStatus/useClinicSystemStatus";
import { hydrateTelephonySipStatus } from "../hooks/useTelephonyRealtime";
import { HttpResponseError } from "../lib/apiResponseHandler";
import { useAppStore } from "../store/appStore";
import {
	isTelephonyAtsConnected,
	useTelephonyStore,
	type TelephonyAtsConnectionSnapshot,
} from "../store/telephonyStore";

const NOOP = () => {};

const RINGING_CALL = {
	id: "call-b569",
	callId: "call-b569",
	direction: "inbound" as const,
	phone: "+7 (900) 569-00-01",
	patientName: "Тестов Пациент",
	status: "ringing" as const,
	callStartedAt: Date.now(),
};

const ATS_OFF: TelephonyAtsConnectionSnapshot = {
	localPbxOnline: false,
	cloudWebhookActive: false,
};

const ATS_LOCAL_ON: TelephonyAtsConnectionSnapshot = {
	localPbxOnline: true,
	cloudWebhookActive: false,
};

const ATS_CLOUD_ON: TelephonyAtsConnectionSnapshot = {
	localPbxOnline: false,
	cloudWebhookActive: true,
};

function assertCalmDisconnected(label: string, html: string): void {
	assert.equal(html.includes("bg-emerald-"), false, `${label}: must not emit raw bg-emerald-*`);
	assert.equal(html.includes("bg-green-"), false, `${label}: must not emit raw bg-green-*`);
	assert.equal(html.includes("bg-[var(--ok-fg)]"), false, `${label}: must not emit --ok-fg when ATS is off`);
	assert.equal(html.includes("animate-ping"), false, `${label}: must not ping when ATS is off`);
	assert.equal(html.includes("animate-pulse"), false, `${label}: must not pulse alarm when ATS is off`);
	assert.equal(html.includes("bg-amber-400"), false, `${label}: must not show amber alarm dot when ATS is off`);
	assert.equal(html.includes("bg-rose-"), false, `${label}: must not show red alarm dot when ATS is off`);
	assert.ok(html.includes("bg-[var(--muted)]"), `${label}: must show calm neutral muted dot when ATS is off`);
}

function assertConnectedGreen(label: string, html: string): void {
	assert.equal(html.includes("bg-emerald-"), false, `${label}: must use semantic token instead of raw bg-emerald-*`);
	assert.equal(html.includes("animate-ping"), false, `${label}: must stay calm without ping animation`);
	assert.ok(html.includes("bg-[var(--ok-fg)]"), `${label}: must render semantic --ok-fg green dot when ATS is online`);
}

describe("Batch569 — Honest Topbar & Capsule ATS Indicators (6G)", () => {
	it("1. isTelephonyAtsConnected requires localPbxOnline===true or cloudWebhookActive===true", () => {
		assert.equal(isTelephonyAtsConnected(null), false);
		assert.equal(isTelephonyAtsConnected(undefined), false);
		assert.equal(isTelephonyAtsConnected(ATS_OFF), false);
		assert.equal(isTelephonyAtsConnected(ATS_LOCAL_ON), true);
		assert.equal(isTelephonyAtsConnected(ATS_CLOUD_ON), true);
		assert.equal(isTelephonyAtsConnected({ localPbxOnline: true, cloudWebhookActive: true }), true);
		assert.equal(resolveAgentTelephonyState("online", isTelephonyAtsConnected(ATS_OFF)), "offline");
		assert.equal(resolveAgentTelephonyState("online", isTelephonyAtsConnected(ATS_LOCAL_ON)), "online");
		assert.equal(resolveAgentTelephonyState("online", isTelephonyAtsConnected(ATS_CLOUD_ON)), "online");
	});

	it("2. TelephonySoftphonePopover: WS=true + ATS=off is neutral; local/cloud ATS=true is green", () => {
		const prev = useTelephonyStore.getState();
		try {
			useTelephonyStore.setState({
				activeCall: null,
				agentState: "online",
				activeLineId: 1,
				callHistory: [],
				isWsConnected: true,
				sipStatus: ATS_OFF,
			});
			const offHtml = renderToStaticMarkup(React.createElement(TelephonySoftphonePopover, { onClose: NOOP }));
			assertCalmDisconnected("TelephonySoftphonePopover(off)", offHtml);
			assert.ok(offHtml.includes("АТС не подключена"));
			assert.equal(offHtml.includes("bg-[var(--ok-bg)]"), false);

			useTelephonyStore.setState({ sipStatus: ATS_LOCAL_ON });
			const localHtml = renderToStaticMarkup(React.createElement(TelephonySoftphonePopover, { onClose: NOOP }));
			assertConnectedGreen("TelephonySoftphonePopover(local)", localHtml);
			assert.ok(localHtml.includes("АТС · Л1"));

			useTelephonyStore.setState({ sipStatus: ATS_CLOUD_ON });
			const cloudHtml = renderToStaticMarkup(React.createElement(TelephonySoftphonePopover, { onClose: NOOP }));
			assertConnectedGreen("TelephonySoftphonePopover(cloud)", cloudHtml);
			assert.ok(cloudHtml.includes("АТС · Л1"));
		} finally {
			useTelephonyStore.setState({
				activeCall: prev.activeCall,
				agentState: prev.agentState,
				activeLineId: prev.activeLineId,
				callHistory: prev.callHistory,
				isWsConnected: prev.isWsConnected,
				sipStatus: prev.sipStatus,
			});
		}
	});

	it("3. TelephonyHeaderCapsule: WS=true + ATS=off is neutral (idle & ringing); local/cloud ATS=true is green", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		const prevView = useAppStore.getState().currentView;
		const prevTel = useTelephonyStore.getState();
		try {
			useAppStore.setState({ selectedWorkspaceRole: "administrator", currentView: "schedule" });
			useTelephonyStore.setState({
				activeCall: null,
				agentState: "online",
				activeLineId: 1,
				isWsConnected: true,
				sipStatus: null,
			});
			const offIdle = renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule));
			assertCalmDisconnected("TelephonyHeaderCapsule(idle,off)", offIdle);
			assert.ok(offIdle.includes('data-ats-connected="false"'));

			const offRinging = renderToStaticMarkup(
				React.createElement(TelephonyHeaderCapsule, { activeCall: RINGING_CALL }),
			);
			assertCalmDisconnected("TelephonyHeaderCapsule(ringing,off)", offRinging);
			assert.equal(offRinging.includes("bg-[var(--ok-bg)]"), false);

			useTelephonyStore.setState({ sipStatus: ATS_LOCAL_ON });
			const localIdle = renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule));
			assertConnectedGreen("TelephonyHeaderCapsule(idle,local)", localIdle);
			assert.ok(localIdle.includes('data-ats-connected="true"'));

			useTelephonyStore.setState({ sipStatus: ATS_CLOUD_ON });
			const cloudIdle = renderToStaticMarkup(React.createElement(TelephonyHeaderCapsule));
			assertConnectedGreen("TelephonyHeaderCapsule(idle,cloud)", cloudIdle);
			assert.ok(cloudIdle.includes('data-ats-connected="true"'));
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole, currentView: prevView });
			useTelephonyStore.setState({
				activeCall: prevTel.activeCall,
				agentState: prevTel.agentState,
				activeLineId: prevTel.activeLineId,
				isWsConnected: prevTel.isWsConnected,
				sipStatus: prevTel.sipStatus,
			});
		}
	});

	it("4. IncomingCallCapsuleBar & IncomingCallHeaderBar: WS=true + ATS=off is neutral; ATS=true is green", () => {
		const offCtrl = createMockIncomingCallController({
			activeCall: RINGING_CALL,
			currentCall: RINGING_CALL,
			isConnected: true,
			isRealtimeWsConnected: true,
			isAtsConnected: false,
			isCallAnswered: false,
			isCallEnded: false,
			callerName: "Тестов Пациент",
			formattedPhone: RINGING_CALL.phone,
		});
		const capsuleOff = renderToStaticMarkup(React.createElement(IncomingCallCapsuleBar, { ctrl: offCtrl }));
		assertCalmDisconnected("IncomingCallCapsuleBar(off)", capsuleOff);
		assert.ok(capsuleOff.includes('data-ats-connected="false"'));

		const headerOff = renderToStaticMarkup(React.createElement(IncomingCallHeaderBar, { ctrl: offCtrl }));
		assertCalmDisconnected("IncomingCallHeaderBar(off)", headerOff);
		assert.ok(headerOff.includes('data-ats-connected="false"'));
		assert.ok(headerOff.includes("АТС не подключена"));

		const onCtrl = createMockIncomingCallController({
			activeCall: RINGING_CALL,
			currentCall: RINGING_CALL,
			isConnected: true,
			isRealtimeWsConnected: true,
			isAtsConnected: true,
			isCallAnswered: false,
			isCallEnded: false,
			callerName: "Тестов Пациент",
			formattedPhone: RINGING_CALL.phone,
		});
		const capsuleOn = renderToStaticMarkup(React.createElement(IncomingCallCapsuleBar, { ctrl: onCtrl }));
		assertConnectedGreen("IncomingCallCapsuleBar(on)", capsuleOn);
		assert.ok(capsuleOn.includes('data-ats-connected="true"'));

		const headerOn = renderToStaticMarkup(React.createElement(IncomingCallHeaderBar, { ctrl: onCtrl }));
		assertConnectedGreen("IncomingCallHeaderBar(on)", headerOn);
		assert.ok(headerOn.includes('data-ats-connected="true"'));
		assert.ok(headerOn.includes("Канал уведомлений о звонках активен"));

		const onNoWsCtrl = createMockIncomingCallController({
			activeCall: RINGING_CALL,
			currentCall: RINGING_CALL,
			isConnected: false,
			isRealtimeWsConnected: false,
			isAtsConnected: true,
			isCallAnswered: false,
			isCallEnded: false,
			callerName: "Тестов Пациент",
			formattedPhone: RINGING_CALL.phone,
		});
		const headerOnNoWs = renderToStaticMarkup(React.createElement(IncomingCallHeaderBar, { ctrl: onNoWsCtrl }));
		assertConnectedGreen("IncomingCallHeaderBar(on,no-ws)", headerOnNoWs);
		assert.ok(headerOnNoWs.includes('title="АТС подключена"'));
	});

	it("5. hydrateTelephonySipStatus respects doctor/demo/auth gates, propagates local/cloud status, and clears on errors", async () => {
		let captured: TelephonyAtsConnectionSnapshot | null = ATS_LOCAL_ON;
		let fetchCount = 0;

		const baseFetch = async () => {
			fetchCount += 1;
			return ATS_CLOUD_ON;
		};

		await hydrateTelephonySipStatus({
			isDoctorMode: true,
			isDemoMode: false,
			hasAuthHeader: true,
			fetchStatus: baseFetch,
			setSipStatus: (s) => { captured = s; },
		});
		assert.equal(fetchCount, 0);
		assert.equal(captured, null);

		await hydrateTelephonySipStatus({
			isDoctorMode: false,
			isDemoMode: true,
			hasAuthHeader: true,
			fetchStatus: baseFetch,
			setSipStatus: (s) => { captured = s; },
		});
		assert.equal(fetchCount, 0);
		assert.equal(captured, null);

		await hydrateTelephonySipStatus({
			isDoctorMode: false,
			isDemoMode: false,
			hasAuthHeader: false,
			fetchStatus: baseFetch,
			setSipStatus: (s) => { captured = s; },
		});
		assert.equal(fetchCount, 0);
		assert.equal(captured, null);

		const res = await hydrateTelephonySipStatus({
			isDoctorMode: false,
			isDemoMode: false,
			hasAuthHeader: true,
			fetchStatus: baseFetch,
			setSipStatus: (s) => { captured = s; },
		});
		assert.equal(fetchCount, 1);
		assert.deepEqual(res, ATS_CLOUD_ON);
		assert.deepEqual(captured, ATS_CLOUD_ON);

		let warnCalls = 0;
		let debugCalls = 0;
		captured = ATS_LOCAL_ON;
		await hydrateTelephonySipStatus({
			isDoctorMode: false,
			isDemoMode: false,
			hasAuthHeader: true,
			fetchStatus: async () => { throw new HttpResponseError("Forbidden", 403); },
			setSipStatus: (s) => { captured = s; },
			onDebug: () => { debugCalls += 1; },
			onWarn: () => { warnCalls += 1; },
		});
		assert.equal(captured, null);
		assert.equal(debugCalls, 1);
		assert.equal(warnCalls, 0);

		captured = ATS_LOCAL_ON;
		await hydrateTelephonySipStatus({
			isDoctorMode: false,
			isDemoMode: false,
			hasAuthHeader: true,
			fetchStatus: async () => { throw new Error("network down"); },
			setSipStatus: (s) => { captured = s; },
			onDebug: () => { debugCalls += 1; },
			onWarn: () => { warnCalls += 1; },
		});
		assert.equal(captured, null);
		assert.equal(warnCalls, 1);
	});
});
