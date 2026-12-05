import { useCallback, useEffect, useMemo, useState } from "react";
import { isPlainRecord, readApiErrorMessage, unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";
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
		let cancelled = false;
		const controller = new AbortController();

		async function loadRelationships() {
			try {
				const res = await fetch(`/api/patients/${patientId}/relationships`, {
					headers: denteClinicalReadHeaders(),
					signal: controller.signal,
				});
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(res, "Не удалось загрузить семейные связи");
					clientLogger.warn("[usePatientRepresentativesLogic] HTTP error loading relationships", {
						status: res.status,
						patientId,
						errMsg,
					});
					if (!cancelled) setLoadError(errMsg);
					return;
				}
				const rawJson: unknown = await res.json();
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
				clientLogger.warn("[usePatientRepresentativesLogic] Network error loading relationships", err, {
					module: "PatientRepresentatives",
				});
				if (!cancelled) {
					setLoadError("Ошибка сети при загрузке семейных связей");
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
