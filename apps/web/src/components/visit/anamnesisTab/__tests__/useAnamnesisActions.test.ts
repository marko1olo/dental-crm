import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	executeApplyAnamnesisNorm,
	executeApplyAnamnesisToDiary,
} from "../useAnamnesisActions";
import type { AnamnesisDraftPayload } from "../anamnesisDraftStorage";

function createStateCaptors() {
	let selectedAllergies: Record<string, string> = {};
	let selectedRisks: string[] = ["Диабет"];
	let anticoagulantName = "Варфарин";
	let bisphosphonateName = "Алендронат";
	let selectedComplaints: string[] = [];
	let selectedHistory: string[] = [];
	let customNotes = "";
	let syncedPayload: AnamnesisDraftPayload | null = null;
	let appendedAnamnesis = "";
	let appendedComorbidities = "";
	const noteUpdates: Record<string, string> = {};

	return {
		getState: () => ({
			selectedAllergies,
			selectedRisks,
			anticoagulantName,
			bisphosphonateName,
			selectedComplaints,
			selectedHistory,
			customNotes,
			syncedPayload,
			appendedAnamnesis,
			appendedComorbidities,
			noteUpdates,
		}),
		callbacks: {
			setSelectedAllergies: (v: Record<string, string>) => {
				selectedAllergies = v;
			},
			setSelectedRisks: (v: string[]) => {
				selectedRisks = v;
			},
			setAnticoagulantName: (v: string) => {
				anticoagulantName = v;
			},
			setBisphosphonateName: (v: string) => {
				bisphosphonateName = v;
			},
			setSelectedComplaints: (v: string[]) => {
				selectedComplaints = v;
			},
			setSelectedHistory: (v: string[]) => {
				selectedHistory = v;
			},
			setCustomNotes: (v: string) => {
				customNotes = v;
			},
			syncWithPatient: (payload: AnamnesisDraftPayload) => {
				syncedPayload = payload;
			},
			updateVisitNoteField: (field: string, value: string) => {
				noteUpdates[field] = value;
			},
			onAppendAnamnesis: (text: string) => {
				appendedAnamnesis = text;
			},
			onAppendComorbidities: (text: string) => {
				appendedComorbidities = text;
			},
		},
	};
}

const EMPTY_DRAFT: AnamnesisDraftPayload = {
	selectedAllergies: {},
	selectedRisks: [],
	anticoagulantName: "",
	bisphosphonateName: "",
	pregnancyTrimester: "trimester_2",
	selectedHistory: [],
	selectedComplaints: [],
	customNotes: "",
};

describe("useAnamnesisActions allergy safety", () => {
	it("applyToDiary preserves patient allergy from notes when no checkboxes are selected", () => {
		let appendedAnamnesis = "";
		let appendedComorbidities = "";
		let synced: AnamnesisDraftPayload | null = null;

		const res = executeApplyAnamnesisToDiary({
			activePatient: {
				id: "pat-allergy-1",
				notes: "Аллергия: лидокаин (крапивница). Просит запись на вечер.",
			},
			selectedAllergies: {},
			selectedRisks: [],
			anticoagulantName: "",
			bisphosphonateName: "",
			pregnancyTrimester: "trimester_2",
			selectedComplaints: [],
			selectedHistory: [],
			customNotes: "",
			currentPayload: EMPTY_DRAFT,
			syncWithPatient: (p) => {
				synced = p;
			},
			onAppendAnamnesis: (text) => {
				appendedAnamnesis = text;
			},
			onAppendComorbidities: (text) => {
				appendedComorbidities = text;
			},
		});

		assert.match(res.formattedAllergies, /лидокаин/i);
		assert.match(appendedAnamnesis, /Аллергоанамнез:.*лидокаин/i);
		assert.match(appendedComorbidities, /Аллергии:.*лидокаин/i);
		assert.doesNotMatch(appendedComorbidities, /^Сопутствующие патологии: отсутствуют \(норма\)\.$/);
		assert.equal(synced, EMPTY_DRAFT);
	});

	it("applyToDiary omits allergy line when patient has negative allergy statement only", () => {
		let appendedAnamnesis = "";
		let appendedComorbidities = "";

		const res = executeApplyAnamnesisToDiary({
			activePatient: {
				id: "pat-clean-1",
				allergies: "Аллергии отрицает",
			},
			selectedAllergies: {},
			selectedRisks: [],
			anticoagulantName: "",
			bisphosphonateName: "",
			pregnancyTrimester: "trimester_2",
			selectedComplaints: [],
			selectedHistory: [],
			customNotes: "",
			currentPayload: EMPTY_DRAFT,
			syncWithPatient: () => {},
			onAppendAnamnesis: (text) => {
				appendedAnamnesis = text;
			},
			onAppendComorbidities: (text) => {
				appendedComorbidities = text;
			},
		});

		assert.equal(res.formattedAllergies, "");
		assert.doesNotMatch(appendedAnamnesis, /Аллергоанамнез:/);
		assert.equal(appendedComorbidities, "Сопутствующие патологии: отсутствуют.");
	});

	it("handleApplyPhysiologicalNorm preserves allergy from patient notes and clinicalSafetyProfile", () => {
		const captors = createStateCaptors();
		const res = executeApplyAnamnesisNorm({
			activePatient: {
				id: "pat-allergy-2",
				notes: "Аллергия: лидокаин",
				clinicalSafetyProfile: { hasPenicillinAllergy: true },
			},
			selectedAllergies: { "Артикаин": "сыпь" },
			...captors.callbacks,
		});
		const state = captors.getState();

		assert.match(res.preservedAllergiesText, /Лидокаин/i);
		assert.match(res.preservedAllergiesText, /Пенициллины/i);
		assert.match(res.combinedAllergiesText, /Лидокаин/i);
		assert.match(res.combinedAllergiesText, /Пенициллины/i);
		assert.match(res.combinedAllergiesText, /Артикаин/i);
		assert.deepEqual(state.selectedAllergies, { "Артикаин": "сыпь" });
		assert.match(state.appendedAnamnesis, /Аллергологический анамнез:\s*отягощ/i);
		assert.match(state.appendedAnamnesis, /Лидокаин/i);
		assert.match(state.appendedAnamnesis, /Пенициллины/i);
		assert.match(state.appendedAnamnesis, /Артикаин/i);
		assert.doesNotMatch(state.appendedAnamnesis, /Аллергоанамнез не отягощен/i);
		assert.match(state.appendedComorbidities, /Аллергии:.*Лидокаин/i);
		assert.match(state.appendedComorbidities, /Пенициллины/i);
		assert.match(state.appendedComorbidities, /Артикаин/i);
		assert.match(state.customNotes, /Лидокаин/i);
		assert.match(state.customNotes, /Артикаин/i);
		assert.equal(state.noteUpdates.anamnesis, state.appendedAnamnesis);
		assert.deepEqual(state.syncedPayload?.selectedAllergies, { "Артикаин": "сыпь" });
	});

	it("handleApplyPhysiologicalNorm preserves allergy from notes even when selectedAllergies checkbox map is empty", () => {
		const captors = createStateCaptors();
		const res = executeApplyAnamnesisNorm({
			activePatient: {
				id: "pat-allergy-3",
				notes: "Аллергия: лидокаин",
			},
			selectedAllergies: {},
			...captors.callbacks,
		});
		const state = captors.getState();

		assert.match(res.preservedAllergiesText, /лидокаин/i);
		assert.match(state.appendedAnamnesis, /лидокаин/i);
		assert.doesNotMatch(state.appendedAnamnesis, /Аллергоанамнез не отягощен/i);
		assert.match(state.appendedComorbidities, /лидокаин/i);
	});

	it("handleApplyPhysiologicalNorm applies clean physiological norm when patient has no allergies", () => {
		const captors = createStateCaptors();
		executeApplyAnamnesisNorm({
			activePatient: { id: "pat-clean-2", allergies: [] },
			selectedAllergies: {},
			...captors.callbacks,
		});
		const state = captors.getState();

		assert.deepEqual(state.selectedAllergies, {});
		assert.match(state.appendedAnamnesis, /Соматически здоров\. Аллергоанамнез не отягощен\./);
		assert.match(state.appendedComorbidities, /Сопутствующие патологии: отсутствуют/);
		assert.deepEqual(state.selectedRisks, []);
	});
});
