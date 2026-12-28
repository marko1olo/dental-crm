/**
 * resolveSurgeryPatient.ts — Честное разрешение ID пациента для амбулаторной хирургии (DENTE CRM).
 * Ликвидация фейковых UUID и муляжей: опора на активный контекст врача (Мандаты 8e, 8n).
 */

import { isValidUuid } from "@dental/shared";
import { useAppStore } from "../../store/appStore";

export const isUuid = (val: string | null | undefined): val is string =>
	typeof val === "string" && val.trim() === val && isValidUuid(val);

export async function resolveEffectiveSurgeryPatientId(
	patientId?: string,
	patientName?: string
): Promise<string | null> {
	if (isUuid(patientId)) return patientId;

	const store = useAppStore.getState();
	if (isUuid(store.activePatientId)) return store.activePatientId;

	const activeVisitPat = store.dashboard?.activeVisit?.patientId;
	if (isUuid(activeVisitPat)) return activeVisitPat;

	const pts = store.dashboard?.patients || [];
	const byMatch = pts.find((p) => (isUuid(p.id) && p.id === patientId) || (Boolean(patientName) && p.fullName === patientName));
	if (byMatch && isUuid(byMatch.id)) return byMatch.id;

	return null;
}
