import { create } from "zustand";
import { onClinicEvent } from "../../lib/clinicEventBus.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { emptyVisitNoteForm } from "../../utils/draftDefaults.js";
import { createBillingInvoiceSlice } from "./billingInvoiceSlice.js";
import { createDiaryProtocolSlice } from "./diaryProtocolSlice.js";
import { createOdontogramSlice } from "./odontogramSlice.js";
import type { VisitStore, VisitStoreSet } from "./types.js";

const resetVisitDraftAndSession = (set: VisitStoreSet) => () =>
	set({
		visitToothStateByCode: {},
		visitAiDiagnosesByCode: {},
		visitToothRecordsByCode: {},
		completedServices: [],
		visitNoteForm: emptyVisitNoteForm,
		transcript: "",
		sessionTranscript: "",
		clearedTranscriptSnapshot: null,
		draft: null,
		undoStack: [],
		redoStack: [],
		canUndo: false,
		canRedo: false,
		activeToothNumber: null,
		activeStudy: null,
		visitFlowResult: null,
		lastServerDraftSavedAt: null,
		serverDraftSyncState: "idle",
		localDraftWasRestored: false,
		isDraftLoading: false,
		isDraftAccepting: false,
		isPendingVisitSyncing: false,
		isVisitDictating: false,
		isTranscriptPolishing: false,
	});

export const useVisitStore = create<VisitStore>((set) => {
	const resetSession = resetVisitDraftAndSession(set);
	return {
		...createOdontogramSlice(set),
		...createDiaryProtocolSlice(set),
		...createBillingInvoiceSlice(set),
		resetPatientVisitSession: resetSession,
		resetDraft: resetSession,
		clearDraft: resetSession,
	};
});

export const useVisitDraftStore = useVisitStore;

declare global {
	interface Window {
		__useVisitStore?: typeof useVisitStore;
	}
}

if (typeof window !== "undefined") {
	window.__useVisitStore = useVisitStore;
}

// Сквозная реактивность одонтограммы: автоматическое обновление статуса зуба при начислении услуг
onClinicEvent("billing:add-services-to-invoice", (detail) => {
	try {
		if (detail && typeof detail === "object") {
			useVisitStore.getState().applyServicesToToothState(
				detail as Parameters<ReturnType<typeof useVisitStore.getState>["applyServicesToToothState"]>[0],
			);
		}
	} catch (err) {
		clientLogger.warn("Failed to apply services to tooth state from event", err, {
			module: "visitStoreCore",
		});
	}
});
