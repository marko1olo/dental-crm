import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";
import { useTelephonyStore } from "../store/telephonyStore";

describe("UI Surface Coordination & Anti-Clutter Invariants (Mandates 8b, 8d, 8e)", () => {
	beforeEach(() => {
		useUiSurfaceStore.getState().closeAllSurfaces();
		useTelephonyStore.getState().closeCallDrawer();
		useTelephonyStore.getState().dismissCall();
	});

	it("Invariant 1: Single Active Drawer — QuickBookingDrawer and WaitlistDrawer are mutually exclusive", () => {
		const surface = useUiSurfaceStore.getState();

		// 1. Open quick booking drawer
		surface.openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().hasActiveDrawer, true);

		// 2. Open waitlist drawer -> quick booking is replaced
		surface.openDrawer("waitlist");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "waitlist");

		// 3. Open telephony drawer -> waitlist is replaced
		surface.openDrawer("telephony");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "telephony");

		// 4. Back to quick booking -> telephony is closed
		surface.openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);
	});

	it("Invariant 2: Single Primary Modal — Opening Primary Modal closes all side drawers", () => {
		const surface = useUiSurfaceStore.getState();

		// User has quick booking open
		surface.openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");

		// Open doctor_free_slots: side drawers are closed immediately
		surface.openPrimaryModal("doctor_free_slots");
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, true);
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "doctor_free_slots");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, null);
		assert.strictEqual(useUiSurfaceStore.getState().hasActiveDrawer, false);
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);
	});

	it("Invariant 3: Modal Transition Flow — Selection in modals smoothly transitions to QuickBookingDrawer without stacking", () => {
		const surface = useUiSurfaceStore.getState();

		// 1. DoctorFreeSlotsModal is open
		surface.openPrimaryModal("doctor_free_slots");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "doctor_free_slots");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, null);

		// Transition to QuickBookingDrawer on slot select
		surface.transitionModalToDrawer("doctor_free_slots", "quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal, null);
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, false);
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().hasActiveDrawer, true);

		// 2. PatientSearchModal transition
		surface.openPrimaryModal("patient_search");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "patient_search");
		surface.transitionModalToDrawer("patient_search", "quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal, null);
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");

		// 3. PatientRecallsHubModal transition
		surface.openPrimaryModal("patient_recalls_hub");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "patient_recalls_hub");
		surface.transitionModalToDrawer("patient_recalls_hub", "quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal, null);
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");
	});

	it("Invariant 4: Z-Index Hygiene & Ambient Deference — Proper surface occupation and no double overlays", () => {
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, false);

		// When primary modal opens, surface is marked occupied
		useUiSurfaceStore.getState().openPrimaryModal("doctor_free_slots");
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, true);
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, true);

		// When closed, surface frees up
		useUiSurfaceStore.getState().closePrimaryModal("doctor_free_slots");
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, false);

		// When drawer opens, surface also marks occupied
		useUiSurfaceStore.getState().openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, true);
		assert.strictEqual(useUiSurfaceStore.getState().hasActiveDrawer, true);

		useUiSurfaceStore.getState().closeDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, false);
	});

	it("Cross-Module Event Bus & API — Global close clears all competing surfaces", () => {
		useUiSurfaceStore.getState().openPrimaryModal("dms_letter");
		useUiSurfaceStore.getState().openDrawer("telephony");

		useUiSurfaceStore.getState().closeAllSurfaces();

		assert.strictEqual(useUiSurfaceStore.getState().primaryModal, null);
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, null);
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, false);
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);
	});

	it("Invariant 1: Clinical Visit Exclusivity — Only one clinical modal rendered at a time", () => {
		const surface = useUiSurfaceStore.getState();

		// 1. Doctor opens DentalLabOrderModal
		surface.openPrimaryModal("lab_order", { toothFdi: "16" });
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "lab_order");
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, true);

		// 2. Doctor opens EndoCanalLogModal -> Lab order modal is replaced
		surface.openPrimaryModal("endo_canal", { toothNumber: 16 });
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "endo_canal");

		// 3. Emergency Rescue modal takes priority
		surface.openPrimaryModal("emergency_rescue");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "emergency_rescue");

		// 4. Closing emergency rescue frees primary modal slot
		surface.closePrimaryModal("emergency_rescue");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal, null);
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, false);
	});

	it("Invariant 2: Patient Workspace Exclusivity — DMS letters, Loyalty and Merge modals are mutually exclusive", () => {
		const surface = useUiSurfaceStore.getState();

		// 1. Open DMS letter modal
		surface.openPrimaryModal("dms_letter", { patientId: "pat_123" });
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "dms_letter");

		// 2. Open Loyalty program modal -> DMS letter is replaced
		surface.openPrimaryModal("loyalty", { patientId: "pat_123" });
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "loyalty");

		// 3. Open Duplicate merge modal -> Loyalty is replaced
		surface.openPrimaryModal("duplicate_merge", { patientId: "pat_123" });
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "duplicate_merge");

		// 4. Open DICOM viewer modal -> Duplicate merge is replaced
		surface.openPrimaryModal("dicom_viewer", { patientId: "pat_123" });
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal?.id, "dicom_viewer");

		surface.closePrimaryModal("dicom_viewer");
		assert.strictEqual(useUiSurfaceStore.getState().primaryModal, null);
	});

	it("Invariant 3: Full-Screen Studio Protection — Studios block drawers and suppress background widgets", () => {
		const surface = useUiSurfaceStore.getState();

		// Have telephony drawer open initially
		surface.openDrawer("telephony");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "telephony");

		// Launch 3D CBCT studio modal
		surface.openPrimaryModal("cbct_implant_studio");
		assert.strictEqual(useUiSurfaceStore.getState().isFullScreenStudioActive, true);
		assert.strictEqual(useUiSurfaceStore.getState().isStudioActive("cbct_implant_studio"), true);
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, null);
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);

		// Attempt to open side drawers while studio is active -> strictly ignored/blocked
		surface.openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, null);
		surface.openDrawer("help");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, null);

		// Check Cephalometric TRG studio
		surface.openPrimaryModal("cephalometric_trg");
		assert.strictEqual(useUiSurfaceStore.getState().isFullScreenStudioActive, true);
		assert.strictEqual(useUiSurfaceStore.getState().isStudioActive("cephalometric_trg"), true);

		// Check EGISZ REMD hub
		surface.openPrimaryModal("egisz_remd_hub");
		assert.strictEqual(useUiSurfaceStore.getState().isFullScreenStudioActive, true);
		assert.strictEqual(useUiSurfaceStore.getState().isStudioActive("egisz_remd_hub"), true);

		// Check Doctor Privacy Shield
		surface.openPrimaryModal("privacy_shield");
		assert.strictEqual(useUiSurfaceStore.getState().isFullScreenStudioActive, true);

		// Close studio -> restores ability to open drawers
		surface.closePrimaryModal("privacy_shield");
		assert.strictEqual(useUiSurfaceStore.getState().isFullScreenStudioActive, false);

		surface.openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");
	});

	it("Invariant 4: Sterile Doctor Zone & Telephony Immunity (Mandate 8e)", () => {
		// Verify telephony store methods close cleanly
		useTelephonyStore.getState().openCallDrawer();
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, true);

		useUiSurfaceStore.getState().closeAllSurfaces();
		assert.strictEqual(useTelephonyStore.getState().isCallDrawerOpen, false);
	});
});
