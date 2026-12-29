/**
 * apps/web/src/components/visit/anamnesisTab/useAnamnesisAutosave.ts
 *
 * Debounced автосохранение черновика анамнеза и синхронизация с ЭМК пациента (Мандаты 8e, 8k).
 */

import { useCallback, useEffect, useRef } from "react";
import { type AnamnesisDraftPayload, saveAnamnesisDraft } from "./anamnesisDraftStorage";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isNegativeAllergyStatement } from "../../../utils/somaticNorm";
import {
	parseSafetyProfileFromText,
	stripAllergyClausesFromChronicText,
} from "../../patients/safetyMath/somaticTextParser";
import type { PatientClinicalSafetyProfile } from "../../patients/safetyMath/types";

export interface SyncAnamnesisParams {
	allergiesMap: Record<string, string>;
	risksList: string[];
	antiName: string;
	bisName: string;
	pregTrim: string;
	historyList: string[];
	complaintsList: string[];
	notesText: string;
}

export interface AllergyPatientInput {
	allergies?: string | readonly string[] | null | undefined;
	notes?: string | null | undefined;
	medicalNotes?: string | null | undefined;
	somaticNotes?: string | null | undefined;
	concomitantDiseases?: string | null | undefined;
	clinicalSafetyProfile?: Partial<PatientClinicalSafetyProfile> | null | undefined;
}

const NOTE_ALLERGY_CLAUSE_RE =
	/(?:аллерги(?:я|и|ческая\s+реакция)?(?:[ \t]+на|[ \t]*[:—–-])[ \t]*|непереносимость(?:[ \t]*[:—–-]|[ \t]+))([^.;!\n]+)/gi;

function extractAllergyTokensFromFreeText(text?: string | null): string[] {
	if (!text || !text.trim()) return [];
	const extracted: string[] = [];
	NOTE_ALLERGY_CLAUSE_RE.lastIndex = 0;
	let match: RegExpExecArray | null = NOTE_ALLERGY_CLAUSE_RE.exec(text);
	while (match !== null) {
		const rawChunk = (match[1] ?? "").replace(/[!?.,;:]+$/g, "").trim();
		if (rawChunk && !isNegativeAllergyStatement(rawChunk)) {
			for (const item of rawChunk.split(/[,;]+/)) {
				const cleanItem = item.replace(/^[.,;:!—–\-\s]+|[.,;:!—–\-\s]+$/g, "").trim();
				if (cleanItem && !isNegativeAllergyStatement(cleanItem)) {
					extracted.push(cleanItem);
				}
			}
		}
		match = NOTE_ALLERGY_CLAUSE_RE.exec(text);
	}
	return extracted;
}

function pushUniqueToken(target: string[], seen: Set<string>, token: string): void {
	const clean = token.replace(/^[.,;:!—–\-\s]+|[.,;:!—–\-\s]+$/g, "").trim();
	if (!clean || isNegativeAllergyStatement(clean)) return;
	const key = clean.toLowerCase();
	if (!seen.has(key)) {
		seen.add(key);
		target.push(clean);
	}
}

function collectProfileAllergyLabels(profile?: Partial<PatientClinicalSafetyProfile> | null): string[] {
	if (!profile) return [];
	const labels: string[] = [];
	if (profile.hasArticaineAllergy) labels.push("Артикаин");
	if (profile.hasLidocaineAllergy) labels.push("Лидокаин");
	if (profile.hasMepivacaineAllergy) labels.push("Мепивакаин");
	if (profile.hasEsterAnestheticsAllergy) labels.push("Новокаин");
	if (profile.hasSulfiteAllergy || profile.hasSulfitesAllergy) labels.push("Сульфиты");
	if (profile.hasPenicillinAllergy) labels.push("Пенициллины");
	if (profile.hasLatexAllergy) labels.push("Латекс");
	if (profile.hasNsaidAllergy) labels.push("НПВП");
	if (profile.hasIodineAllergy) labels.push("Йод");
	if (profile.customAllergyNotes && !isNegativeAllergyStatement(profile.customAllergyNotes)) {
		labels.push(profile.customAllergyNotes.trim());
	}
	return labels;
}

export function extractPatientAllergiesText(
	patient?: AllergyPatientInput | null | undefined,
): string {
	if (!patient) return "";
	const tokens: string[] = [];
	const seen = new Set<string>();

	if (Array.isArray(patient.allergies)) {
		for (const item of patient.allergies) {
			if (typeof item === "string") {
				for (const part of item.split(/[,;\n]+/)) {
					pushUniqueToken(tokens, seen, part);
				}
			}
		}
	} else if (typeof patient.allergies === "string") {
		for (const part of patient.allergies.split(/[,;\n]+/)) {
			pushUniqueToken(tokens, seen, part);
		}
	}

	for (const label of collectProfileAllergyLabels(patient.clinicalSafetyProfile)) {
		pushUniqueToken(tokens, seen, label);
	}

	for (const freeText of [
		patient.notes,
		patient.medicalNotes,
		patient.somaticNotes,
		patient.concomitantDiseases,
	]) {
		for (const found of extractAllergyTokensFromFreeText(freeText)) {
			pushUniqueToken(tokens, seen, found);
		}
	}

	return tokens.join(", ");
}

function formatNormalizedAllergiesList(rawAllergyText: string): string[] {
	if (!rawAllergyText.trim()) return [];
	const result: string[] = [];
	const seen = new Set<string>();

	for (const part of rawAllergyText.split(/[,;\n]+/)) {
		const clean = part.replace(/^[.,;:!—–\-\s]+|[.,;:!—–\-\s]+$/g, "").trim();
		if (!clean || isNegativeAllergyStatement(clean)) continue;
		const parsed = parseSafetyProfileFromText(clean);
		const knownLabels = collectProfileAllergyLabels(parsed);
		if (knownLabels.length > 0) {
			for (const label of knownLabels) {
				pushUniqueToken(result, seen, label);
			}
		} else {
			pushUniqueToken(result, seen, clean);
		}
	}
	return result;
}

export function buildAllergyAwareAnamnesisNorm(
	patient?: AllergyPatientInput | null | undefined,
): string {
	const rawAllergies = extractPatientAllergiesText(patient);
	const allergyLabels = formatNormalizedAllergiesList(rawAllergies);
	const rawSomatic = [patient?.somaticNotes, patient?.concomitantDiseases]
		.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
		.join(". ");
	const cleanSomatic = stripAllergyClausesFromChronicText(rawSomatic);
	const hasMeaningfulSomatic =
		Boolean(cleanSomatic) &&
		!/^(?:соматически\s+здоров|здоров|норма|без\s+особенностей|нет)$/i.test(cleanSomatic ?? "");

	if (allergyLabels.length === 0 && !hasMeaningfulSomatic) {
		return "Соматически здоров. Аллергоанамнез не отягощен. Перенесённые инфекционные заболевания (гепатит B/C, ВИЧ, сифилис) со слов отрицает. Физиологическая норма.";
	}

	const lines: string[] = [];
	if (allergyLabels.length > 0) {
		lines.push(`Аллергологический анамнез: Отягощён (аллергия на: ${allergyLabels.join(", ")}).`);
	} else {
		lines.push("Аллергологический анамнез: Со слов пациента не отягощён.");
	}
	if (hasMeaningfulSomatic && cleanSomatic) {
		lines.push(`Сопутствующие соматические заболевания: ${cleanSomatic.replace(/\.+$/, "")}.`);
	} else {
		lines.push("Соматический статус: В остальном без особенностей.");
	}
	return lines.join("\n");
}

export function formatAnamnesisStrings(
	p: SyncAnamnesisParams,
	existingAllergiesText?: string | null,
) {
	const allergyEntries = Object.entries(p.allergiesMap).map(
		([allergen, reaction]) => `${allergen} (${reaction})`,
	);
	const fallbackAllergies =
		existingAllergiesText && !isNegativeAllergyStatement(existingAllergiesText)
			? existingAllergiesText.trim()
			: "";
	const hasRecordedAllergies = allergyEntries.length > 0 || fallbackAllergies.length > 0;
	const formattedAllergies =
		allergyEntries.length > 0
			? allergyEntries.join(", ")
			: fallbackAllergies || "Аллергоанамнез не уточнён";

	const somaticParts = [...p.risksList];
	if (p.risksList.includes("Приём антикоагулянтов") && p.antiName.trim()) somaticParts.push(`Препарат: ${p.antiName.trim()}`);
	if (p.risksList.includes("Приём бисфосфонатов") && p.bisName.trim()) somaticParts.push(`Препарат: ${p.bisName.trim()}`);
	if (p.risksList.includes("Беременность / Лактация")) {
		const labels: Record<string, string> = { trimester_1: "1-й триместр", trimester_2: "2-й триместр", trimester_3: "3-й триместр", lactation: "Период лактации" };
		somaticParts.push(labels[p.pregTrim] || "2-й триместр");
	}

	const defaultSomatic = hasRecordedAllergies
		? "В остальном соматически без особенностей"
		: "Соматически здоров. Норма";
	const cleanSomatic = (somaticParts.length > 0 ? somaticParts.join(", ") : defaultSomatic).trim().replace(/\.+$/, "");
	const formattedSomatic = cleanSomatic ? `${cleanSomatic}.` : `${defaultSomatic}.`;

	const parts: string[] = [];
	if (p.complaintsList.length > 0) parts.push(`Жалобы: ${p.complaintsList.join(", ").trim().replace(/\.+$/, "")}.`);
	parts.push(`Аллергоанамнез: ${formattedAllergies.trim().replace(/\.+$/, "")}.`);
	parts.push(`Соматический статус: ${cleanSomatic}.`);
	if (p.historyList.length > 0) parts.push(`Стоматологический анамнез: ${p.historyList.join(", ").trim().replace(/\.+$/, "")}.`);
	if (p.notesText.trim()) parts.push(`Примечания: ${p.notesText.trim().replace(/\.+$/, "")}.`);

	return { formattedAllergies, formattedSomatic, fullAnamnesisText: parts.join(" ") };
}

export interface AnamnesisPatientSyncRecord extends AllergyPatientInput {
	id?: string | undefined;
	fullName?: string | undefined;
}

export interface AnamnesisAutosaveContext {
	activePatient?: AnamnesisPatientSyncRecord | null | undefined;
	dashboard?: {
		patients?: AnamnesisPatientSyncRecord[] | undefined;
	} | undefined;
	updateVisitNoteField?: ((field: string, value: string) => void) | undefined;
}

export interface UseAnamnesisAutosaveOptions {
	readonly isDirty?: boolean | undefined;
	readonly allowClearSomatic?: boolean | undefined;
}

const BARE_NORM_SOMATIC_RE =
	/^(?:соматически\s+здоров|здоров|норма|без\s+особенностей|в\s+остальном\s+соматически\s+без\s+особенностей|отсутствуют|нет|не\s+указано)(?:[.,;:\s]+(?:норма|без\s+особенностей|аллергоанамнез\s+не\s+отягощ[её]н))*\.?$/i;

export function isAnamnesisDraftEmpty(payload: AnamnesisDraftPayload): boolean {
	return (
		Object.keys(payload.selectedAllergies).length === 0 &&
		payload.selectedRisks.length === 0 &&
		!payload.anticoagulantName.trim() &&
		!payload.bisphosphonateName.trim() &&
		payload.selectedHistory.length === 0 &&
		payload.selectedComplaints.length === 0 &&
		!payload.customNotes.trim()
	);
}

export function hasNonNormSomaticText(text?: string | null | undefined): boolean {
	if (typeof text !== "string") return false;
	const trimmed = text.trim();
	if (!trimmed) return false;
	return !BARE_NORM_SOMATIC_RE.test(trimmed);
}

export function hasPayloadSomaticData(payload: AnamnesisDraftPayload): boolean {
	return (
		payload.selectedRisks.length > 0 ||
		payload.anticoagulantName.trim().length > 0 ||
		payload.bisphosphonateName.trim().length > 0
	);
}

export function shouldPersistAnamnesisAutosave(params: {
	readonly payload: AnamnesisDraftPayload;
	readonly isDirty?: boolean | undefined;
}): boolean {
	if (params.isDirty === false) return false;
	if (params.isDirty === undefined && isAnamnesisDraftEmpty(params.payload)) {
		return false;
	}
	return true;
}

export function syncAnamnesisPayloadWithPatient(
	payload: AnamnesisDraftPayload,
	appLogic?: AnamnesisAutosaveContext | null | undefined,
	options?: { readonly allowClearSomatic?: boolean | undefined },
): void {
	try {
		const curPat = appLogic?.activePatient;
		const existingAllergiesText = extractPatientAllergiesText(curPat);
		const existingSomaticRaw = [curPat?.somaticNotes, curPat?.concomitantDiseases]
			.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
			.map((v) => v.trim())
			.join(". ");
		const preserveExistingSomatic =
			!options?.allowClearSomatic &&
			!hasPayloadSomaticData(payload) &&
			hasNonNormSomaticText(existingSomaticRaw);

		const { formattedAllergies, formattedSomatic, fullAnamnesisText } = formatAnamnesisStrings(
			{
				allergiesMap: payload.selectedAllergies,
				risksList: payload.selectedRisks,
				antiName: payload.anticoagulantName,
				bisName: payload.bisphosphonateName,
				pregTrim: payload.pregnancyTrimester,
				historyList: payload.selectedHistory,
				complaintsList: payload.selectedComplaints,
				notesText: payload.customNotes,
			},
			existingAllergiesText,
		);

		const effectiveSomatic = preserveExistingSomatic ? existingSomaticRaw : formattedSomatic;
		const rawCurAllergies =
			typeof curPat?.allergies === "string" ? curPat.allergies.trim() : "";
		const preserveUnparsedAllergies =
			!options?.allowClearSomatic &&
			Object.keys(payload.selectedAllergies).length === 0 &&
			!existingAllergiesText &&
			rawCurAllergies.length > 0 &&
			!isNegativeAllergyStatement(rawCurAllergies);
		const effectiveAllergies = preserveUnparsedAllergies ? rawCurAllergies : formattedAllergies;

		const effectiveFullAnamnesis = preserveExistingSomatic
			? fullAnamnesisText.replace(
					`Соматический статус: ${formattedSomatic}`,
					`Соматический статус: ${effectiveSomatic.replace(/\.+$/, "")}.`,
				)
			: fullAnamnesisText;

		if (curPat) {
			if (!preserveUnparsedAllergies) {
				curPat.allergies = effectiveAllergies;
			}
			if (!preserveExistingSomatic) {
				curPat.somaticNotes = effectiveSomatic;
			}
			const allPatients = appLogic?.dashboard?.patients;
			if (Array.isArray(allPatients)) {
				const match = allPatients.find((p) => p && p.id === curPat.id);
				if (match) {
					if (!preserveUnparsedAllergies) {
						match.allergies = effectiveAllergies;
					}
					if (!preserveExistingSomatic) {
						match.somaticNotes = effectiveSomatic;
					}
				}
			}
		}

		if (appLogic?.updateVisitNoteField) {
			appLogic.updateVisitNoteField("anamnesis", effectiveFullAnamnesis);
			if (payload.selectedComplaints.length > 0) {
				appLogic.updateVisitNoteField("complaint", payload.selectedComplaints.join(", "));
			}
		}
	} catch (err) {
		clientLogger.warn("[useAnamnesisAutosave] Failed to sync anamnesis with patient", err);
	}
}

export function useAnamnesisAutosave(
	storageKey: string,
	currentPayload: AnamnesisDraftPayload,
	appLogic?: AnamnesisAutosaveContext | null | undefined,
	options?: UseAnamnesisAutosaveOptions,
) {
	const isDirty = options?.isDirty;
	const allowClearSomatic = options?.allowClearSomatic;
	const stateRef = useRef({
		storageKey,
		payload: currentPayload,
		isDirty,
	});
	stateRef.current = {
		storageKey,
		payload: currentPayload,
		isDirty,
	};

	const syncWithPatient = useCallback(
		(payload: AnamnesisDraftPayload) => {
			syncAnamnesisPayloadWithPatient(payload, appLogic, {
				allowClearSomatic,
			});
		},
		[appLogic, allowClearSomatic],
	);

	useEffect(() => {
		if (!shouldPersistAnamnesisAutosave({ payload: currentPayload, isDirty })) {
			return;
		}
		const timer = setTimeout(() => {
			saveAnamnesisDraft(storageKey, currentPayload);
			syncWithPatient(currentPayload);
		}, 300);
		return () => clearTimeout(timer);
	}, [storageKey, currentPayload, isDirty, syncWithPatient]);

	useEffect(() => {
		return () => {
			const snap = stateRef.current;
			if (
				snap.storageKey === storageKey &&
				shouldPersistAnamnesisAutosave({ payload: snap.payload, isDirty: snap.isDirty })
			) {
				saveAnamnesisDraft(storageKey, snap.payload);
			}
		};
	}, [storageKey]);

	return { syncWithPatient };
}
