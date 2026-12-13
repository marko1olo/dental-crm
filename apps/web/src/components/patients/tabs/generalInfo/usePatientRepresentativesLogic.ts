import { useCallback, useEffect, useMemo, useState } from "react";
import { isPlainRecord, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { fetchPatientRelationshipsRawApi } from "../../../../services/patientsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { REPRESENTATIVE_RELATIONSHIP_CATALOG } from "./constants";
import type { PatientGeneralInfo } from "./types";

export interface FamilyRelationshipItem {
	id: string;
	relatedPatientName: string;
	relationshipLabelRu?: string;
	relatedPatientPhone?: string;
	documentProofNumber?: string;
}

export function parseFamilyRelationshipsPayload(raw: unknown): FamilyRelationshipItem[] | null {
	const unwrapped = unwrapApiEnvelope(raw);
	if (!isPlainRecord(unwrapped) || !Array.isArray(unwrapped.relationships)) {
		return null;
	}
	const items: FamilyRelationshipItem[] = [];
	for (const entry of unwrapped.relationships) {
		if (!isPlainRecord(entry)) continue;
		if (typeof entry.id !== "string" || typeof entry.relatedPatientName !== "string") continue;
		items.push({
			id: entry.id,
			relatedPatientName: entry.relatedPatientName,
			...(typeof entry.relationshipLabelRu === "string"
				? { relationshipLabelRu: entry.relationshipLabelRu }
				: {}),
			...(typeof entry.relatedPatientPhone === "string"
				? { relatedPatientPhone: entry.relatedPatientPhone }
				: {}),
			...(typeof entry.documentProofNumber === "string"
				? { documentProofNumber: entry.documentProofNumber }
				: {}),
		});
	}
	return items;
}

export function usePatientRepresentativesLogic(patient?: PatientGeneralInfo | null) {
	const [familyRelationships, setFamilyRelationships] = useState<FamilyRelationshipItem[]>([]);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [reloadNonce, setReloadNonce] = useState(0);

	const retryLoad = useCallback(() => {
		setReloadNonce((n) => n + 1);
	}, []);

	useEffect(() => {
		const patientId = patient?.id;
		if (!patientId) {
			setFamilyRelationships([]);
			setLoadError(null);
			return;
		}
		const activePatientId: string = patientId;
		let cancelled = false;
		const controller = new AbortController();

		async function loadRelationships() {
			try {
				const rawJson = await fetchPatientRelationshipsRawApi(activePatientId, {
					signal: controller.signal,
				});
				const parsed = parseFamilyRelationshipsPayload(rawJson);
				if (!cancelled) {
					if (parsed) {
						setFamilyRelationships(parsed);
						setLoadError(null);
					} else {
						setLoadError("Некорректный формат списка семейных связей");
					}
				}
			} catch (err: unknown) {
				if (err instanceof Error && err.name === "AbortError") return;
				clientLogger.warn("[usePatientRepresentativesLogic] Error loading relationships", err, {
					module: "PatientRepresentatives",
				});
				if (!cancelled) {
					setLoadError(err instanceof Error ? err.message : "Ошибка сети при загрузке семейных связей");
				}
			}
		}

		void loadRelationships();
		return () => {
			cancelled = true;
			controller.abort();
		};
	}, [patient?.id, reloadNonce]);

	const isMinorChild = useMemo(() => {
		if (!patient?.birthDate) return false;
		const birth = new Date(patient.birthDate);
		if (Number.isNaN(birth.getTime())) return false;
		const today = new Date();
		let age = today.getFullYear() - birth.getFullYear();
		const m = today.getMonth() - birth.getMonth();
		if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
			age--;
		}
		return age < 15;
	}, [patient?.birthDate]);

	const selectedRep = useMemo(() => {
		if (!patient?.representativeType) return null;
		return (
			REPRESENTATIVE_RELATIONSHIP_CATALOG.find(
				(r) => r.nameRu === patient.representativeType || r.code === patient.representativeType,
			) ?? null
		);
	}, [patient?.representativeType]);

	return {
		familyRelationships,
		isMinorChild,
		selectedRep,
		loadError,
		retryLoad,
	};
}
