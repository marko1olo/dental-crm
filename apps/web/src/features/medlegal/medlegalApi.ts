import {
	formatShortEntityCode,
	generateUuidV7,
	type DisputeBasisCode,
	type DisputeDomainId,
	type PublicReviewPlatform,
} from "@dental/shared";
import { getApiCacheScope } from "../../lib/apiCache/index";
import { parseJsonEnvelope, readApiErrorMessage } from "../../lib/apiResponseHandler";
import { onClinicEvent } from "../../lib/clinicEventBus";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
	extractStaffTokenClaims,
} from "../../lib/denteRequestHeaders";
import { readDenteClinicToken, readDenteStaffToken } from "../../lib/safeLocalStorage";
import { createClinicDocument } from "../../services/documentsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { MemoryLruCache } from "../../utils/lowSpecHdd/lruCache";
import {
	clinicalEvidenceEvaluationSchema,
	dailyEvidenceDigestSchema,
	diaryRevisionsResponseSchema,
	dmsPreflightResponseSchema,
	dmsRegistriesListResponseSchema,
	egiszBatchSignResponseSchema,
	egiszSlaMonitorResponseSchema,
	emkCopyRequestsListResponseSchema,
	emkCopyRequestSingleResponseSchema,
	freezeDocumentResponseSchema,
	judicialDossierBuildResponseSchema,
	judicialDossiersListResponseSchema,
	mdlpBatchRouteResponseSchema,
	medicalExtractIssueResponseSchema,
	orthoCoursesListResponseSchema,
	orthoHandoverActCreateResponseSchema,
	orthoHandoverActsListResponseSchema,
	patientPaymentsListResponseSchema,
	pdnComplianceOverviewSchema,
	pdnDestructionActSingleResponseSchema,
	pdnGenerateLnaResponseSchema,
	pdnIncidentSingleResponseSchema,
	pepAgreementResponseSchema,
	publicReviewReplyResponseSchema,
	reclamationActionResponseSchema,
	signingPacketResponseSchema,
	taxBatchPrepareResponseSchema,
	taxCorrectionResponseSchema,
	taxDeductionsListResponseSchema,
	vkkAuditSingleResponseSchema,
	vkkAuditsListResponseSchema,
	vkkProtocolGenerateResponseSchema,
	warrantyClaimCreateResponseSchema,
	warrantyClaimsListResponseSchema,
	warrantyCertificatesListResponseSchema,
	warrantyCycleMutationResponseSchema,
	warrantyCyclesListResponseSchema,
	type ClinicalEvidenceEvaluation,
	type DailyEvidenceDigest,
	type DiaryRevisionItem,
	type DmsPreflightResponse,
	type DmsRegistrySummary,
	type EgiszSlaMonitorResponse,
	type EmkCopyRequestRecord,
	type FreezeDocumentResponse,
	type JudicialDossierBuildResponse,
	type JudicialDossierRecord,
	type MdlpBatchRouteResponse,
	type MedicalExtractIssueResponse,
	type OrthoCourseRow,
	type OrthoHandoverAct,
	type PatientPaymentSummary,
	type PdnComplianceOverview,
	type PdnDestructionActRecord,
	type PdnIncidentRecord,
	type PepAgreementRecord,
	type PublicReviewReplyResponse,
	type ReclamationActionResponse,
	type SigningPacketResponse,
	type TaxBatchPrepareResponse,
	type TaxDeductionSubmissionRecord,
	type VkkProtocolGenerateResponse,
	type VkkQualityAuditRecord,
	type WarrantyCertificateSummary,
	type WarrantyClaimRecord,
	type WarrantyCyclesListResponse,
} from "./medlegalSchemas";

const BLOB_REVOKE_DELAY_MS = 60_000;

function scheduleObjectUrlRevoke(url: string): void {
	if (typeof setTimeout === "function") {
		const timer = setTimeout(() => {
			URL.revokeObjectURL(url);
		}, BLOB_REVOKE_DELAY_MS);
		if (
			typeof timer === "object" &&
			timer !== null &&
			"unref" in timer &&
			typeof timer.unref === "function"
		) {
			timer.unref();
		}
		return;
	}
	URL.revokeObjectURL(url);
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	let downloadInitiated = false;
	try {
		const link = document.createElement("a");
		link.href = url;
		link.download = filename;
		link.rel = "noopener noreferrer";
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		downloadInitiated = true;
	} finally {
		if (downloadInitiated) {
			scheduleObjectUrlRevoke(url);
		} else {
			URL.revokeObjectURL(url);
		}
	}
}

interface SchemaIssueLike {
	readonly message: string;
	readonly path?: ReadonlyArray<string | number>;
	readonly code?: string;
}

interface SafeParseSchemaLike<T> {
	safeParse: (
		v: unknown,
	) =>
		| { success: true; data: T }
		| { success: false; error: { issues: ReadonlyArray<SchemaIssueLike> } };
}

async function parseEnvelopeWithIssueLog<T>(
	url: string,
	res: Response,
	schema: SafeParseSchemaLike<T>,
	fallbackMessage: string,
): Promise<T> {
	const collectedIssues: SchemaIssueLike[] = [];
	const validator = {
		safeParse: (raw: unknown) => {
			const parsed = schema.safeParse(raw);
			if (!parsed.success) {
				for (const issue of parsed.error.issues) {
					collectedIssues.push({
						message: issue.message,
						...(issue.path !== undefined ? { path: issue.path } : {}),
						...(issue.code !== undefined ? { code: issue.code } : {}),
					});
				}
			}
			return parsed;
		},
	};
	try {
		return await parseJsonEnvelope<T>(res, validator, fallbackMessage);
	} catch (err) {
		if (collectedIssues.length > 0) {
			clientLogger.warn(
				"[medlegalApi] Ответ сервера не соответствует ожидаемой схеме",
				{ url, issues: collectedIssues },
				{ module: "MedLegal" },
			);
		}
		throw err;
	}
}

async function fetchAndParse<T>(
	url: string,
	init: RequestInit,
	schema: SafeParseSchemaLike<T>,
	fallbackMessage: string,
): Promise<T> {
	const res = await fetch(url, init);
	if (!res.ok) {
		throw new Error(await readApiErrorMessage(res, fallbackMessage));
	}
	return parseEnvelopeWithIssueLog<T>(url, res, schema, fallbackMessage);
}

// ── L2: Clinical Evidence, Signing Packets, Freeze, Revisions ────────────────

export class VisitNotReadyError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "VisitNotReadyError";
	}
}

export class VisitEvidenceAccessDeniedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "VisitEvidenceAccessDeniedError";
	}
}

const EVIDENCE_SCORE_CACHE_MAX_ENTRIES = 100;
const EVIDENCE_SCORE_CACHE_TTL_MS = 30_000;
const EVIDENCE_SCORE_CACHE_MAX_BYTES = 2 * 1024 * 1024;

type EvidenceScoreCacheOutcome =
	| { readonly kind: "ok"; readonly evaluation: ClinicalEvidenceEvaluation }
	| { readonly kind: "forbidden"; readonly message: string }
	| { readonly kind: "not_ready"; readonly message: string };

const evidenceScoreCache = new MemoryLruCache<string, EvidenceScoreCacheOutcome>({
	maxEntries: EVIDENCE_SCORE_CACHE_MAX_ENTRIES,
	defaultTtlMs: EVIDENCE_SCORE_CACHE_TTL_MS,
	maxBytes: EVIDENCE_SCORE_CACHE_MAX_BYTES,
	sizeCalculator: (entry) => (entry.kind === "ok" ? 4096 : 256),
});

const evidenceScoreInFlight = new Map<string, Promise<ClinicalEvidenceEvaluation>>();
let evidenceScoreCacheEpoch = 0;

function hashActorFingerprint(raw: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		h1 ^= code;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= code + i;
		h2 = Math.imul(h2, 0x85ebca6b);
	}
	return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function buildEvidenceScoreCacheKey(visitId: string): string {
	const staffToken = readDenteStaffToken() ?? "";
	const clinicToken = readDenteClinicToken() ?? "";
	const apiScope = getApiCacheScope() ?? "";
	const claims = extractStaffTokenClaims(staffToken || undefined);
	const actorFingerprint = hashActorFingerprint(`${staffToken}\0${clinicToken}\0${apiScope}`);
	const actorKey = `${claims.userId ?? "anon"}:${claims.role ?? "none"}:${apiScope}:${actorFingerprint}`;
	return `${actorKey}:${visitId.trim().toLowerCase()}`;
}

function clearVisitEvidenceScoreCache(): void {
	evidenceScoreCacheEpoch += 1;
	evidenceScoreCache.clear();
	evidenceScoreInFlight.clear();
}

function invalidateVisitEvidenceScoreCache(visitId: string): void {
	const suffix = `:${visitId.trim().toLowerCase()}`;
	evidenceScoreCacheEpoch += 1;
	for (const key of evidenceScoreCache.keys()) {
		if (key.endsWith(suffix)) {
			evidenceScoreCache.delete(key);
		}
	}
	for (const key of evidenceScoreInFlight.keys()) {
		if (key.endsWith(suffix)) {
			evidenceScoreInFlight.delete(key);
		}
	}
}

onClinicEvent("auth:changed", clearVisitEvidenceScoreCache);
onClinicEvent("staff:switched", clearVisitEvidenceScoreCache);
onClinicEvent("branch:changed", clearVisitEvidenceScoreCache);

export async function fetchVisitEvidenceScore(
	visitId: string,
	signal?: AbortSignal | undefined,
): Promise<ClinicalEvidenceEvaluation> {
	const url = `/api/medlegal/visits/${encodeURIComponent(visitId)}/evidence-score`;
	const res = await fetch(
		url,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
			...(signal !== undefined ? { signal } : {}),
		},
	);
	if (res.status === 403) {
		throw new VisitEvidenceAccessDeniedError(
			await readApiErrorMessage(
				res,
				"Доступ к оценке полноты чужого приёма ограничен.",
			),
		);
	}
	if (res.status === 404) {
		throw new VisitNotReadyError(
			await readApiErrorMessage(res, "Приём ещё не открыт для оценки полноты."),
		);
	}
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(
				res,
				"Не удалось проверить полноту документации приёма.",
			),
		);
	}
	return parseEnvelopeWithIssueLog<ClinicalEvidenceEvaluation>(
		url,
		res,
		clinicalEvidenceEvaluationSchema,
		"Не удалось проверить полноту документации приёма.",
	);
}

export interface FetchVisitEvidenceScoreCachedOptions {
	readonly forceRefresh?: boolean | undefined;
}

/**
 * Deduplicates concurrent evidence-score requests (e.g. StrictMode double-mount,
 * viewport switches) and caches terminal outcomes (200 / 403 / 404) for 30s per
 * `(actorKey, visitId)` with a bounded LRU cap (<= 100 entries).
 * Transient 5xx / network / schema errors are never cached so retries always hit the server.
 * Deliberately does not attach a caller-specific AbortSignal to the shared fetch promise.
 */
export async function fetchVisitEvidenceScoreCached(
	visitId: string,
	options?: FetchVisitEvidenceScoreCachedOptions | undefined,
): Promise<ClinicalEvidenceEvaluation> {
	const cacheKey = buildEvidenceScoreCacheKey(visitId);
	if (options?.forceRefresh) {
		invalidateVisitEvidenceScoreCache(visitId);
	} else {
		const cached = evidenceScoreCache.get(cacheKey);
		if (cached) {
			if (cached.kind === "ok") {
				return cached.evaluation;
			}
			if (cached.kind === "forbidden") {
				throw new VisitEvidenceAccessDeniedError(cached.message);
			}
			throw new VisitNotReadyError(cached.message);
		}
		const inFlight = evidenceScoreInFlight.get(cacheKey);
		if (inFlight) {
			return inFlight;
		}
	}

	const requestEpoch = evidenceScoreCacheEpoch;
	const pending = fetchVisitEvidenceScore(visitId)
		.then((evaluation) => {
			if (evidenceScoreCacheEpoch === requestEpoch) {
				evidenceScoreCache.set(cacheKey, { kind: "ok", evaluation });
			}
			return evaluation;
		})
		.catch((err: unknown) => {
			if (evidenceScoreCacheEpoch === requestEpoch) {
				if (err instanceof VisitEvidenceAccessDeniedError) {
					evidenceScoreCache.set(cacheKey, {
						kind: "forbidden",
						message: err.message,
					});
				} else if (err instanceof VisitNotReadyError) {
					evidenceScoreCache.set(cacheKey, {
						kind: "not_ready",
						message: err.message,
					});
				}
			}
			throw err;
		})
		.finally(() => {
			if (evidenceScoreInFlight.get(cacheKey) === pending) {
				evidenceScoreInFlight.delete(cacheKey);
			}
		});

	evidenceScoreInFlight.set(cacheKey, pending);
	return pending;
}

export async function fetchDailyEvidenceDigest(
	params: { date?: string | undefined; thresholdPercent?: number | undefined } = {},
): Promise<DailyEvidenceDigest> {
	const qs = new URLSearchParams();
	if (params.date) qs.set("date", params.date);
	if (params.thresholdPercent !== undefined) {
		qs.set("thresholdPercent", String(params.thresholdPercent));
	}
	const queryStr = qs.toString();
	return fetchAndParse(
		`/api/medlegal/digest/daily${queryStr ? `?${queryStr}` : ""}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		dailyEvidenceDigestSchema,
		"Не удалось загрузить ежедневный контроль документации",
	);
}

export async function createOrGetPepAgreement(body: {
	patientId: string;
	representativeId?: string | null;
	signerRole: "patient" | "legal_representative";
	trustedPhoneE164: string;
	establishedVia: "in_clinic_passport" | "portal_confirmed" | "vk_verified";
	agreementVersion?: string;
}): Promise<PepAgreementRecord> {
	const parsed = await fetchAndParse(
		"/api/medlegal/pep-agreement",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		pepAgreementResponseSchema,
		"Не удалось оформить соглашение о простой электронной подписи.",
	);
	return parsed.agreement;
}

export async function createSigningPacket(body: {
	patientId: string;
	visitId?: string | null;
	representativeId?: string | null;
	documentIds: string[];
	channel:
		| "in_clinic_kiosk"
		| "sms_link"
		| "patient_portal"
		| "vk_miniapp"
		| "max_miniapp"
		| "telegram_miniapp"
		| "paper_scan";
	ttlHours?: number;
}): Promise<SigningPacketResponse> {
	return fetchAndParse(
		"/api/medlegal/signing-packets",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		signingPacketResponseSchema,
		"Не удалось сформировать пакет документов для подписания.",
	);
}

export async function freezeClinicalDocumentPdf(
	documentId: string,
): Promise<FreezeDocumentResponse> {
	return fetchAndParse(
		`/api/medlegal/documents/${encodeURIComponent(documentId)}/freeze`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({}),
		},
		freezeDocumentResponseSchema,
		"Не удалось зафиксировать документ в архивном виде.",
	);
}

export async function recordVisitRefusalOverride(body: {
	patientId: string;
	visitId: string;
	title: string;
	summary: string;
}): Promise<void> {
	await createClinicDocument({
		patientId: body.patientId,
		kind: "medical_intervention_refusal",
		title: body.title,
		summary: body.summary,
		payload: {
			visitId: body.visitId,
			refusalBasis: "patient_refusal_of_recommended_diagnostics_or_treatment",
			recordedAt: new Date().toISOString(),
		},
	});
	invalidateVisitEvidenceScoreCache(body.visitId);
}

export async function fetchDiaryRevisions(
	diaryId: string,
	signal?: AbortSignal | undefined,
): Promise<DiaryRevisionItem[]> {
	const parsed = await fetchAndParse(
		`/api/diaries/${encodeURIComponent(diaryId)}/revisions`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
			...(signal !== undefined ? { signal } : {}),
		},
		diaryRevisionsResponseSchema,
		"Не удалось загрузить историю изменений дневника.",
	);
	return parsed.revisions;
}

// ── L3: Warranties, Reclamations, EMK Copies, Ortho Handover, Judicial Vault ─

export async function fetchPatientWarrantyCertificates(
	patientId: string,
): Promise<WarrantyCertificateSummary[]> {
	const parsed = await fetchAndParse(
		`/api/warranty/certificates/${encodeURIComponent(patientId)}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		warrantyCertificatesListResponseSchema,
		"Не удалось загрузить паспорта гарантии.",
	);
	return parsed.certificates;
}

export async function fetchWarrantyCertificateCycles(
	certificateId: string,
): Promise<WarrantyCyclesListResponse> {
	return fetchAndParse(
		`/api/warranty/certificates/${encodeURIComponent(certificateId)}/cycles`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		warrantyCyclesListResponseSchema,
		"Не удалось загрузить график профилактических осмотров по гарантии.",
	);
}

export async function sendWarrantyCycleNotice(
	cycleId: string,
	body: {
		noticeStage: "notice_1_t14d" | "notice_2_t7d";
		channel?: "sms" | "whatsapp" | "telegram" | "vk" | "max";
	} = { noticeStage: "notice_1_t14d", channel: "sms" },
) {
	return fetchAndParse(
		`/api/warranty/cycles/${encodeURIComponent(cycleId)}/send-notice`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				noticeStage: body.noticeStage,
				channel: body.channel ?? "sms",
			}),
		},
		warrantyCycleMutationResponseSchema,
		"Не удалось отправить напоминание о профилактическом осмотре.",
	);
}

export async function completeWarrantyCycle(cycleId: string, notes?: string) {
	return fetchAndParse(
		`/api/warranty/cycles/${encodeURIComponent(cycleId)}/complete`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(notes ? { notes } : {}),
		},
		warrantyCycleMutationResponseSchema,
		"Не удалось отметить прохождение профилактического осмотра.",
	);
}

export async function evaluateWarrantyCycleMiss(cycleId: string, notes?: string) {
	return fetchAndParse(
		`/api/warranty/cycles/${encodeURIComponent(cycleId)}/evaluate-miss`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(notes ? { notes } : {}),
		},
		warrantyCycleMutationResponseSchema,
		"Не удалось оценить пропуск профилактического осмотра.",
	);
}

export async function fetchWarrantyClaims(patientId?: string): Promise<WarrantyClaimRecord[]> {
	const qs = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const parsed = await fetchAndParse(
		`/api/warranty/claims${qs}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		warrantyClaimsListResponseSchema,
		"Не удалось загрузить журнал гарантийных обращений.",
	);
	return parsed.claims;
}

export async function createWarrantyClaim(body: {
	certificateId?: string | null;
	patientId: string;
	visitId?: string | null;
	toothNumberFdi?: number | null;
	defectDescription: string;
	responsibility?:
		| "original_doctor_fault"
		| "lab_fault"
		| "material_defect"
		| "clinic_system_fault"
		| "patient_noncompliance"
		| "undetermined";
	originalDoctorId?: string | null;
	materialLossKopecks?: number;
	labRemakeCostKopecks?: number;
	clawbackCandidateKopecks?: number;
	applyClawback?: boolean;
	reason?: string | null;
}) {
	return fetchAndParse(
		"/api/warranty/claims",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		warrantyClaimCreateResponseSchema,
		"Не удалось зарегистрировать гарантийное обращение.",
	);
}

export async function sendReclamationVkkInvitation(
	reclamationId: string,
	body: {
		commissionDateIso: string;
		locationText?: string | undefined;
		sendChannel?: "sms" | "email" | "portal" | "paper_print" | undefined;
		agendaNotes?: string | undefined;
	},
): Promise<ReclamationActionResponse> {
	return fetchAndParse(
		`/api/medlegal/reclamations/${encodeURIComponent(reclamationId)}/vkk-invitation`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		reclamationActionResponseSchema,
		"Не удалось оформить приглашение на комиссию.",
	);
}

export async function issueReclamationFormalResponse(
	reclamationId: string,
	body: {
		decision: "satisfied" | "partially_satisfied" | "denied" | "mediation_proposed";
		responseText: string;
		refundApprovedKopecks?: number;
		reworkOffered?: boolean;
		reworkDoctorHandover?: boolean | undefined;
		domainId?: DisputeDomainId | undefined;
		disputeBasis?: DisputeBasisCode | undefined;
		sendChannel?: "sms" | "email" | "portal" | "paper_print";
		outcomeStatus?:
			| "resolved"
			| "denied_awaiting_reaction"
			| "escalated_regulator"
			| "escalated_court"
			| undefined;
		patientNoShowAct?: boolean | undefined;
		rpoTrackingNumber?: string | undefined;
	},
): Promise<ReclamationActionResponse> {
	return fetchAndParse(
		`/api/medlegal/reclamations/${encodeURIComponent(reclamationId)}/formal-response`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		reclamationActionResponseSchema,
		"Не удалось оформить официальный ответ по претензии.",
	);
}

export async function generateReclamationVkkProtocol(
	reclamationId: string,
	body: {
		domainId?: DisputeDomainId | undefined;
		disputeBasis?: DisputeBasisCode | undefined;
		targetTeeth: string[];
		claimedAmountKopecks?: number | undefined;
		requestedEmkExtract?: boolean | undefined;
		commissionMembers: Array<{
			name: string;
			roleInCommission: "chair" | "deputy" | "member" | "secretary";
			doctorId?: string | null | undefined;
		}>;
		speakerDoctorId?: string | null | undefined;
		speakerDoctorName?: string | undefined;
		icd10Codes: string[];
		rpoTrackingNumber?: string | undefined;
		agendaNotes?: string | undefined;
		patientNoShowAct?: boolean | undefined;
		labFaultSuspected?: boolean | undefined;
		requesterRole?: "patient" | "legal_representative" | undefined;
		representativeDocumentRef?: string | undefined;
		issueImmediately?: boolean | undefined;
	},
): Promise<VkkProtocolGenerateResponse> {
	return fetchAndParse(
		`/api/medlegal/reclamations/${encodeURIComponent(reclamationId)}/vkk-protocol`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		vkkProtocolGenerateResponseSchema,
		"Не удалось сформировать протокол врачебной комиссии.",
	);
}

export async function issueReclamationMedicalExtract(
	reclamationId: string,
	body: {
		includeImagingLinks?: boolean | undefined;
		deliveryMethod?: "hand_receipt" | "registered_mail" | "portal" | undefined;
		requesterRole?: "patient" | "legal_representative" | undefined;
		recipientRepresentative?: string | undefined;
		representativeDocumentRef?: string | undefined;
		rpoTrackingNumber?: string | undefined;
		scopeDescription?: string | undefined;
	} = {},
): Promise<MedicalExtractIssueResponse> {
	return fetchAndParse(
		`/api/medlegal/reclamations/${encodeURIComponent(reclamationId)}/medical-extract`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		medicalExtractIssueResponseSchema,
		"Не удалось сформировать выписку из медицинской карты.",
	);
}

export async function prepareReclamationPublicReviewReply(
	reclamationId: string,
	body: {
		platform?: PublicReviewPlatform | undefined;
		draftText: string;
		clinicContactChannel?: string | undefined;
		rejectOnViolation?: boolean | undefined;
	},
): Promise<PublicReviewReplyResponse> {
	return fetchAndParse(
		`/api/medlegal/reclamations/${encodeURIComponent(reclamationId)}/public-review-reply`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		publicReviewReplyResponseSchema,
		"Не удалось проверить и сохранить ответ на публичный отзыв.",
	);
}

export async function fetchPatientOrthoCourses(patientId: string): Promise<OrthoCourseRow[]> {
	const parsed = await fetchAndParse(
		`/api/ortho/courses/${encodeURIComponent(patientId)}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		orthoCoursesListResponseSchema,
		"Не удалось загрузить ортодонтические курсы пациента.",
	);
	return parsed.courses;
}

export async function fetchOrthoHandoverActs(patientId?: string): Promise<OrthoHandoverAct[]> {
	const qs = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const parsed = await fetchAndParse(
		`/api/medlegal/orthodontics/handover-acts${qs}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		orthoHandoverActsListResponseSchema,
		"Не удалось загрузить акты передачи ортодонтического лечения.",
	);
	return parsed.acts;
}

export async function createOrthoHandoverAct(body: {
	courseId: string;
	reason: string;
	handoverType:
		| "doctor_transfer"
		| "clinic_transfer_art32_zozpp"
		| "patient_termination_art32_zozpp";
	targetClinicName?: string | null;
	clinicalSnapshot: {
		stageLabel?: string | null;
		activatedMilestonesCount: number;
		remainingMilestonesCount: number;
		notes?: string | null;
	};
	totalCoursePriceKopecks?: number;
	totalPaidKopecks?: number;
	incurredActualCostKopecks: number;
	doctorEarnedKopecks: number;
	doctorAlreadyPaidKopecks?: number;
}) {
	return fetchAndParse(
		"/api/medlegal/orthodontics/handover-acts",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		orthoHandoverActCreateResponseSchema,
		"Не удалось оформить акт передачи ортодонтического лечения.",
	);
}

export async function fetchEmkCopyRequests(patientId?: string): Promise<EmkCopyRequestRecord[]> {
	const qs = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const parsed = await fetchAndParse(
		`/api/medlegal/emk-copy-requests${qs}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		emkCopyRequestsListResponseSchema,
		"Не удалось загрузить запросы копий медицинской документации.",
	);
	return parsed.requests;
}

export async function createEmkCopyRequest(body: {
	patientId: string;
	requesterKind?:
		| "patient"
		| "legal_representative"
		| "court_inquiry"
		| "insurer_dms"
		| "prosecutor_roszdravnadzor";
	requesterFullName: string;
	urgency: "standard_30d" | "urgent_1bd";
	deliveryFormat: "pdf_bundle" | "dicom_plus_pdf" | "paper_certified" | "portal_download";
	scopeDescription: string;
	includeDicom?: boolean;
}): Promise<EmkCopyRequestRecord> {
	const parsed = await fetchAndParse(
		"/api/medlegal/emk-copy-requests",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		emkCopyRequestSingleResponseSchema,
		"Не удалось зарегистрировать запрос копии меддокументов.",
	);
	return parsed.request;
}

export async function issueEmkCopyRequest(
	requestId: string,
	body: {
		watermarkLabel?: string;
		issuedChannel?:
			| "in_clinic_paper"
			| "portal_download"
			| "courier_certified"
			| "official_dispatch";
		verificationNotes?: string;
	} = {},
): Promise<EmkCopyRequestRecord> {
	const parsed = await fetchAndParse(
		`/api/medlegal/emk-copy-requests/${encodeURIComponent(requestId)}/issue`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		emkCopyRequestSingleResponseSchema,
		"Не удалось выдать комплект копий медицинской документации.",
	);
	return parsed.request;
}

export async function fetchJudicialDossiers(patientId?: string): Promise<JudicialDossierRecord[]> {
	const qs = patientId ? `?patientId=${encodeURIComponent(patientId)}` : "";
	const parsed = await fetchAndParse(
		`/api/medlegal/judicial-dossier${qs}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		judicialDossiersListResponseSchema,
		"Не удалось загрузить список сформированных архивов проверки.",
	);
	return parsed.dossiers;
}

export async function buildJudicialDossier(body: {
	patientId: string;
	purpose:
		| "court_defense"
		| "roszdravnadzor_audit"
		| "rospotrebnadzor_claim"
		| "patient_ombudsman"
		| "internal_vkk";
	includeAuditChain?: boolean;
	includeMediaManifest?: boolean;
}): Promise<JudicialDossierBuildResponse> {
	return fetchAndParse(
		"/api/medlegal/judicial-dossier",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				includeAuditChain: true,
				includeMediaManifest: true,
				...body,
			}),
		},
		judicialDossierBuildResponseSchema,
		"Не удалось собрать архив доказательной документации.",
	);
}

export async function downloadJudicialDossierZip(dossierId: string): Promise<void> {
	const res = await fetch(
		`/api/medlegal/judicial-dossier/${encodeURIComponent(dossierId)}/download`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
	);
	if (!res.ok) {
		throw new Error(
			await readApiErrorMessage(res, "Не удалось скачать архив судебного сейфа."),
		);
	}
	const blob = await res.blob();
	triggerBrowserBlobDownload(blob, `judicial-dossier-${formatShortEntityCode(dossierId, 8)}.zip`);
}

// ── L4: Tax Deductions Batch, TKS Export & Corrections ───────────────────────

export async function fetchPatientPaymentsForTax(
	patientId: string,
): Promise<PatientPaymentSummary[]> {
	const parsed = await fetchAndParse(
		`/api/payments?patientId=${encodeURIComponent(patientId)}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		patientPaymentsListResponseSchema,
		"Не удалось загрузить оплаченные приёмы пациента.",
	);
	return parsed.data;
}

export async function fetchTaxDeductionSubmissions(
	params: {
		taxYear?: number | undefined;
		patientId?: string | undefined;
		status?: string | undefined;
		limit?: number | undefined;
	} = {},
): Promise<TaxDeductionSubmissionRecord[]> {
	const qs = new URLSearchParams();
	if (params.taxYear !== undefined) qs.set("taxYear", String(params.taxYear));
	if (params.patientId) qs.set("patientId", params.patientId);
	if (params.status) qs.set("status", params.status);
	if (params.limit !== undefined) qs.set("limit", String(params.limit));
	const queryStr = qs.toString();
	const parsed = await fetchAndParse(
		`/api/medlegal/tax-deductions${queryStr ? `?${queryStr}` : ""}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		taxDeductionsListResponseSchema,
		"Не удалось загрузить реестр налоговых справок.",
	);
	return parsed.submissions;
}

export async function prepareTaxDeductionBatch(body: {
	taxYear: number;
	submissionChannel?:
		| "paper_and_xml_zip"
		| "tks_kontur"
		| "tks_saby"
		| "tks_astral"
		| "lk_ul_manual"
		| undefined;
	xmlEncoding?: "windows-1251" | "UTF-8" | undefined;
	taxOfficeCode?: string | undefined;
	items: Array<{
		patientId: string;
		paymentIds: string[];
		financingKind?:
			| "direct_cash_card_sbp"
			| "bank_pos_credit"
			| "bank_subsidized_installment"
			| "clinic_internal_installment"
			| undefined;
		payerFullName?: string | undefined;
		patientKinshipCode?: "1" | "2" | "3" | "4" | "5" | undefined;
	}>;
}): Promise<TaxBatchPrepareResponse> {
	return fetchAndParse(
		"/api/medlegal/tax-deductions/batch-prepare",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		taxBatchPrepareResponseSchema,
		"Не удалось подготовить пакет справок для налогового вычета.",
	);
}

export async function issueTaxDeductionCorrection(
	submissionId: string,
	body: {
		refundedCode1Kopecks?: number | undefined;
		refundedCode2Kopecks?: number | undefined;
		forceCancel999?: boolean | undefined;
		reason?: string | undefined;
	},
): Promise<TaxDeductionSubmissionRecord> {
	const parsed = await fetchAndParse(
		`/api/medlegal/tax-deductions/${encodeURIComponent(submissionId)}/correct`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		taxCorrectionResponseSchema,
		"Не удалось выпустить корректирующую справку.",
	);
	return parsed.correction;
}

async function requestTaxSubmissionTksExport(
	submissionId: string,
	body: { responseFormat: "zip" | "json"; notifyPatient: boolean },
	fallbackMessage: string,
): Promise<Response> {
	const res = await fetch(
		`/api/medlegal/tax-deductions/${encodeURIComponent(submissionId)}/export-tks-zip`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
	);
	if (!res.ok) {
		throw new Error(await readApiErrorMessage(res, fallbackMessage));
	}
	return res;
}

export async function exportTaxSubmissionTksZip(
	submissionId: string,
	options: { notifyPatient?: boolean } = {},
): Promise<void> {
	const res = await requestTaxSubmissionTksExport(
		submissionId,
		{
			responseFormat: "zip",
			notifyPatient: options.notifyPatient ?? false,
		},
		"Не удалось сформировать архив для отправки в налоговую.",
	);
	const blob = await res.blob();
	triggerBrowserBlobDownload(blob, `tax-deduction-${formatShortEntityCode(submissionId, 8)}.zip`);
}

// ── L5: Regulatory SLA Monitor & Medication Labeling Queue ───────────────────

export async function fetchEgiszSlaMonitor(
	onlyBreachedOrWarning = false,
	limit = 50,
): Promise<EgiszSlaMonitorResponse> {
	const qs = new URLSearchParams({
		onlyBreachedOrWarning: onlyBreachedOrWarning ? "true" : "false",
		limit: String(limit),
	});
	return fetchAndParse(
		`/api/medlegal/egisz/sla-monitor?${qs.toString()}`,
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		egiszSlaMonitorResponseSchema,
		"Не удалось загрузить монитор передачи протоколов.",
	);
}

export async function batchSignEgiszMo(body: {
	outboxIds: string[];
	signingMode: "browser_cades" | "server_cli_batch" | "cryptopro_dss_cloud";
	moCertThumbprint?: string;
}) {
	return fetchAndParse(
		"/api/medlegal/egisz/batch-sign-mo",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		egiszBatchSignResponseSchema,
		"Не удалось выполнить пакетное подписание протоколов.",
	);
}

export async function routeMdlpBatchDisposal(body: {
	disposalReason:
		| "medical_care"
		| "registrar_emergency"
		| "defect"
		| "expired"
		| "damage";
	emergencyManualMode?: boolean | undefined;
	emergencyActReason?: string | undefined;
	dispatchImmediately?: boolean | undefined;
	items: Array<{
		sgtin: string;
		series?: string | null | undefined;
	}>;
}): Promise<MdlpBatchRouteResponse> {
	return fetchAndParse(
		"/api/medlegal/mdlp/batch-route",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		mdlpBatchRouteResponseSchema,
		"Не удалось сформировать пакет маркировки лекарственных препаратов.",
	);
}

// ── L6: Personal Data Compliance, Incidents, Destruction Acts, Quality, DMS ─

export async function fetchPdnComplianceOverview(): Promise<PdnComplianceOverview> {
	return fetchAndParse(
		"/api/medlegal/pdn-compliance",
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		pdnComplianceOverviewSchema,
		"Не удалось загрузить состояние защиты персональных данных.",
	);
}

export async function generatePdnLnaBundle(body: {
	entityLegalForm?: "ip_solo" | "ip_with_staff" | "ooo" | undefined;
	dpoFullName?: string | undefined;
	rknRegistryNumber?: string | undefined;
}) {
	return fetchAndParse(
		"/api/medlegal/pdn-compliance/generate-lna",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		pdnGenerateLnaResponseSchema,
		"Не удалось сформировать комплект локальных актов.",
	);
}

export async function createPdnIncident(body: {
	title: string;
	description: string;
	severity: "suspected" | "confirmed_non_special" | "confirmed_medical_special";
	affectedPatientsCount?: number;
}): Promise<PdnIncidentRecord> {
	const parsed = await fetchAndParse(
		"/api/medlegal/pdn-compliance/incidents",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		pdnIncidentSingleResponseSchema,
		"Не удалось зарегистрировать инцидент безопасности данных.",
	);
	return parsed.incident;
}

export async function updatePdnIncidentStatus(
	incidentId: string,
	body: {
		status: "open" | "primary_sent" | "closed" | "false_positive";
		rknPrimaryRefNumber?: string;
		rknFinalRefNumber?: string;
	},
): Promise<PdnIncidentRecord> {
	const parsed = await fetchAndParse(
		`/api/medlegal/pdn-compliance/incidents/${encodeURIComponent(incidentId)}`,
		{
			method: "PATCH",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		pdnIncidentSingleResponseSchema,
		"Не удалось обновить статус уведомления об инциденте.",
	);
	return parsed.incident;
}

export async function createPdnDestructionAct(body: {
	subjectPatientId?: string | null;
	subjectDisplayMasked: string;
	legalBasis: string;
	destroyedCategories: string[];
	destructionMethod: string;
	revokeMarketingConsents?: boolean;
	commissionMembers?: Array<{ fullName: string; roleTitle: string }>;
}): Promise<PdnDestructionActRecord> {
	const parsed = await fetchAndParse(
		"/api/medlegal/pdn-compliance/destruction-acts",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		pdnDestructionActSingleResponseSchema,
		"Не удалось оформить акт удаления избыточных сведений.",
	);
	return parsed.act;
}

export async function fetchVkkQualityAudits(): Promise<VkkQualityAuditRecord[]> {
	const parsed = await fetchAndParse(
		"/api/medlegal/vkk-audits",
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		vkkAuditsListResponseSchema,
		"Не удалось загрузить протоколы контроля качества.",
	);
	return parsed.audits;
}

export async function generateVkkQualityAudit(body: {
	quarterKey: string;
	sampleSize?: number;
	signImmediately?: boolean;
	correctiveMeasures?: string[];
}): Promise<VkkQualityAuditRecord> {
	const parsed = await fetchAndParse(
		"/api/medlegal/vkk-audits/generate",
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify(body),
		},
		vkkAuditSingleResponseSchema,
		"Не удалось сформировать квартальный аудит качества.",
	);
	return parsed.audit;
}

export async function fetchDmsRegistries(): Promise<DmsRegistrySummary[]> {
	const parsed = await fetchAndParse(
		"/api/insurance/dms-registries",
		{
			method: "GET",
			headers: denteClinicalReadHeaders(),
		},
		dmsRegistriesListResponseSchema,
		"Не удалось загрузить реестры ДМС.",
	);
	return parsed.registries;
}

export async function preflightDmsRegistryLegal(
	registryId: string,
	body: { requireImagingForEndoAndSurgery?: boolean } = {},
): Promise<DmsPreflightResponse> {
	return fetchAndParse(
		`/api/medlegal/dms-registries/${encodeURIComponent(registryId)}/preflight-legal`,
		{
			method: "POST",
			headers: denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": generateUuidV7(),
			}),
			body: JSON.stringify({
				requireImagingForEndoAndSurgery: true,
				...body,
			}),
		},
		dmsPreflightResponseSchema,
		"Не удалось проверить реестр ДМС перед отправкой.",
	);
}
