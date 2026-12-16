import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord } from "../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../lib/denteRequestHeaders";
import { clientLogger } from "../services/logging/clientLogger";
import type { DoctorPreferences } from "../store/doctorPreferencesStore";

/**
 * Fetches doctor clinical preferences from PostgreSQL (127.0.0.1:5432).
 */
export async function fetchDoctorPreferencesFromApi(): Promise<Partial<DoctorPreferences> | null> {
	try {
		const res = await fetch("/api/settings/doctor-preferences", {
			headers: denteClinicalReadHeaders(),
		});
		if (!res.ok) return null;
		const data: unknown = await res.json();
		if (!isPlainRecord(data)) return null;
		const prefs = data.preferences;
		if (!isPlainRecord(prefs)) return null;
		const parsed: Partial<DoctorPreferences> = {};
		if (
			prefs.defaultVisitDuration === 15 ||
			prefs.defaultVisitDuration === 30 ||
			prefs.defaultVisitDuration === 45 ||
			prefs.defaultVisitDuration === 60 ||
			prefs.defaultVisitDuration === 90 ||
			prefs.defaultVisitDuration === 120
		) {
			parsed.defaultVisitDuration = prefs.defaultVisitDuration;
		}
		if (
			prefs.specialty === "therapist" ||
			prefs.specialty === "surgeon" ||
			prefs.specialty === "orthopedist" ||
			prefs.specialty === "orthodontist" ||
			prefs.specialty === "periodontist" ||
			prefs.specialty === "pediatric" ||
			prefs.specialty === "universal"
		) {
			parsed.specialty = prefs.specialty;
		}
		if (typeof prefs.enableSlotEndSound === "boolean") {
			parsed.enableSlotEndSound = prefs.enableSlotEndSound;
		}
		if (typeof prefs.enableOnlineBookingSound === "boolean") {
			parsed.enableOnlineBookingSound = prefs.enableOnlineBookingSound;
		}
		if (typeof prefs.autoMkb10 === "boolean") {
			parsed.autoMkb10 = prefs.autoMkb10;
		}
		if (typeof prefs.somaticWarnings === "boolean") {
			parsed.somaticWarnings = prefs.somaticWarnings;
		}
		if (typeof prefs.instantPhotoProtocol === "boolean") {
			parsed.instantPhotoProtocol = prefs.instantPhotoProtocol;
		}
		if (typeof prefs.voiceDictationActive === "boolean") {
			parsed.voiceDictationActive = prefs.voiceDictationActive;
		}
		if (typeof prefs.autoStampEmkOnClose === "boolean") {
			parsed.autoStampEmkOnClose = prefs.autoStampEmkOnClose;
		}
		if (typeof prefs.signatureTitle === "string") {
			parsed.signatureTitle = prefs.signatureTitle;
		}
		if (
			prefs.digitalSignatureMode === "ukep" ||
			prefs.digitalSignatureMode === "simple" ||
			prefs.digitalSignatureMode === "facsimile"
		) {
			parsed.digitalSignatureMode = prefs.digitalSignatureMode;
		}
		if (
			prefs.odontogramNotation === "fdi" ||
			prefs.odontogramNotation === "universal" ||
			prefs.odontogramNotation === "palmer"
		) {
			parsed.odontogramNotation = prefs.odontogramNotation;
		}
		if (
			prefs.defaultDentition === "adult" ||
			prefs.defaultDentition === "pediatric" ||
			prefs.defaultDentition === "mixed"
		) {
			parsed.defaultDentition = prefs.defaultDentition;
		}
		if (Array.isArray(prefs.quickProtocolIds)) {
			parsed.quickProtocolIds = prefs.quickProtocolIds.filter(
				(item): item is string => typeof item === "string",
			);
		}
		if (Array.isArray(prefs.favoriteMedicationIds)) {
			parsed.favoriteMedicationIds = prefs.favoriteMedicationIds.filter(
				(item): item is string => typeof item === "string",
			);
		}
		if (typeof prefs.favoriteImplantSystem === "string") {
			parsed.favoriteImplantSystem = prefs.favoriteImplantSystem;
		}
		if (typeof prefs.favoriteBoneMaterial === "string") {
			parsed.favoriteBoneMaterial = prefs.favoriteBoneMaterial;
		}
		if (typeof prefs.favoriteEndoFile === "string") {
			parsed.favoriteEndoFile = prefs.favoriteEndoFile;
		}
		if (typeof prefs.favoriteEndoSealer === "string") {
			parsed.favoriteEndoSealer = prefs.favoriteEndoSealer;
		}
		if (typeof prefs.favoriteBracketSystem === "string") {
			parsed.favoriteBracketSystem = prefs.favoriteBracketSystem;
		}
		if (typeof prefs.favoriteProsthoImpression === "string") {
			parsed.favoriteProsthoImpression = prefs.favoriteProsthoImpression;
		}
		if (typeof prefs.favoriteProsthoCement === "string") {
			parsed.favoriteProsthoCement = prefs.favoriteProsthoCement;
		}
		return parsed;
	} catch (err: unknown) {
		clientLogger.warn("[doctorPreferencesApi] Failed to fetch doctor preferences", err);
		return null;
	}
}

/**
 * Persists doctor clinical preferences directly to PostgreSQL (127.0.0.1:5432).
 */
export async function saveDoctorPreferencesToApi(
	preferences: DoctorPreferences,
	specialty?: string,
): Promise<boolean> {
	try {
		const res = await fetch("/api/settings/doctor-preferences", {
			method: "PUT",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				preferences,
				specialty: specialty || preferences.specialty,
			}),
		});
		if (!res.ok) {
			// Мандат 8zr: отказ сервера не схлопывается в молчаливый false —
			// код ответа уходит в лог для поддержки.
			clientLogger.warn(
				`[doctorPreferencesApi] Сервер отклонил сохранение предпочтений врача (HTTP ${res.status})`,
			);
			return false;
		}
		return true;
	} catch (err: unknown) {
		clientLogger.warn("[doctorPreferencesApi] Failed to save doctor preferences", err);
		return false;
	}
}
