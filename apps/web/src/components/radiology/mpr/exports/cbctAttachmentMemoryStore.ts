/**
 * Bounded in-memory transient registry for CBCT/Endo slice previews and pending lab drafts.
 * Prevents writing multi-megabyte `data:image/*` base64 payloads into 5 MB localStorage
 * (`QuotaExceededError` + cross-session PHI leak under 152-FZ).
 */

import type { DentalLabOrderData } from "../../../lab/labMath";

export interface CbctPlanAttachmentRecord {
	readonly id: string;
	readonly patientId: string;
	readonly toothNumber: number;
	readonly title: string;
	readonly sliceUrl: string | null;
	readonly capturedAt: string;
	readonly implantInfo?: string | undefined;
	readonly endoInfo?: string | undefined;
}

export interface CbctEmrAttachmentRecord {
	readonly id: string;
	readonly patientId: string;
	readonly patientName: string;
	readonly title: string;
	readonly kind: "cbct";
	readonly toothCode: string;
	readonly teethFdi: readonly string[];
	readonly previewUrl: string | null;
	readonly viewerUrl: string | null;
	readonly capturedAt: string;
	readonly effectiveDoseMicrosv: number;
	readonly status: string;
	readonly notes: string;
}

const MAX_PATIENTS_CACHED = 24;
const MAX_ATTACHMENTS_PER_PATIENT = 12;

const planAttachmentsByPatient = new Map<string, CbctPlanAttachmentRecord[]>();
const emrAttachmentsByPatient = new Map<string, CbctEmrAttachmentRecord[]>();
let pendingLabOrderDraft: DentalLabOrderData | null = null;

function appendBounded<T>(
	map: Map<string, T[]>,
	patientId: string,
	record: T,
): void {
	const existing = map.get(patientId) ?? [];
	const next = [...existing, record].slice(-MAX_ATTACHMENTS_PER_PATIENT);
	if (map.has(patientId)) {
		map.delete(patientId);
	} else if (map.size >= MAX_PATIENTS_CACHED) {
		const oldest = map.keys().next().value;
		if (oldest !== undefined) map.delete(oldest);
	}
	map.set(patientId, next);
}

export function isBase64DataImageUrl(value: string | null | undefined): boolean {
	return typeof value === "string" && /^\s*data:image\//i.test(value);
}

export function stripBase64DataImageUrl(value: string | null | undefined): string | null {
	if (!value) return null;
	return isBase64DataImageUrl(value) ? null : value;
}

export function normalizeCbctPatientId(patientId: string | null | undefined): string {
	const trimmed = typeof patientId === "string" ? patientId.trim() : "";
	if (!trimmed || trimmed === "cbct-patient") return "";
	return trimmed;
}

export function rememberCbctPlanAttachment(
	patientId: string,
	attachment: CbctPlanAttachmentRecord,
): void {
	const cleanId = normalizeCbctPatientId(patientId);
	if (!cleanId) return;
	appendBounded(planAttachmentsByPatient, cleanId, attachment);
}

export function getCbctPlanAttachments(
	patientId: string,
): readonly CbctPlanAttachmentRecord[] {
	const cleanId = normalizeCbctPatientId(patientId);
	if (!cleanId) return [];
	return planAttachmentsByPatient.get(cleanId) ?? [];
}

export function rememberCbctEmrAttachment(
	patientId: string,
	attachment: CbctEmrAttachmentRecord,
): void {
	const cleanId = normalizeCbctPatientId(patientId);
	if (!cleanId) return;
	appendBounded(emrAttachmentsByPatient, cleanId, attachment);
}

export function getCbctEmrAttachments(
	patientId: string,
): readonly CbctEmrAttachmentRecord[] {
	const cleanId = normalizeCbctPatientId(patientId);
	if (!cleanId) return [];
	return emrAttachmentsByPatient.get(cleanId) ?? [];
}

export function rememberPendingLabOrderDraft(draft: DentalLabOrderData): void {
	pendingLabOrderDraft = draft;
}

export function getPendingLabOrderDraft(): DentalLabOrderData | null {
	return pendingLabOrderDraft;
}

export function consumePendingLabOrderDraft(): DentalLabOrderData | null {
	const draft = pendingLabOrderDraft;
	pendingLabOrderDraft = null;
	return draft;
}

export function clearCbctAttachmentMemoryStore(): void {
	planAttachmentsByPatient.clear();
	emrAttachmentsByPatient.clear();
	pendingLabOrderDraft = null;
}
