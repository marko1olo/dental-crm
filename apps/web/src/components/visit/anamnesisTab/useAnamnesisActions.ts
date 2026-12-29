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
import type { PregnancyTrimester } from "./types";

export interface AnamnesisAppLogicContext {
	updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
}

export interface ExecuteApplyAnamnesisNormParams {
	activePatient?: AllergyPatientInput | null | undefined;
	selectedAllergies: Record<string, string>;
	existingRisks?: readonly string[] | undefined;
	existingAnticoagulantName?: string | undefined;
	existingBisphosphonateName?: string | undefined;
	existingPregnancyTrimester?: PregnancyTrimester | undefined;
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
	preservedRisks: string[];
	preservedAnticoagulantName: string;
	preservedBisphosphonateName: string;
	preservedSomaticText: string;
	anamnesisText: string;
	comorbiditiesText: string;
	notesText: string;
}

const PREGNANCY_TRIMESTER_LABELS: Readonly<Record<string, string>> = {
	trimester_1: "1-й триместр",
	trimester_2: "2-й триместр",
	trimester_3: "3-й триместр",
	lactation: "Период лактации",
};

function dedupeTrimmedList(items: readonly string[]): string[] {
	const result: string[] = [];
	const seen = new Set<string>();
	for (const raw of items) {
		const trimmed = raw.trim();
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(trimmed);
	}
	return result;
}

function buildSomaticRiskParts(
	risks: readonly string[],
	anticoagulantName: string,
	bisphosphonateName: string,
	pregnancyTrimester: string,
): string[] {
	const parts = [...risks];
	const cleanAnti = anticoagulantName.trim();
	const cleanBis = bisphosphonateName.trim();
	const hasAntiRisk = risks.some((r) => r.toLowerCase().includes("антикоагулянт"));
	const hasBisRisk = risks.some((r) => r.toLowerCase().includes("бисфосфонат"));
	const hasPregRisk = risks.some(
		(r) => r.toLowerCase().includes("беременность") || r.toLowerCase().includes("лактац"),
	);

	if (cleanAnti) {
		parts.push(
			hasAntiRisk
				? `Препарат: ${cleanAnti}`
				: `Приём антикоагулянтов (препарат: ${cleanAnti})`,
		);
	}
	if (cleanBis) {
		parts.push(
			hasBisRisk
				? `Препарат: ${cleanBis}`
				: `Приём бисфосфонатов (препарат: ${cleanBis})`,
		);
	}
	if (hasPregRisk) {
		parts.push(PREGNANCY_TRIMESTER_LABELS[pregnancyTrimester] ?? "2-й триместр");
	}
	return parts;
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
	const preservedRisks = dedupeTrimmedList(params.existingRisks ?? []);
	const preservedAnticoagulantName = params.existingAnticoagulantName?.trim() ?? "";
	const preservedBisphosphonateName = params.existingBisphosphonateName?.trim() ?? "";
	const preservedPregnancyTrimester: PregnancyTrimester =
		params.existingPregnancyTrimester ?? "trimester_2";
	const preservedSomaticParts = buildSomaticRiskParts(
		preservedRisks,
		preservedAnticoagulantName,
		preservedBisphosphonateName,
		preservedPregnancyTrimester,
	);
	const preservedSomaticText = preservedSomaticParts.join(", ");
	const hasSomaticRisks = preservedSomaticParts.length > 0;
	const existingNotesTrimmed = params.existingCustomNotes?.trim() ?? "";

	const anamnesisText =
		hasAllergies && hasSomaticRisks
			? `Соматические особенности: ${preservedSomaticText}. Аллергологический анамнез: отягощён (${combinedAllergiesText}). В остальном соматически без особенностей.`
			: hasAllergies
				? `Аллергологический анамнез: отягощён (${combinedAllergiesText}). В остальном соматически без особенностей.`
				: hasSomaticRisks
					? `Соматические особенности: ${preservedSomaticText}. Аллергоанамнез не отягощен. В остальном соматически без особенностей.`
					: PHYSIOLOGICAL_NORM.anamnesisText;
	const comorbiditiesText =
		hasAllergies && hasSomaticRisks
			? `Факторы: ${preservedSomaticText}; Аллергии: ${combinedAllergiesText}. В остальном сопутствующие патологии: отсутствуют.`
			: hasAllergies
				? `Аллергии: ${combinedAllergiesText}. В остальном сопутствующие патологии: отсутствуют.`
				: hasSomaticRisks
					? `Факторы: ${preservedSomaticText}. В остальном сопутствующие патологии: отсутствуют.`
					: PHYSIOLOGICAL_NORM.comorbiditiesText;
	const notesText = existingNotesTrimmed
		? existingNotesTrimmed
		: hasAllergies && hasSomaticRisks
			? `Соматические особенности: ${preservedSomaticText}. Аллергии: ${combinedAllergiesText}.`
			: hasAllergies
				? `Аллергии: ${combinedAllergiesText}. В остальном соматически без особенностей.`
				: hasSomaticRisks
					? `Соматические особенности: ${preservedSomaticText}.`
					: PHYSIOLOGICAL_NORM.notes;

	params.setSelectedAllergies(preservedAllergies);
	params.setSelectedRisks(preservedRisks);
	params.setAnticoagulantName(preservedAnticoagulantName);
	params.setBisphosphonateName(preservedBisphosphonateName);
	params.setSelectedComplaints([...PHYSIOLOGICAL_NORM.complaintsList]);
	params.setSelectedHistory([...PHYSIOLOGICAL_NORM.historyList]);
	params.setCustomNotes(notesText);

	params.onAppendAnamnesis?.(anamnesisText);
	params.onAppendComorbidities?.(comorbiditiesText);

	params.syncWithPatient({
		selectedAllergies: preservedAllergies,
		selectedRisks: preservedRisks,
		anticoagulantName: preservedAnticoagulantName,
		bisphosphonateName: preservedBisphosphonateName,
		pregnancyTrimester: preservedPregnancyTrimester,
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
		preservedRisks,
		preservedAnticoagulantName,
		preservedBisphosphonateName,
		preservedSomaticText,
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

	const somaticParts = buildSomaticRiskParts(
		params.selectedRisks,
		params.anticoagulantName,
		params.bisphosphonateName,
		params.pregnancyTrimester,
	);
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
		somaticParts.length > 0
			? hasAllergies
				? `Факторы: ${somaticParts.join(", ")}; Аллергии: ${formattedAllergies}`
				: `Факторы: ${somaticParts.join(", ")}`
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
		pregnancyTrimester: PregnancyTrimester;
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
			existingRisks: p.risks.selectedRisks,
			existingAnticoagulantName: p.risks.anticoagulantName,
			existingBisphosphonateName: p.risks.bisphosphonateName,
			existingPregnancyTrimester: p.risks.pregnancyTrimester,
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
		const hasPreservedAllergies = res.combinedAllergiesText.length > 0;
		const hasPreservedRisks = res.preservedSomaticText.length > 0;
		showToast(
			hasPreservedAllergies && hasPreservedRisks
				? "Заполнена норма, отмеченные особенности и аллергии сохранены"
				: hasPreservedAllergies
					? "Заполнена норма, отмеченные аллергии сохранены"
					: hasPreservedRisks
						? "Заполнена норма, соматические особенности сохранены"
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
