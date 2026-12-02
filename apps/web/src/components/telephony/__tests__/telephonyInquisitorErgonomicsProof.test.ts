import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TelephonyDrawer } from "../TelephonyDrawer";
import { IncomingCallPopup } from "../IncomingCallPopup";
import { WorkspaceTopBarActions } from "../../../workspaceShellModules/topBarModules/WorkspaceTopBarActions";
import { useAppStore } from "../../../store/appStore";

describe("Telephony & Softphone Red Team Inquisitor Suite (Mandates 8e, 8n, Apple HIG, Anti-Floating Trap)", () => {
	it("1. Sterile doctor mode: IncomingCallPopup & TelephonyDrawer suppress overlays during doctor chairside workflow", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		useAppStore.setState({ selectedWorkspaceRole: "doctor" });
		try {
			assert.equal(renderToStaticMarkup(React.createElement(IncomingCallPopup)), "");
			assert.equal(renderToStaticMarkup(React.createElement(TelephonyDrawer, { isOpen: true })), "");
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
		}
	});

	it("2. Mobile Ergonomics (Apple HIG): TelephonyDrawer renders accessible >=44px close touch target in admin mode", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		useAppStore.setState({ selectedWorkspaceRole: "admin" });
		try {
			const html = renderToStaticMarkup(
				React.createElement(TelephonyDrawer, {
					isOpen: true,
					onClose: () => {},
				}),
			);
			assert.ok(html.includes('data-testid="telephony-patient-side-drawer"'));
			assert.ok(html.includes("min-h-[44px]"), "TelephonyDrawer must enforce min-h-[44px] touch target");
			assert.ok(html.includes("Закрыть шторку"));
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
		}
	});

	it("3. Chairside Discreet 32px Badge in Workspace TopBar (Mandates 8e, 8n)", () => {
		const html = renderToStaticMarkup(
			React.createElement(WorkspaceTopBarActions, {
				effectiveView: "schedule",
				onGoToSchedule: () => {},
				onGoToDictation: () => {},
				showDoctorVisitShortcut: true,
				selectedWorkspaceRole: "doctor",
				showAdministrationTopActions: false,
				onOpenLanQr: () => {},
				onLockSession: () => {},
			} as unknown as Parameters<typeof WorkspaceTopBarActions>[0]),
		);
		assert.ok(html.includes("topbar-chairside-telephony-btn"));
		assert.ok(html.includes("min-h-[32px]") && html.includes("h-8"));
	});

	it("4. TelephonyDrawer suppresses overlay when closed cleanly (boundary check)", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		useAppStore.setState({ selectedWorkspaceRole: "admin" });
		try {
			assert.equal(renderToStaticMarkup(React.createElement(TelephonyDrawer, { isOpen: false })), "");
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
		}
	});

	it("5. WorkspaceTopBarActions hides booking CTA when already on schedule view (negative check)", () => {
		const html = renderToStaticMarkup(
			React.createElement(WorkspaceTopBarActions, {
				effectiveView: "schedule",
				onGoToSchedule: () => {},
				onGoToDictation: () => {},
				showDoctorVisitShortcut: false,
				selectedWorkspaceRole: "admin",
				showAdministrationTopActions: true,
				onOpenLanQr: () => {},
				onLockSession: () => {},
			} as unknown as Parameters<typeof WorkspaceTopBarActions>[0]),
		);
		assert.ok(html.includes('data-hidden="true"'));
	});
});
