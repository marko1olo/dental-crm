import {
	type DocumentKind,
	documentKindMetadata,
	documentKindSchema,
	publicGeneratedDocumentSchema,
} from "@dental/shared";
import { kopecksToRubles } from "@dental/shared/money";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { definePublicRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { getDocumentById } from "../../db/documentQuery.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { generatedDocuments, patients } from "../../db/schema.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { extractPortalPatient } from "../portal/portalAuthStore.js";
import { apiError, toPublicGeneratedDocument } from "./shared.js";

const documentListQuerySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		kind: documentKindSchema.optional(),
		limit: z.coerce.number().int().min(1).max(200).optional(),
		cursor: z.string().trim().max(120).optional(),
	})
	.strict();

const documentIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export const clinicalDocKinds = new Set<string>([
	"dental_medical_card_043u",
	"orthodontic_medical_card_043_1u",
	"outpatient_medical_card_025u",
	"daily_dentist_diary_037u",
	"summary_dentist_statement_039u",
	"medical_record_extract",
	"treatment_plan",
	"treatment_plan_acceptance",
	"informed_consent",
	"procedure_specific_consent_packet",
	"anesthesia_consent_log",
	"prescription_medication_order",
	"medical_intervention_refusal",
	"radiation_dose_sheet",
	"xray_cbct_referral",
	"lab_work_order",
	"patient_intake_questionnaire",
	"post_visit_recommendations",
]);

/**
 * SSOT разрешённых видов документов для бухгалтерии / финансового персонала (НДФЛ, касса, акты, договоры).
 * Клинические документы (043/у, ИДС, анестезия, анкеты здоровья, планы лечения, рецепты) строго исключены (152-ФЗ / 323-ФЗ ст. 13).
 */
export const ACCOUNTANT_ALLOWED_DOC_KINDS_LIST = [
	"tax_deduction_certificate",
	"legacy_tax_deduction_certificate",
	"tax_deduction_application",
	"tax_deduction_registry",
	"payment_invoice",
	"payment_receipt",
	"completed_works_act",
	"installment_payment_schedule",
	"payment_refund_correction_request",
	"paid_medical_services_contract",
	"treatment_cost_estimate",
] as const satisfies readonly DocumentKind[];

export const ACCOUNTANT_ALLOWED_DOC_KINDS: ReadonlySet<string> = new Set(
	ACCOUNTANT_ALLOWED_DOC_KINDS_LIST,
);

/**
 * Виды документов, разрешённые к просмотру и скачиванию пациентом в личном кабинете
 * (строго при status === "issued").
 * Исключены формы с внутренними служебными пометками/журналами клиники:
 * - `anesthesia_consent_log` (содержит внутренний журнал доз/реакций `doseRows` — anesthesiaConsentTemplate.ts:30-35);
 * - `payment_refund_correction_request` (содержит `accountantDecision` и чек-лист сверки кассы — financialTemplates.ts:504-511);
 * - `patient_intake_questionnaire` (содержит служебный чек-лист администратора/врача и заметки рисков — memosAndExtractsTemplates.ts:443-448);
 * - `lab_work_order`, `radiation_dose_sheet`, `dental_medical_card_043u`, `orthodontic_medical_card_043_1u`,
 *   `outpatient_medical_card_025u`, `daily_dentist_diary_037u`, `summary_dentist_statement_039u`,
 *   `medical_record_copy_request`, `medical_document_release_receipt`, `tax_deduction_registry`,
 *   `xray_cbct_referral`, `prescription_medication_order`.
 */
export const PORTAL_ALLOWED_DOC_KINDS: ReadonlySet<string> = new Set<DocumentKind>([
	"paid_medical_services_contract",
	"completed_works_act",
	"tax_deduction_certificate",
	"legacy_tax_deduction_certificate",
	"tax_deduction_application",
	"informed_consent",
	"procedure_specific_consent_packet",
	"personal_data_processing_consent",
	"minor_legal_representative_consent",
	"photo_video_consent",
	"medical_intervention_refusal",
	"treatment_plan",
	"treatment_plan_acceptance",
	"treatment_cost_estimate",
	"payment_invoice",
	"payment_receipt",
	"installment_payment_schedule",
	"post_visit_recommendations",
	"parent_memo",
	"bravery_diploma",
	"medical_record_extract",
	"visit_attendance_certificate",
	"warranty_service_memo",
]);

const FRONT_DESK_DOCUMENT_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"admin",
	"manager",
	"senior_admin",
	"administrator",
	"registrar",
	"receptionist",
	"curator",
]);

const ACCOUNTANT_DOCUMENT_ROLES: ReadonlySet<string> = new Set([
	"accountant",
	"financier",
	"finance",
	"bookkeeper",
]);

const CALL_CENTER_DOCUMENT_ROLES: ReadonlySet<string> = new Set([
	"call_center_operator",
	"call_center",
	"network_callcenter",
	"callcenter",
	"operator",
]);

const MARKETER_DOCUMENT_ROLES: ReadonlySet<string> = new Set([
	"marketer",
	"marketing",
	"smm",
]);

export function isAccountantDocumentRole(
	role: string | null | undefined,
): boolean {
	if (!role) return false;
	return ACCOUNTANT_DOCUMENT_ROLES.has(role.trim().toLowerCase());
}

export function isCallCenterDocumentRole(
	role: string | null | undefined,
): boolean {
	if (!role) return false;
	return CALL_CENTER_DOCUMENT_ROLES.has(role.trim().toLowerCase());
}

export function isMarketerDocumentRole(
	role: string | null | undefined,
): boolean {
	if (!role) return false;
	return MARKETER_DOCUMENT_ROLES.has(role.trim().toLowerCase());
}

/**
 * Проверяет, разрешен ли документ для администраторов / регистраторов / кураторов на ресепшене.
 * Строгий allowlist ролей фронтофиса: бухгалтер, колл-центр и маркетолог здесь всегда получают false.
 */
export function isReceptionistAllowedPrimaryDoc(
	kind: string | null | undefined,
	role: string | null | undefined,
): boolean {
	if (!kind) return false;
	const isAllowedFrontDeskDoc =
		kind === "informed_consent" ||
		kind === "procedure_specific_consent_packet" ||
		kind === "anesthesia_consent_log" ||
		kind === "patient_intake_questionnaire" ||
		kind === "paid_medical_services_contract" ||
		kind === "treatment_plan" ||
		kind === "treatment_plan_acceptance" ||
		kind === "completed_works_act" ||
		kind === "post_visit_recommendations" ||
		kind === "medical_intervention_refusal" ||
		kind === "tax_deduction_certificate" ||
		kind === "legacy_tax_deduction_certificate" ||
		kind === "tax_deduction_application" ||
		kind === "personal_data_processing_consent" ||
		kind === "photo_video_consent" ||
		kind === "warranty_service_memo" ||
		kind === "minor_legal_representative_consent" ||
		kind === "visit_attendance_certificate" ||
		kind === "treatment_cost_estimate" ||
		kind === "payment_invoice" ||
		kind === "payment_receipt" ||
		kind === "installment_payment_schedule" ||
		kind === "medical_record_copy_request" ||
		kind === "medical_document_release_receipt";
	if (!isAllowedFrontDeskDoc) return false;
	if (!role) return false;
	const normalizedRole = role.trim().toLowerCase();
	return FRONT_DESK_DOCUMENT_ROLES.has(normalizedRole);
}

export async function registerQuery(app: FastifyInstance) {
	const queryAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	} as const;

	// 1. GET /api/documents — список документов с защитой врачебной тайны (152-ФЗ / 323-ФЗ)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/documents",
		handler: async ({ request, reply }) => {
			const portalPatient = await extractPortalPatient(request);
			let orgId = portalPatient?.organizationId;
			if (!orgId) {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					{ anyOf: ["clinical.read", "patients.read"] },
					queryAuthOptions,
				);
				if (!principal) return reply;
				orgId = principal.organizationId;
			}

			const queryParsed = documentListQuerySchema.safeParse(request.query ?? {});
			if (!queryParsed.success) {
				return reply
					.code(400)
					.send(apiError("Некорректные параметры запроса списка документов"));
			}
			const query = queryParsed.data;

			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});

			const effectivePatientId = portalPatient ? portalPatient.patientId : query.patientId;
			const isCallCenter = !portalPatient && isCallCenterDocumentRole(identity.role);
			const isMarketer = !portalPatient && isMarketerDocumentRole(identity.role);
			const isAccountant = !portalPatient && isAccountantDocumentRole(identity.role);

			if (isCallCenter || isMarketer) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.read",
					role: identity.role,
					message: isMarketer
						? "Сотрудникам маркетинга закрыт доступ к документам пациентов (152-ФЗ / 323-ФЗ ст. 13)."
						: "Оператору колл-центра закрыт доступ к документам пациентов (152-ФЗ / 323-ФЗ ст. 13).",
				});
			}

			if (isAccountant && query.kind && !ACCOUNTANT_ALLOWED_DOC_KINDS.has(query.kind)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.read",
					role: identity.role,
					message:
						"Бухгалтеру доступны только финансовые и налоговые документы (НДФЛ, счета, квитанции, акты, договоры).",
				});
			}

			if (
				!portalPatient &&
				query.kind &&
				clinicalDocKinds.has(query.kind) &&
				!access.hasClinicalAccess &&
				!isReceptionistAllowedPrimaryDoc(query.kind, identity.role)
			) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.read",
					role: identity.role,
					message:
						"Доступ к медицинским документам ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
				});
			}

			const conditions = [eq(generatedDocuments.organizationId, orgId)];
			if (effectivePatientId) {
				conditions.push(eq(generatedDocuments.patientId, effectivePatientId));
			}
			if (query.kind) {
				conditions.push(eq(generatedDocuments.kind, query.kind));
			} else if (isAccountant) {
				conditions.push(
					inArray(generatedDocuments.kind, [...ACCOUNTANT_ALLOWED_DOC_KINDS_LIST]),
				);
			}

			const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
			const rawCursor = query.cursor?.trim() ?? "";
			const cursor = rawCursor.length > 0 ? decodeTimestampIdCursor(rawCursor) : null;
			if (rawCursor.length > 0 && !cursor) {
				return reply
					.code(400)
					.send(apiError("Некорректный формат курсора пагинации списка документов"));
			}
			const cursorCondition = buildDescTimestampIdKeysetCondition(
				generatedDocuments.createdAt,
				generatedDocuments.id,
				cursor,
			);
			if (cursorCondition) {
				conditions.push(cursorCondition);
			}
			if (!effectivePatientId && !portalPatient && !access.hasClinicalAccess) {
				conditions.push(
					sql`NOT EXISTS (
						SELECT 1 FROM ${patients}
						WHERE ${patients.id} = ${generatedDocuments.patientId}
							AND ${patients.organizationId} = ${orgId}
							AND ${patients.status} = 'archived'
					)`,
				);
			}

			const listOutcome = await withTenantReadCtx(orgId, async (tx) => {
				if (effectivePatientId && !portalPatient) {
					const patient = await getPatientByIdFromDb(orgId, effectivePatientId, tx);
					if (patient?.status === "archived" && !access.hasClinicalAccess) {
						return { archivedForbidden: true as const };
					}
				}
				const records = await tx
					.select()
					.from(generatedDocuments)
					.where(and(...conditions))
					.orderBy(desc(generatedDocuments.createdAt), desc(generatedDocuments.id))
					.limit(limit);
				return { archivedForbidden: false as const, records };
			});

			if (listOutcome.archivedForbidden) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.archived.read",
					role: identity.role,
					message:
						"Отказ в доступе к документам архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение данных списанного в архив пациента неклиническим персоналом запрещено.",
				});
			}

			const filteredRecords = listOutcome.records.filter((doc) => {
				if (portalPatient) return true;
				if (isCallCenter || isMarketer) return false;
				if (isAccountant) {
					return ACCOUNTANT_ALLOWED_DOC_KINDS.has(doc.kind);
				}
				if (
					clinicalDocKinds.has(doc.kind) &&
					!access.hasClinicalAccess &&
					!isReceptionistAllowedPrimaryDoc(doc.kind, identity.role)
				) {
					return false;
				}
				return true;
			});

			const publicDocs = filteredRecords.map((record) =>
				publicGeneratedDocumentSchema.parse({
					id: record.id,
					organizationId: record.organizationId,
					patientId: record.patientId,
					visitId: record.visitId,
					kind: record.kind,
					status: record.status,
					title: record.title,
					totalAmountRub:
						record.totalAmountKopecks != null ? kopecksToRubles(record.totalAmountKopecks) : null,
					taxYear: record.taxYear,
					taxPayerInn: record.taxPayerInn,
					signatureAttestation: record.signatureAttestation,
					voidAttestation: record.voidAttestation,
					releaseJournalEntry: record.releaseJournalEntry,
					issuedAt: record.issuedAt?.toISOString() ?? null,
					issuedSnapshotSha256: record.issuedSnapshotSha256,
					issuedSnapshotCreatedAt:
						record.issuedSnapshotCreatedAt?.toISOString() ?? null,
					issuedByUserId: record.issuedByUserId,
					voidedAt: record.voidedAt?.toISOString() ?? null,
					voidedByUserId: record.voidedByUserId,
					cryptoSignaturePkcs7: record.cryptoSignaturePkcs7 ?? null,
					doctorSignaturePkcs7: record.doctorSignaturePkcs7 ?? null,
					doctorCertSerial: record.doctorCertSerial ?? null,
					doctorCertSubject: record.doctorCertSubject ?? null,
					doctorSignedAt: record.doctorSignedAt?.toISOString() ?? null,
				}),
			);

			return reply.send({
				success: true,
				documents: publicDocs,
				total: publicDocs.length,
			});
		},
	});

	// 2. GET /api/documents/:id — получение документа по идентификатору
	definePublicRoute(app, {
		method: "GET",
		path: "/api/documents/:id",
		handler: async ({ request, reply }) => {
			const portalPatient = await extractPortalPatient(request);
			let orgId = portalPatient?.organizationId;
			if (!orgId) {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					{ anyOf: ["clinical.read", "patients.read"] },
					queryAuthOptions,
				);
				if (!principal) return reply;
				orgId = principal.organizationId;
			}

			const paramsParsed = documentIdParamsSchema.safeParse(request.params);
			if (!paramsParsed.success) {
				return reply
					.code(400)
					.send(apiError("Некорректный идентификатор документа (ожидается UUID)"));
			}
			const { id } = paramsParsed.data;

			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});

			const readOutcome = await withTenantReadCtx(orgId, async (tx) => {
				const document = await getDocumentById(orgId, id, tx);
				if (!document) {
					return { status: 404 as const, body: apiError("Документ не найден") };
				}

				if (portalPatient) {
					if (document.patientId !== portalPatient.patientId) {
						return {
							status: 403 as const,
							body: apiError("Доступ к документам другого пациента запрещен (152-ФЗ / BOLA)"),
						};
					}
				} else {
					if (isCallCenterDocumentRole(identity.role) || isMarketerDocumentRole(identity.role)) {
						return {
							status: 403 as const,
							body: {
								error: "PermissionDenied",
								permission: "clinical.document.read",
								role: identity.role,
								message: isMarketerDocumentRole(identity.role)
									? "Сотрудникам маркетинга закрыт доступ к документам пациентов (152-ФЗ / 323-ФЗ ст. 13)."
									: "Оператору колл-центра закрыт доступ к документам пациентов (152-ФЗ / 323-ФЗ ст. 13).",
							},
						};
					}

					if (
						isAccountantDocumentRole(identity.role) &&
						!ACCOUNTANT_ALLOWED_DOC_KINDS.has(document.kind)
					) {
						return {
							status: 403 as const,
							body: {
								error: "PermissionDenied",
								permission: "clinical.document.read",
								role: identity.role,
								message:
									"Бухгалтеру доступны только финансовые и налоговые документы (НДФЛ, счета, квитанции, акты, договоры).",
							},
						};
					}

					if (
						clinicalDocKinds.has(document.kind) &&
						!access.hasClinicalAccess &&
						!isReceptionistAllowedPrimaryDoc(document.kind, identity.role)
					) {
						return {
							status: 403 as const,
							body: {
								error: "PermissionDenied",
								permission: "clinical.document.read",
								role: identity.role,
								message:
									"Доступ к медицинской тайне в документе ограничен 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
							},
						};
					}

					const patient = await getPatientByIdFromDb(orgId, document.patientId, tx);
					if (patient?.status === "archived" && !access.hasClinicalAccess) {
						return {
							status: 403 as const,
							body: {
								error: "PermissionDenied",
								permission: "patients.archived.read",
								role: identity.role,
								message:
									"Отказ в доступе к документам архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение данных списанного в архив пациента неклиническим персоналом запрещено.",
							},
						};
					}
				}

				return { status: 200 as const, document };
			});

			if (readOutcome.status !== 200) {
				return reply.code(readOutcome.status).send(readOutcome.body);
			}

			const { document } = readOutcome;

			// Аудит доступа к медицинскому документу (вне READ ONLY TX)
			if (clinicalDocKinds.has(document.kind)) {
				await auditMedicalAccessFromRequest(request, {
					organizationId: orgId,
					patientId: document.patientId,
					action: "READ_CLINICAL_DOCUMENT",
					diagnosis: document.title,
				});
			}

			return reply.send({
				success: true,
				document: toPublicGeneratedDocument(document),
			});
		},
	});
}
