import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	applyWorkspaceNavigateEvent,
	attachClinicEventBusBridge,
	resolveSafeWorkspaceNavigation,
} from "../../appModules/clinicEventBusBridge.js";
import { buildDsdTreatmentPlanStage } from "../../components/treatment-plans/studioModules/useStudioPlanLifecycle.js";
import {
	emitClinicEvent,
	onClinicEvent,
} from "../../lib/clinicEventBus.js";
import { ensureCopilotUiSyncBridgeRegistered } from "../../components/copilot/copilotUiActionExecutor.js";
import { useClinicShellStore } from "../../store/useClinicShellStore.js";
import { usePatientStore } from "../../store/patientStore.js";
import { useUiSurfaceStore } from "../../store/uiSurfaceStore.js";

describe("Wave 14: Live clinicEventBus bridges (workspace:navigate, cashbox:updated, desktop:open-*, treatment-plan:apply-dsd)", () => {
	let prevWindow: PropertyDescriptor | undefined;
	let prevHash = "";

	beforeEach(() => {
		prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
		prevHash = "";
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				location: {
					pathname: "/",
					search: "",
					get hash() {
						return prevHash;
					},
					set hash(val: string) {
						prevHash = val;
					},
				},
				history: {
					replaceState: (_s: unknown, _t: string, url: string) => {
						const idx = url.indexOf("#");
						prevHash = idx >= 0 ? url.slice(idx) : "";
					},
					pushState: (_s: unknown, _t: string, url: string) => {
						const idx = url.indexOf("#");
						prevHash = idx >= 0 ? url.slice(idx) : "";
					},
				},
				dispatchEvent: () => true,
				addEventListener: () => {},
				removeEventListener: () => {},
				print: () => {},
			},
		});
		useClinicShellStore.setState({ currentView: "shift", settingsTab: "clinic" });
		usePatientStore.setState({ selectedPatientId: null });
	});

	let detachBridge: (() => void) | null = null;
	let unsubCash: (() => void) | null = null;

	afterEach(() => {
		detachBridge?.();
		detachBridge = null;
		unsubCash?.();
		unsubCash = null;
		useUiSurfaceStore.getState().closePrimaryModal();
		if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
		else Reflect.deleteProperty(globalThis, "window");
	});

	it("1. resolveSafeWorkspaceNavigation allows canonical routes and blocks open-redirect/garbage payloads", () => {
		const validPlan = resolveSafeWorkspaceNavigation({
			view: "treatment_plans",
			entityId: "plan-1",
		});
		assert.deepEqual(validPlan, { applied: true, targetView: "pipeline" });

		const validPrices = resolveSafeWorkspaceNavigation({
			view: "pricelist",
			patientId: "pat-42",
		});
		assert.deepEqual(validPrices, {
			applied: true,
			targetView: "settings",
			subTab: "prices",
			patientId: "pat-42",
		});

		const validPatient = resolveSafeWorkspaceNavigation({
			view: "patients",
			entityId: "pat-77",
		});
		assert.deepEqual(validPatient, {
			applied: true,
			targetView: "patients",
			patientId: "pat-77",
		});

		assert.equal(resolveSafeWorkspaceNavigation({ view: "javascript:alert(1)" }).applied, false);
		assert.equal(resolveSafeWorkspaceNavigation({ view: "https://evil.example" }).applied, false);
		assert.equal(resolveSafeWorkspaceNavigation({ view: "unknown_view" }).applied, false);
		assert.equal(resolveSafeWorkspaceNavigation(null).applied, false);
		assert.equal(
			resolveSafeWorkspaceNavigation({ view: "settings", subTab: "../../etc/passwd" }).subTab,
			undefined,
		);
	});

	it("2. attachClinicEventBusBridge routes workspace:navigate, relays cashbox:updated -> cashbox:refresh, handles desktop:open-*, and cleans up on detach", () => {
		detachBridge = attachClinicEventBusBridge();
		let cashboxRefreshCount = 0;
		unsubCash = onClinicEvent("cashbox:refresh", () => {
			cashboxRefreshCount += 1;
		});

		emitClinicEvent("workspace:navigate", {
			view: "treatment_plans",
			entityId: "plan-9",
		});
		assert.equal(useClinicShellStore.getState().currentView, "pipeline");

		emitClinicEvent("workspace:navigate", {
			view: "patients",
			entityId: "pat-99",
		});
		assert.equal(useClinicShellStore.getState().currentView, "patients");
		assert.equal(usePatientStore.getState().selectedPatientId, "pat-99");

		// Invalid payload must NOT mutate state
		assert.equal(applyWorkspaceNavigateEvent({ view: "https://evil.example" }).applied, false);
		assert.equal(useClinicShellStore.getState().currentView, "patients");

		emitClinicEvent("cashbox:updated", { patientId: "pat-99" });
		assert.equal(cashboxRefreshCount, 1);

		emitClinicEvent("desktop:open-checkout", { patientId: "pat-55" });
		assert.equal(usePatientStore.getState().selectedPatientId, "pat-55");
		assert.equal(useUiSurfaceStore.getState().primaryModal?.id, "cashbox");

		emitClinicEvent("desktop:open-documents", { patientId: "pat-56" });
		assert.equal(useClinicShellStore.getState().currentView, "documents");
		assert.equal(usePatientStore.getState().selectedPatientId, "pat-56");

		// Cleanup must stop all further reactions
		detachBridge();
		detachBridge = null;
		emitClinicEvent("workspace:navigate", { view: "analytics" });
		assert.equal(useClinicShellStore.getState().currentView, "documents");
		emitClinicEvent("cashbox:updated", { patientId: "pat-56" });
		assert.equal(cashboxRefreshCount, 1);

		unsubCash();
		unsubCash = null;
	});

	it("3. applyWorkspaceNavigateEvent keeps hash synced safely", () => {
		const res = applyWorkspaceNavigateEvent({
			view: "pricelist",
			patientId: "pat-10",
		});
		assert.equal(res.applied, true);
		assert.equal(useClinicShellStore.getState().currentView, "settings");
		assert.equal(useClinicShellStore.getState().settingsTab, "prices");
		assert.equal(prevHash.includes("#settings/prices"), true);
		assert.equal(prevHash.includes("patientId=pat-10"), true);
	});

	it("4. buildDsdTreatmentPlanStage accepts matching patient/org and fails closed on missing, empty, unscoped or foreign organizationId", () => {
		const mismatchPatient = buildDsdTreatmentPlanStage({
			payload: { patientId: "pat-b", organizationId: "org-a", teeth: [11, 21] },
			activeOrgId: "org-a",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(mismatchPatient, { accepted: false, reason: "patient_mismatch" });

		const mismatchOrg = buildDsdTreatmentPlanStage({
			payload: { patientId: "pat-a", organizationId: "org-b", teeth: [11, 21] },
			activeOrgId: "org-a",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(mismatchOrg, { accepted: false, reason: "org_mismatch" });

		const missingOrg = buildDsdTreatmentPlanStage({
			payload: { patientId: "pat-a", teeth: [11, 21] },
			activeOrgId: "org-a",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(missingOrg, { accepted: false, reason: "org_mismatch" });

		const emptyOrg = buildDsdTreatmentPlanStage({
			payload: { patientId: "pat-a", organizationId: "   ", teeth: [11, 21] },
			activeOrgId: "org-a",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(emptyOrg, { accepted: false, reason: "org_mismatch" });

		const unscopedPayloadOrg = buildDsdTreatmentPlanStage({
			payload: { patientId: "pat-a", organizationId: "unscoped_pending", teeth: [11, 21] },
			activeOrgId: "unscoped_pending",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(unscopedPayloadOrg, { accepted: false, reason: "org_mismatch" });

		const unscopedOrg = buildDsdTreatmentPlanStage({
			payload: { patientId: "pat-a", organizationId: "org-b", teeth: [11] },
			activeOrgId: "",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(unscopedOrg, { accepted: false, reason: "org_mismatch" });

		const invalidPayload = buildDsdTreatmentPlanStage({
			payload: "broken",
			activeOrgId: "org-a",
			activePatientId: "pat-a",
			nextStageNumber: 2,
		});
		assert.deepEqual(invalidPayload, { accepted: false, reason: "invalid_payload" });

		const accepted = buildDsdTreatmentPlanStage({
			payload: {
				patientId: "pat-a",
				organizationId: "org-a",
				teeth: [11, 21, 999, 11],
				material: "керамика",
				colorVita: "BL2",
				notes: "Согласована форма центральных резцов",
			},
			activeOrgId: "org-a",
			activePatientId: "pat-a",
			nextStageNumber: 3,
		});
		assert.equal(accepted.accepted, true);
		assert.equal(accepted.stage?.stageNumber, 3);
		assert.equal(accepted.stage?.items.length, 2);
		assert.deepEqual(
			accepted.stage?.items.map((i) => i.toothNumber),
			[11, 21],
		);
		assert.equal(accepted.stage?.items[0]?.name.includes("керамика"), true);
		assert.equal(accepted.stage?.items[0]?.name.includes("BL2"), true);
	});

	it("5. desktop:new-appointment opens quick_booking once via clinicEventBusBridge (no duplicate from copilotUiActionExecutor) and validates date", () => {
		ensureCopilotUiSyncBridgeRegistered();
		detachBridge = attachClinicEventBusBridge();

		const openedStudios: unknown[] = [];
		const unsubStudio = onClinicEvent("studio:open", (payload) => {
			openedStudios.push(payload.studio);
		});

		try {
			emitClinicEvent("desktop:new-appointment", {
				patientId: "pat-hotkey-1",
				date: "2026-12-30",
			});
			assert.equal(openedStudios.length, 1);
			assert.deepEqual(openedStudios[0], {
				kind: "quick_booking",
				patientId: "pat-hotkey-1",
				slotIso: "2026-12-30T10:00:00",
			});

			emitClinicEvent("desktop:new-appointment", {
				patientId: "https://evil.example",
				date: "javascript:alert(1)",
			});
			assert.equal(openedStudios.length, 2);
			assert.deepEqual(openedStudios[1], {
				kind: "quick_booking",
			});

			detachBridge();
			detachBridge = null;
			emitClinicEvent("desktop:new-appointment", { patientId: "pat-after-detach" });
			assert.equal(openedStudios.length, 2);
		} finally {
			unsubStudio();
		}
	});

	it("6. desktop:media-synced and desktop:fcm-wake-up relay cleanly via clinicEventBusBridge and detach idempotently", () => {
		detachBridge = attachClinicEventBusBridge();
		const xrayEvents: unknown[] = [];
		const photoEvents: unknown[] = [];
		const scheduleRefreshEvents: unknown[] = [];
		const unsubXray = onClinicEvent("radiology:xray-updated", (payload) => xrayEvents.push(payload));
		const unsubPhoto = onClinicEvent("odontogram:photo-captured", (payload) => photoEvents.push(payload));
		const unsubSched = onClinicEvent("schedule:refresh", (payload) => scheduleRefreshEvents.push(payload));

		try {
			emitClinicEvent("desktop:media-synced", {
				mediaId: "media-1",
				patientId: "pat-1",
				toothNumber: 36,
				remoteUrl: "/api/imaging/studies/study-1",
			});
			emitClinicEvent("desktop:media-synced", {
				mediaId: "",
				patientId: "pat-1",
			});
			emitClinicEvent("desktop:media-synced", {
				mediaId: "media-2",
				patientId: "pat-2",
				toothNumber: 999,
				remoteUrl: "javascript:alert(1)",
			});

			assert.equal(xrayEvents.length, 2);
			assert.equal(photoEvents.length, 2);
			assert.deepEqual(xrayEvents[0], {
				mediaId: "media-1",
				patientId: "pat-1",
				toothNumber: 36,
				remoteUrl: "/api/imaging/studies/study-1",
				source: "media-sync-queue",
			});
			assert.deepEqual(photoEvents[1], {
				mediaId: "media-2",
				patientId: "pat-2",
				source: "media-sync-queue",
			});

			emitClinicEvent("desktop:fcm-wake-up", {
				data: { type: "appointment_updated" },
			});
			assert.equal(scheduleRefreshEvents.length, 1);
			assert.deepEqual(scheduleRefreshEvents[0], {
				source: "fcm-wake-up",
				type: "appointment_updated",
			});

			detachBridge();
			detachBridge = null;
			emitClinicEvent("desktop:media-synced", {
				mediaId: "media-after-detach",
				patientId: "pat-3",
			});
			emitClinicEvent("desktop:fcm-wake-up", { data: { type: "incoming_call" } });
			assert.equal(xrayEvents.length, 2);
			assert.equal(photoEvents.length, 2);
			assert.equal(scheduleRefreshEvents.length, 1);
		} finally {
			unsubXray();
			unsubPhoto();
			unsubSched();
		}
	});
});
