import type { Dashboard, Patient, PatientInsight } from "@dental/shared";

function readItemPatientId(item: unknown): string | null {
	if (!item || typeof item !== "object") return null;
	if ("patientId" in item && typeof item.patientId === "string" && item.patientId.trim().length > 0) {
		return item.patientId;
	}
	return null;
}

function isUsableDocument(doc: unknown): boolean {
	if (!doc || typeof doc !== "object") return true;
	if ("status" in doc && doc.status === "voided") return false;
	return true;
}

function filterListByPatientId(
	items: readonly unknown[] | null | undefined,
	patientId: string,
	samePatientAsSource: boolean,
): readonly unknown[] {
	if (!items || items.length === 0) return [];
	return items.filter((item) => {
		const itemPatientId = readItemPatientId(item);
		if (itemPatientId !== null) {
			return itemPatientId === patientId;
		}
		return samePatientAsSource;
	});
}

export interface ResolvePatientCockpitScopeParams {
	readonly cockpitPatient: Patient | null | undefined;
	readonly activePatient: Patient | null | undefined;
	readonly activePatientInsight: PatientInsight | null | undefined;
	readonly dashboard: Dashboard | null | undefined;
	readonly activeCommunicationTasks: readonly unknown[] | null | undefined;
	readonly activeImagingStudies: readonly unknown[] | null | undefined;
	readonly activeUsableDocuments: readonly unknown[] | null | undefined;
}

export interface ResolvedPatientCockpitScope {
	readonly cockpitPatientInsight: PatientInsight | null;
	readonly cockpitCommunicationTasks: readonly unknown[];
	readonly cockpitImagingStudies: readonly unknown[];
	readonly cockpitUsableDocuments: readonly unknown[];
}

/**
 * Strictly scopes PatientCockpit insight, communication tasks, imaging studies,
 * and usable documents to `cockpitPatient.id` so a mismatch between activeVisitPatient
 * and selected activePatient NEVER leaks another patient's PHI (152-FZ).
 */
export function resolvePatientCockpitScope({
	cockpitPatient,
	activePatient,
	activePatientInsight,
	dashboard,
	activeCommunicationTasks,
	activeImagingStudies,
	activeUsableDocuments,
}: ResolvePatientCockpitScopeParams): ResolvedPatientCockpitScope {
	if (!cockpitPatient) {
		return {
			cockpitPatientInsight: null,
			cockpitCommunicationTasks: [],
			cockpitImagingStudies: [],
			cockpitUsableDocuments: [],
		};
	}

	const targetPatientId = cockpitPatient.id;
	const samePatientAsActive = activePatient?.id === targetPatientId;

	const cockpitPatientInsight =
		activePatientInsight && activePatientInsight.patientId === targetPatientId
			? activePatientInsight
			: (dashboard?.patientInsights?.find((ins) => ins.patientId === targetPatientId) ?? null);

	const cockpitCommunicationTasks = samePatientAsActive
		? filterListByPatientId(activeCommunicationTasks, targetPatientId, true)
		: (dashboard?.communicationTasks ?? []).filter((task) => task.patientId === targetPatientId);

	const cockpitImagingStudies = samePatientAsActive
		? filterListByPatientId(activeImagingStudies, targetPatientId, true)
		: (dashboard?.imagingStudies ?? []).filter((study) => study.patientId === targetPatientId);

	const activeVisitId = dashboard?.activeVisit?.patientId === targetPatientId ? dashboard.activeVisit.id : null;
	const cockpitUsableDocuments = samePatientAsActive
		? filterListByPatientId(activeUsableDocuments, targetPatientId, true).filter(isUsableDocument)
		: (dashboard?.documents ?? []).filter(
				(doc) =>
					doc.patientId === targetPatientId &&
					doc.status !== "voided" &&
					(activeVisitId === null || doc.visitId === null || doc.visitId === activeVisitId),
			);

	return {
		cockpitPatientInsight,
		cockpitCommunicationTasks,
		cockpitImagingStudies,
		cockpitUsableDocuments,
	};
}
