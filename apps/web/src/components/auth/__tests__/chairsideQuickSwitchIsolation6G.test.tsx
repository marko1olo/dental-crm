import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { getCachedAuthTokens, setCachedAuthTokens } from "../../../lib/apiAuthFetch.js";
import {
	buildChairsideDraftKey,
	canRoleAccessRoute,
	executeStaffLogoutBarrier,
	hasDirtyVisitDraft,
	loadParkedVisitDraftForStaff,
	parkDirtyVisitDraftForStaff,
	resetRoleScopedClientState,
	switchChairsideOperator,
} from "../../../lib/chairsideSessionBarrier.js";
import { onClinicEvent } from "../../../lib/clinicEventBus.js";
import { deleteOfflineDraft } from "../../../services/offline/storage/idbDraftOps.js";
import { useAppStore } from "../../../store/appStore.js";
import { useLeadsStore } from "../../../store/leadsStore.js";
import { usePatientStore } from "../../../store/patientStore.js";
import { useSettingsStore } from "../../../store/settings/index.js";
import { useVisitStore } from "../../../store/visit/visitStoreCore.js";
import { ChairsideQuickSwitchModal } from "../ChairsideQuickSwitchModal.js";

test("FE-01 ChairsideQuickSwitchModal renders accessible switch dialog markup", () => {
	const html = renderToStaticMarkup(
		React.createElement(ChairsideQuickSwitchModal, {
			isOpen: true,
			onClose: () => {},
		}),
	);
	assert.ok(html.includes("Смена врача у кресла"));
	assert.ok(html.includes("Переключить смену"));
	assert.ok(html.includes('role="dialog"'));
});

test("FE-01 canRoleAccessRoute enforces strict RBAC including #analytics and #settings/it-admin", () => {
	assert.equal(canRoleAccessRoute("owner", "#analytics"), true);
	assert.equal(canRoleAccessRoute("owner", "#settings/it-admin"), true);
	assert.equal(canRoleAccessRoute("owner", "#finance"), true);

	assert.equal(canRoleAccessRoute("assistant", "#analytics"), false);
	assert.equal(canRoleAccessRoute("assistant", "#finance"), false);
	assert.equal(canRoleAccessRoute("assistant", "#settings"), false);
	assert.equal(canRoleAccessRoute("assistant", "#settings/it-admin"), false);
	assert.equal(canRoleAccessRoute("assistant", "#schedule"), true);
	assert.equal(canRoleAccessRoute("assistant", "#patients"), true);

	assert.equal(canRoleAccessRoute("doctor", "#analytics", { clinicMode: "small_clinic" }), false);
	assert.equal(canRoleAccessRoute("doctor", "#settings/it-admin", { clinicMode: "solo_doctor" }), false);
	assert.equal(canRoleAccessRoute("dental_technician", "#analytics"), false);
	assert.equal(canRoleAccessRoute("dental_technician", "#lab"), true);
});

test("FE-01 switchChairsideOperator owner -> assistant flushes/parks dirty draft under prevStaffId, clears QueryClient & stores, and redirects #analytics -> #schedule", async () => {
	const orgId = "org-fe01-barrier-test";
	const ownerId = "staff-owner-001";
	const assistantId = "staff-assistant-002";
	const visitId = "visit-emk-777";
	const draftKey = buildChairsideDraftKey(orgId, ownerId, visitId);
	const queryClient = new QueryClient({
		defaultOptions: { queries: { gcTime: Infinity } },
	});

	let tokenDuringFlush: string | null = null;
	let navigatedToHash: string | null = null;
	let switchedEventUser: unknown = null;
	const unsubscribeSwitch = onClinicEvent("staff:switched", (payload) => {
		switchedEventUser = payload;
	});

	try {
		// Seed owner session & sensitive data
		setCachedAuthTokens({ staffToken: "owner-secret-jwt-token" });
		queryClient.setQueryData(["analytics", "pnl"], {
			netProfitKopecks: 12_500_000,
			doctorSalaries: [{ doctorId: ownerId, totalKopecks: 4_100_000 }],
		});
		queryClient.setQueryData(["payroll", "summary"], {
			monthTotalKopecks: 9_800_000,
		});

		useAppStore.getState().setCurrentView("analytics");
		useAppStore.getState().setSelectedWorkspaceRole("owner");
		usePatientStore.getState().setSelectedPatientId("patient-vip-99");
		usePatientStore.getState().setPatientCoreDirty(true);
		useVisitStore.getState().setVisitNoteForm({
			complaint: "Острая боль в области 36 зуба при накусывании",
			anamnesis: "Боль 2 дня",
			objectiveStatus: "Глубокая кариозная полость МОД",
			diagnosis: "K04.0 Пульпит",
			treatmentPlan: "Эндодонтическое лечение 36",
			treatment: "Эндодонтическое лечение 36",
			recommendations: "Контроль через 3 дня",
		});
		useVisitStore.getState().setTranscript("Зуб 36 острый пульпит");
		useVisitStore.getState().setVisitToothStateByCode({ "36": "pulpitis" });
		useSettingsStore.setState({
			clinicalAdminSecretSession: "owner-admin-secret-session",
		});
		useLeadsStore.setState({
			leads: [
				{
					id: "lead-1",
					patientName: "Секретный VIP лид",
					phone: "+79990001122",
					status: "new",
					source: "site",
				},
			],
		});

		assert.equal(hasDirtyVisitDraft(), true);

		const result = await switchChairsideOperator({
			nextStaffToken: "assistant-scoped-jwt-token",
			nextUser: {
				id: assistantId,
				fullName: "Ассистент Иванова",
				role: "assistant",
			},
			prevUser: {
				id: ownerId,
				role: "owner",
			},
			organizationId: orgId,
			visitId,
			queryClient,
			currentHash: "#analytics",
			navigate: (hashTarget) => {
				navigatedToHash = hashTarget;
			},
			flushDraftToServer: async (payload) => {
				// Must execute strictly BEFORE staffToken is replaced!
				tokenDuringFlush = getCachedAuthTokens().staffToken;
				assert.equal(payload.ownerStaffId, ownerId);
				assert.equal(payload.visitId, visitId);
			},
		});

		// (a) Token ordering & QueryClient completely wiped (0 leakage of P&L/payroll)
		assert.equal(tokenDuringFlush, "owner-secret-jwt-token");
		assert.equal(getCachedAuthTokens().staffToken, "assistant-scoped-jwt-token");
		assert.equal(queryClient.getQueryData(["analytics", "pnl"]), undefined);
		assert.equal(queryClient.getQueryData(["payroll", "summary"]), undefined);
		assert.equal(result.barrierResult.clearedQueryCache, true);

		// (b) Dirty draft of Doctor A is flushed & parked under prevStaffId, invisible to Assistant B
		assert.equal(result.draftParkResult.hadDirtyDraft, true);
		assert.equal(result.draftParkResult.flushedToServer, true);
		assert.equal(result.draftParkResult.parkedLocally, true);
		assert.equal(result.draftParkResult.draftKey, draftKey);

		assert.equal(useVisitStore.getState().visitNoteForm.complaint, "");
		assert.equal(useVisitStore.getState().transcript, "");
		assert.deepEqual(useVisitStore.getState().visitToothStateByCode, {});
		assert.equal(usePatientStore.getState().selectedPatientId, null);
		assert.equal(usePatientStore.getState().patientCoreDirty, false);
		assert.equal(useSettingsStore.getState().clinicalAdminSecretSession, "");
		assert.equal(useLeadsStore.getState().leads.length, 0);

		const assistantAttempt = await loadParkedVisitDraftForStaff(orgId, assistantId, visitId);
		assert.equal(assistantAttempt, null);

		const ownerRecovery = await loadParkedVisitDraftForStaff(orgId, ownerId, visitId);
		assert.ok(ownerRecovery !== null);
		assert.equal(ownerRecovery.ownerStaffId, ownerId);
		assert.equal(
			ownerRecovery.visitNoteForm.complaint,
			"Острая боль в области 36 зуба при накусывании",
		);
		assert.equal(ownerRecovery.transcript, "Зуб 36 острый пульпит");

		// (c) Forbidden #analytics redirected to #schedule
		assert.equal(result.barrierResult.redirected, true);
		assert.equal(result.barrierResult.resolvedView, "schedule");
		assert.equal(result.barrierResult.resolvedHash, "#schedule");
		assert.equal(navigatedToHash, "#schedule");
		assert.equal(useAppStore.getState().currentView, "schedule");
		assert.equal(useAppStore.getState().selectedWorkspaceRole, "assistant");
		assert.ok(switchedEventUser !== null);
	} finally {
		unsubscribeSwitch();
		await deleteOfflineDraft(draftKey);
		queryClient.clear();
	}
});

test("FE-01 parkDirtyVisitDraftForStaff degrades gracefully on offline flush timeout and still parks locally", async () => {
	const orgId = "org-fe01-timeout-test";
	const doctorId = "staff-doc-timeout";
	const visitId = "visit-timeout-42";
	const draftKey = buildChairsideDraftKey(orgId, doctorId, visitId);

	try {
		useVisitStore.getState().setTranscript("Черновик в офлайне зуб 14");

		const parked = await parkDirtyVisitDraftForStaff({
			organizationId: orgId,
			prevStaffId: doctorId,
			visitId,
			flushTimeoutMs: 50,
			flushDraftToServer: () => new Promise<void>(() => {
				// Intentionally never resolves (simulating hung network socket)
			}),
		});

		assert.equal(parked.hadDirtyDraft, true);
		assert.equal(parked.flushedToServer, false);
		assert.equal(parked.parkedLocally, true);

		const restored = await loadParkedVisitDraftForStaff(orgId, doctorId, visitId);
		assert.ok(restored !== null);
		assert.equal(restored.transcript, "Черновик в офлайне зуб 14");
	} finally {
		useVisitStore.getState().resetPatientVisitSession();
		await deleteOfflineDraft(draftKey);
	}
});

test("FE-01 resetRoleScopedClientState redirects dental_technician from #analytics to #lab and executeStaffLogoutBarrier wipes tokens", async () => {
	const queryClient = new QueryClient({
		defaultOptions: { queries: { gcTime: Infinity } },
	});
	queryClient.setQueryData(["finance", "cashboxes"], [{ id: "main", balanceKopecks: 500_000 }]);
	setCachedAuthTokens({ staffToken: "temp-staff-token" });

	const techResult = await resetRoleScopedClientState({
		nextRole: "dental_technician",
		queryClient,
		currentHash: "#analytics",
		navigate: () => {},
	});

	assert.equal(techResult.redirected, true);
	assert.equal(techResult.resolvedView, "lab");
	assert.equal(techResult.resolvedHash, "#lab");
	assert.equal(queryClient.getQueryData(["finance", "cashboxes"]), undefined);

	await executeStaffLogoutBarrier({ queryClient });
	assert.equal(getCachedAuthTokens().staffToken, null);
});
