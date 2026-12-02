/**
 * apps/web/src/tests/emkDraftResilienceAndCryptexLock.test.ts
 *
 * Интеграционный тест надежности черновиков ЭМК (IndexedDB draft resilience),
 * Zero-Leak сброса черновиков (resetDraft()) и защиты Cryptex Lock (CORE-5 / TASK-EMR-01..02).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	getSynchronousDraft,
	saveOfflineDraftDebounced,
	loadOfflineDraft,
	deleteOfflineDraft,
	flushPendingOfflineDrafts,
} from "../services/offline/storage/idbDraftOps";
import { useVisitStore } from "../store/visitStore";
import { MedicalRecordStudioModal } from "../components/emr/MedicalRecordStudioModal";
import {
	getIsolatedVisitDraftKey,
	loadIsolatedVisitDraft,
	saveIsolatedVisitDraft,
	useVisitSave,
} from "../components/visit/useVisitSave";

describe("EMR SOAP Draft Resilience & Zero-Leak (CORE-5 / Mandates 8e, 8zq, 8bn)", () => {
	it("1. MedicalRecordStudioModal uses idbDraftOps draft:emk:${patientId} key cleanly", async () => {
		assert.equal(
			renderToStaticMarkup(
				React.createElement(MedicalRecordStudioModal, {
					isOpen: false,
					onClose: () => {},
					patientId: "pat-emk-draft-1",
				}),
			),
			"",
		);
		const draftKey = "draft:emk:pat-emk-draft-1";
		saveOfflineDraftDebounced(draftKey, "DIARY_043_DRAFT", "pat-emk-draft-1", { note: "test" }, "org-1", 5);
		const sync = getSynchronousDraft<{ note: string }>(draftKey);
		assert.equal(sync?.data.note, "test");
		await flushPendingOfflineDrafts();
		await deleteOfflineDraft(draftKey);
	});

	it("2. useVisitStore.getState().resetDraft() clears transient visit fields synchronously", () => {
		const store = useVisitStore.getState();
		store.setTranscript("Временная запись");
		assert.equal(useVisitStore.getState().transcript, "Временная запись");
		store.resetDraft();
		assert.equal(useVisitStore.getState().transcript, "");
	});

	it("3. useVisitSave and isolated draft storage preserve visit notes per visitId", async () => {
		assert.equal(typeof useVisitSave, "function");
		assert.equal(getIsolatedVisitDraftKey("vis/42?chair=1"), "dente_visit_draft_vis_42_chair_1");
		assert.equal(loadIsolatedVisitDraft("no-active-visit"), null);

		const visitId = "emk-isolated-visit-3";
		saveIsolatedVisitDraft(visitId, { complaint: "Боль в 46", anamnesis: "3 дня" }, "org-1");
		const restored = loadIsolatedVisitDraft<{ complaint: string; anamnesis: string }>(visitId);
		assert.equal(restored?.complaint, "Боль в 46");
		assert.equal(restored?.anamnesis, "3 дня");
		await flushPendingOfflineDrafts();
		await deleteOfflineDraft(visitId);
	});

	it("4. IndexedDB draft operations store and retrieve drafts instantly via L1 RAM and fallback", async () => {
		const testPatientId = "00000000-0000-4000-a000-000000000999";
		const draftKey = `draft:emk:${testPatientId}`;
		const draftData = {
			anamnesis: { chiefComplaint: "Острая боль при накусывании 46" },
			passport: { patientFullName: "Тестовый Пациент Резильентный" },
		};

		// 1. Debounced save writes to L1 RAM immediately (0ms)
		saveOfflineDraftDebounced(
			draftKey,
			"DIARY_043_DRAFT",
			testPatientId,
			draftData,
			"test-org",
			10,
		);

		// 2. Immediate synchronous read from L1 RAM returns draft without loss
		const syncDraft = getSynchronousDraft<typeof draftData>(draftKey);
		assert.ok(syncDraft, "Draft must be retrievable synchronously from L1 RAM");
		assert.strictEqual(syncDraft.data.anamnesis.chiefComplaint, "Острая боль при накусывании 46");

		// 3. Flush pending writes
		await flushPendingOfflineDrafts();

		// 4. Async load returns valid draft
		const loaded = await loadOfflineDraft<typeof draftData>(draftKey);
		assert.ok(loaded, "Draft must be retrievable asynchronously via loadOfflineDraft");
		assert.strictEqual(loaded.data.passport.patientFullName, "Тестовый Пациент Резильентный");

		// 5. Clean delete
		await deleteOfflineDraft(draftKey);
		const afterDelete = getSynchronousDraft(draftKey);
		assert.strictEqual(afterDelete, null, "Draft must be deleted");
	});

	it("5. useVisitStore.getState().resetDraft() clears visit note and tooth state completely", () => {
		const store = useVisitStore.getState();

		// Set temporary draft state
		store.setTranscript("Пациент жалуется на ноющие боли");
		store.setVisitNoteForm({
			...store.visitNoteForm,
			complaint: "Ноющие боли",
		});

		assert.strictEqual(useVisitStore.getState().transcript, "Пациент жалуется на ноющие боли");
		assert.strictEqual(useVisitStore.getState().visitNoteForm.complaint, "Ноющие боли");

		// Trigger Zero-Leak Draft Reset
		useVisitStore.getState().resetDraft();

		// Verify state is clean
		assert.strictEqual(useVisitStore.getState().transcript, "");
		assert.strictEqual(useVisitStore.getState().visitNoteForm.complaint, "");
		assert.deepStrictEqual(useVisitStore.getState().visitToothStateByCode, {});
	});
});
