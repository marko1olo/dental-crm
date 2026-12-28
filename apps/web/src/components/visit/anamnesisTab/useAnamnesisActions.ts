/**
 * apps/web/src/components/visit/anamnesisTab/useAnamnesisActions.ts
 *
 * Действия применения физиологической нормы (без затирания уже внесённых
 * врачом данных и аллергий пациента) и переноса анамнеза в дневник приёма.
 */

import { useCallback } from "react";
import { showToast } from "../../GlobalToast";
import { PHYSIOLOGICAL_NORM } from "./anamnesisDefaults";
import {
	extractPatientAllergiesText,
	formatAnamnesisStrings,
	type AllergyPatientInput,
} from "./useAnamnesisAutosave";
import type { AnamnesisDraftPayload } from "./anamnesisDraftStorage";

export interface AnamnesisAppLogicContext {
	updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
}

export interface ExecuteApplyAnamnesisNormParams {
	activePatient?: AllergyPatientInput | null | undefined;
	selectedAllergies: Record<string, string>;
	existingCustomNotes?: string | undefined;
	setSelectedAllergies: (v: Record<string, string>) => void;
	setSelectedRisks: (v: string[]) => void;
	setAnticoagulantName: (v: string) => void;
	setBisphosphonateName: (v: string) => void;
	setSelectedComplaints: (v: string[]) => void;
	setSelectedHistory: (v: string[]) => void;
	setCustomNotes: (v: string) => void;
	syncWithPatient: (payload: AnamnesisDraftPayload) => void;
	updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
	onAppendAnamnesis?: ((text: string) => void) | undefined;
	onAppendComorbidities?: ((text: string) => void) | undefined;
}

export interface ExecuteApplyAnamnesisNormResult {
	preservedAllergiesText: string;
	combinedAllergiesText: string;
	anamnesisText: string;
	comorbiditiesText: string;
	notesText: string;
}

export interface ExecuteApplyAnamnesisToDiaryParams {
	activePatient?: AllergyPatientInput | null | undefined;
	selectedAllergies: Record<string, string>;
	selectedRisks: string[];
	anticoagulantName: string;
	bisphosphonateName: string;
	pregnancyTrimester: string;
	selectedComplaints: string[];
	selectedHistory: string[];
	customNotes: string;
	currentPayload: AnamnesisDraftPayload;
	syncWithPatient: (payload: AnamnesisDraftPayload) => void;
	onAppendAnamnesis?: ((text: string) => void) | undefined;
	onAppendComorbidities?: ((text: string) => void) | undefined;
}

export interface ExecuteApplyAnamnesisToDiaryResult {
	formattedAllergies: string;
	fullAnamnesisText: string;
	comorbiditiesText: string;
}

function mergeUniqueAllergyLabels(
	preservedText: string,
	selectedAllergies: Record<string, string>,
): string {
	const entries = Object.entries(selectedAllergies);
	const entryByKey = new Map<string, string>();
	for (const [allergen, reaction] of entries) {
		const trimmedName = allergen.trim();
		if (!trimmedName) continue;
		const trimmedReaction = reaction.trim();
		entryByKey.set(
			trimmedName.toLowerCase(),
			trimmedReaction ? `${trimmedName} (${trimmedReaction})` : trimmedName,
		);
	}

	const combined: string[] = [];
	const seen = new Set<string>();
	for (const rawToken of preservedText.split(/[,;\n]+/)) {
		const token = rawToken.trim();
		if (!token) continue;
		const key = token.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		combined.push(entryByKey.get(key) ?? token);
	}
	for (const [key, formatted] of entryByKey) {
		if (seen.has(key)) continue;
		seen.add(key);
		combined.push(formatted);
	}
	return combined.join(", ");
}

export function executeApplyAnamnesisNorm(
	params: ExecuteApplyAnamnesisNormParams,
): ExecuteApplyAnamnesisNormResult {
	const preservedAllergies = { ...params.selectedAllergies };
	const preservedAllergiesText = extractPatientAllergiesText(params.activePatient);
	const combinedAllergiesText = mergeUniqueAllergyLabels(
		preservedAllergiesText,
		preservedAllergies,
	);
	const hasAllergies = combinedAllergiesText.length > 0;
	const existingNotesTrimmed = params.existingCustomNotes?.trim() ?? "";

	const anamnesisText = hasAllergies
		? `Аллергологический анамнез: отягощён (${combinedAllergiesText}). В остальном соматически без особенностей.`
		: PHYSIOLOGICAL_NORM.anamnesisText;
	const comorbiditiesText = hasAllergies
		? `Аллергии: ${combinedAllergiesText}. В остальном сопутствующие патологии: отсутствуют.`
		: PHYSIOLOGICAL_NORM.comorbiditiesText;
	const notesText = existingNotesTrimmed
		? existingNotesTrimmed
		: hasAllergies
			? `Аллергии: ${combinedAllergiesText}. В остальном соматически без особенностей.`
			: PHYSIOLOGICAL_NORM.notes;

	params.setSelectedAllergies(preservedAllergies);
	params.setSelectedRisks([]);
	params.setAnticoagulantName("");
	params.setBisphosphonateName("");
	params.setSelectedComplaints([...PHYSIOLOGICAL_NORM.complaintsList]);
	params.setSelectedHistory([...PHYSIOLOGICAL_NORM.historyList]);
	params.setCustomNotes(notesText);

	params.onAppendAnamnesis?.(anamnesisText);
	params.onAppendComorbidities?.(comorbiditiesText);

	params.syncWithPatient({
		selectedAllergies: preservedAllergies,
		selectedRisks: [],
		anticoagulantName: "",
		bisphosphonateName: "",
		pregnancyTrimester: "trimester_2",
		selectedHistory: [...PHYSIOLOGICAL_NORM.historyList],
		selectedComplaints: [...PHYSIOLOGICAL_NORM.complaintsList],
		customNotes: notesText,
	});

	if (params.updateVisitNoteField) {
		params.updateVisitNoteField("complaint", PHYSIOLOGICAL_NORM.complaintsText);
		params.updateVisitNoteField("complaints", PHYSIOLOGICAL_NORM.complaintsText);
		params.updateVisitNoteField("anamnesis", anamnesisText);
		params.updateVisitNoteField("objectiveStatus", PHYSIOLOGICAL_NORM.objectiveText);
		params.updateVisitNoteField("objectiveInspection", PHYSIOLOGICAL_NORM.objectiveText);
		params.updateVisitNoteField("diagnosis", PHYSIOLOGICAL_NORM.diagnosisText);
		params.updateVisitNoteField("treatmentPlan", PHYSIOLOGICAL_NORM.treatmentText);
		params.updateVisitNoteField("treatment", PHYSIOLOGICAL_NORM.treatmentText);
		params.updateVisitNoteField("recommendations", PHYSIOLOGICAL_NORM.recommendationsText);
	}

	return {
		preservedAllergiesText,
		combinedAllergiesText,
		anamnesisText,
		comorbiditiesText,
		notesText,
	};
}

export function executeApplyAnamnesisToDiary(
	params: ExecuteApplyAnamnesisToDiaryParams,
): ExecuteApplyAnamnesisToDiaryResult {
	const effComp = params.selectedComplaints.length
		? params.selectedComplaints
		: ["Плановый осмотр (жалоб нет)"];
	const effHist = params.selectedHistory.length
		? params.selectedHistory
		: ["Опыт анестезии положительный"];
	const existingAllergiesText = extractPatientAllergiesText(params.activePatient);
	const hasAllergies =
		Object.keys(params.selectedAllergies).length > 0 || existingAllergiesText.length > 0;

	let formattedAllergies = "";
	let fullAnamnesisText = "";
	if (hasAllergies) {
		const formatted = formatAnamnesisStrings(
			{
				allergiesMap: params.selectedAllergies,
				risksList: params.selectedRisks,
				antiName: params.anticoagulantName,
				bisName: params.bisphosphonateName,
				pregTrim: params.pregnancyTrimester,
				historyList: effHist,
				complaintsList: effComp,
				notesText: params.customNotes,
			},
			existingAllergiesText,
		);
		formattedAllergies = formatted.formattedAllergies;
		fullAnamnesisText = formatted.fullAnamnesisText;
	} else {
		const somaticParts = [...params.selectedRisks];
		if (params.selectedRisks.includes("Приём антикоагулянтов") && params.anticoagulantName.trim()) {
			somaticParts.push(`Препарат: ${params.anticoagulantName.trim()}`);
		}
		if (params.selectedRisks.includes("Приём бисфосфонатов") && params.bisphosphonateName.trim()) {
			somaticParts.push(`Препарат: ${params.bisphosphonateName.trim()}`);
		}
		if (params.selectedRisks.includes("Беременность / Лактация")) {
			const labels: Record<string, string> = {
				trimester_1: "1-й триместр",
				trimester_2: "2-й триместр",
				trimester_3: "3-й триместр",
				lactation: "Период лактации",
			};
			somaticParts.push(labels[params.pregnancyTrimester] || "2-й триместр");
		}
		const cleanSomatic = (
			somaticParts.length > 0 ? somaticParts.join(", ") : "Соматически здоров"
		)
			.trim()
			.replace(/\.+$/, "");
		const parts: string[] = [];
		if (effComp.length > 0) parts.push(`Жалобы: ${effComp.join(", ").trim().replace(/\.+$/, "")}.`);
		parts.push(`Соматический статус: ${cleanSomatic}.`);
		if (effHist.length > 0) {
			parts.push(`Стоматологический анамнез: ${effHist.join(", ").trim().replace(/\.+$/, "")}.`);
		}
		if (params.customNotes.trim()) {
			parts.push(`Примечания: ${params.customNotes.trim().replace(/\.+$/, "")}.`);
		}
		fullAnamnesisText = parts.join(" ");
	}

	const comorbiditiesText =
		params.selectedRisks.length > 0
			? hasAllergies
				? `Факторы: ${params.selectedRisks.join(", ")}; Аллергии: ${formattedAllergies}`
				: `Факторы: ${params.selectedRisks.join(", ")}`
			: hasAllergies
				? `Аллергии: ${formattedAllergies}`
				: "Сопутствующие патологии: отсутствуют.";

	if (fullAnamnesisText && params.onAppendAnamnesis) {
		params.onAppendAnamnesis(fullAnamnesisText);
	}
	if (params.onAppendComorbidities) {
		params.onAppendComorbidities(comorbiditiesText);
	}
	params.syncWithPatient(params.currentPayload);

	return {
		formattedAllergies,
		fullAnamnesisText,
		comorbiditiesText,
	};
}

interface UseAnamnesisActionsParams {
	activePatient?: AllergyPatientInput | null | undefined;
	allergies: {
		selectedAllergies: Record<string, string>;
		setSelectedAllergies: (v: Record<string, string>) => void;
	};
	risks: {
		selectedRisks: string[];
		setSelectedRisks: (v: string[]) => void;
		anticoagulantName: string;
		setAnticoagulantName: (v: string) => void;
		bisphosphonateName: string;
		setBisphosphonateName: (v: string) => void;
		pregnancyTrimester: string;
	};
	selectedComplaints: string[];
	setSelectedComplaints: (v: string[]) => void;
	selectedHistory: string[];
	setSelectedHistory: (v: string[]) => void;
	customNotes: string;
	setCustomNotes: (v: string) => void;
	syncWithPatient: (payload: AnamnesisDraftPayload) => void;
	currentPayload: AnamnesisDraftPayload;
	appLogic?: AnamnesisAppLogicContext | null | undefined;
	onAppendAnamnesis?: ((text: string) => void) | undefined;
	onAppendComorbidities?: ((text: string) => void) | undefined;
}

export function useAnamnesisActions(p: UseAnamnesisActionsParams) {
	const handleApplyPhysiologicalNorm = useCallback(() => {
		const res = executeApplyAnamnesisNorm({
			activePatient: p.activePatient,
			selectedAllergies: p.allergies.selectedAllergies,
			existingCustomNotes: p.customNotes,
			setSelectedAllergies: p.allergies.setSelectedAllergies,
			setSelectedRisks: p.risks.setSelectedRisks,
			setAnticoagulantName: p.risks.setAnticoagulantName,
			setBisphosphonateName: p.risks.setBisphosphonateName,
			setSelectedComplaints: p.setSelectedComplaints,
			setSelectedHistory: p.setSelectedHistory,
			setCustomNotes: p.setCustomNotes,
			syncWithPatient: p.syncWithPatient,
			updateVisitNoteField: p.appLogic?.updateVisitNoteField,
			onAppendAnamnesis: p.onAppendAnamnesis,
			onAppendComorbidities: p.onAppendComorbidities,
		});
		showToast(
			res.combinedAllergiesText
				? "Заполнена норма, отмеченные аллергии сохранены"
				: "Применена норма: соматически здоров",
			"success",
			3000,
		);
	}, [p]);

	const applyToDiary = useCallback(() => {
		executeApplyAnamnesisToDiary({
			activePatient: p.activePatient,
			selectedAllergies: p.allergies.selectedAllergies,
			selectedRisks: p.risks.selectedRisks,
			anticoagulantName: p.risks.anticoagulantName,
			bisphosphonateName: p.risks.bisphosphonateName,
			pregnancyTrimester: p.risks.pregnancyTrimester,
			selectedComplaints: p.selectedComplaints,
			selectedHistory: p.selectedHistory,
			customNotes: p.customNotes,
			currentPayload: p.currentPayload,
			syncWithPatient: p.syncWithPatient,
			onAppendAnamnesis: p.onAppendAnamnesis,
			onAppendComorbidities: p.onAppendComorbidities,
		});
		showToast("Клинический анамнез перенесён в дневник приёма и ЭМК", "success", 4000);
	}, [p]);

	return { handleApplyPhysiologicalNorm, applyToDiary };
}
