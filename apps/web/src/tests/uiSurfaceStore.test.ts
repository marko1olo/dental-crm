import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";

describe("uiSurfaceStore - Exclusive Surface Coordinator", () => {
	beforeEach(() => {
		useUiSurfaceStore.getState().closeAllSurfaces();
	});

	it("initializes with clean surfaces", () => {
		const state = useUiSurfaceStore.getState();
		assert.strictEqual(state.primaryModal, null);
		assert.strictEqual(state.activeDrawer, null);
		assert.strictEqual(state.hasPrimaryModal, false);
		assert.strictEqual(state.hasActiveDrawer, false);
		assert.strictEqual(state.isSurfaceOccupied, false);
	});

	it("single primary modal invariant: opening modal occupies surface and clears drawers by default", () => {
		const store = useUiSurfaceStore.getState();
		store.openDrawer("telephony");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "telephony");
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, true);

		// Opening primary modal clears drawers to prevent modal + drawer pileup
		store.openPrimaryModal("patient_editor", { patientId: "pat_1" });
		const next = useUiSurfaceStore.getState();
		assert.strictEqual(next.primaryModal?.id, "patient_editor");
		assert.strictEqual(next.hasPrimaryModal, true);
		assert.strictEqual(next.activeDrawer, null);
		assert.strictEqual(next.hasActiveDrawer, false);
		assert.strictEqual(next.isSurfaceOccupied, true);
	});

	it("single drawer invariant: opening a new drawer closes previous drawer", () => {
		const store = useUiSurfaceStore.getState();
		store.openDrawer("telephony");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "telephony");

		store.openDrawer("quick_booking");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "quick_booking");

		store.openDrawer("waitlist");
		assert.strictEqual(useUiSurfaceStore.getState().activeDrawer, "waitlist");
	});

	it("closing primary modal leaves drawer status intact and updates occupied flag", () => {
		const store = useUiSurfaceStore.getState();
		store.openPrimaryModal("lab_order", undefined, { keepDrawers: true });
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, true);

		store.closePrimaryModal("lab_order");
		assert.strictEqual(useUiSurfaceStore.getState().hasPrimaryModal, false);
		assert.strictEqual(useUiSurfaceStore.getState().isSurfaceOccupied, false);
	});
});
