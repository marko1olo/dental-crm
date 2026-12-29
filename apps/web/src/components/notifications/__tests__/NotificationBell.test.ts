import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppLogicProvider } from "../../../contexts/AppLogicContext";
import { useTelephonyStore } from "../../../store/telephonyStore";
import {
	createTestAppContext,
	createTestAppointment,
	createTestDashboard,
	createTestPatient,
} from "../../schedule/__tests__/scheduleTestFixtures";
import { NotificationBell } from "../NotificationBell";

test("NotificationBell - renders empty state without badge when there are zero unread events", () => {
	const prevCalls = useTelephonyStore.getState().callHistory;
	try {
		useTelephonyStore.setState({ callHistory: [] });
		const ctx = createTestAppContext({
			dashboard: createTestDashboard({
				appointments: [createTestAppointment({ id: "a-ok", status: "confirmed" })],
				patients: [createTestPatient({ id: "p-ok", balanceRub: 1500 })],
			}),
		});
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: ctx },
				React.createElement(NotificationBell),
			),
		);
		assert.ok(html.includes('data-testid="notification-bell-btn"'));
		assert.ok(html.includes('aria-expanded="false"'));
		assert.strictEqual(html.includes('data-testid="notification-bell-badge"'), false);
	} finally {
		useTelephonyStore.setState({ callHistory: prevCalls });
	}
});

test("NotificationBell - renders real unread badge count from cancelled appointments and debtor patients", () => {
	// Note: Zustand v5 useSyncExternalStore reads getInitialState() during SSR renderToStaticMarkup,
	// so live client callHistory mutations are verified separately; SSR covers AppLogicProvider unread sources.
	const ctx = createTestAppContext({
		dashboard: createTestDashboard({
			appointments: [
				createTestAppointment({ id: "a1", status: "confirmed" }),
				createTestAppointment({ id: "a2", status: "cancelled" }),
			],
			patients: [
				createTestPatient({ id: "p1", balanceRub: 1500 }),
				createTestPatient({ id: "p2", balanceRub: -2500 }),
			],
		}),
	});
	const html = renderToStaticMarkup(
		React.createElement(
			AppLogicProvider,
			{ value: ctx },
			React.createElement(NotificationBell),
		),
	);
	assert.match(html, /data-testid="notification-bell-badge">2</);
	assert.ok(html.includes('aria-label="Уведомления (2 непрочитанных)"'));
});

test("NotificationBell - caps rendered unread badge at 99+ when count exceeds 99", () => {
	const prevCalls = useTelephonyStore.getState().callHistory;
	try {
		useTelephonyStore.setState({ callHistory: [] });
		const manyCancelled = Array.from({ length: 105 }, (_, i) =>
			createTestAppointment({ id: `cancel-${i}`, status: "cancelled" }),
		);
		const ctx = createTestAppContext({
			dashboard: createTestDashboard({
				appointments: manyCancelled,
				patients: [],
			}),
		});
		const html = renderToStaticMarkup(
			React.createElement(
				AppLogicProvider,
				{ value: ctx },
				React.createElement(NotificationBell),
			),
		);
		assert.match(html, /data-testid="notification-bell-badge">99\+</);
	} finally {
		useTelephonyStore.setState({ callHistory: prevCalls });
	}
});
