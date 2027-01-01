import {
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	type LegalSignatureClass,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import {
	getDocumentById,
	readIssuedDocumentSnapshot,
} from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { generatedDocuments } from "../../db/schema.js";
import { renderDocumentHtml } from "../../documents/renderDocument.js";
import { getRequestIdentity } from "../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { requireVerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	freezeDocumentPdfOffTx,
	MedLegalDomainError,
	readFrozenDocumentPdfOffTx,
	renderAndSaveStampedPdfOffTx,
} from "../../services/medlegal/signingEngine/index.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { extractPortalPatient } from "../portal/portalAuthStore.js";
import { clinicalDocKinds, isReceptionistAllowedPrimaryDoc, PORTAL_ALLOWED_DOC_KINDS } from "./query.js";
import {
	apiError,
	applySignatureStampIfSigned,
	documentAttachmentFileName,
	documentHasIssuedArchiveMetadata,
	issuedArchiveIntegrityError,
	renderIssuedHtmlToPdf,
	resolveDocumentRenderContext,
} from "./shared.js";

const documentPdfParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const documentPdfQuerySchema = z
	.object({
		stamped: z.enum(["0", "1", "true", "false"]).optional(),
		variant: z.enum(["stamped", "original"]).optional(),
	})
	.strict();

export function resolveLegalSignatureClass(
	value: string | null | undefined,
): LegalSignatureClass {
	switch (value) {
		case "pep_63fz_sms":
		case "pep_63fz_portal":
		case "pep_esia_10fz":
		case "ukep_63fz_crypto":
		case "une_63fz_crypto":
		case "handwritten_paper_scan":
		case "touch_vector_advisory":
			return value;
		default:
			throw new MedLegalDomainError(
				422,
				"unknown_legal_signature_class",
				`Неизвестный класс юридической подписи документа «${value ?? "—"}»: печатная форма с печатью не выдаётся.`,
				{ legalSignatureClass: value ?? null },
			);
	}
}

export function buildPdfContentDispositionHeader(
	utf8Filename: string,
	asciiFallbackFilename: string,
): string {
	const safeAscii = asciiFallbackFilename.replace(/[^a-zA-Z0-9._-]+/g, "-");
	const encodedUtf8 = encodeURIComponent(utf8Filename);
	return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`;
}

export function buildTreatmentPlanPdfDispositionHeader(
	documentId: string,
	patientFullName: string | null | undefined,
	clinicTz: string | null,
): string {
	const patientNameSlug = (patientFullName ?? "patient")
		.toLowerCase()
		.replace(/[^a-zа-яё0-9]+/gi, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40);
	const dateSlug = formatDateKeyInTimeZone(
		new Date(),
		resolveValidIanaTimeZone(clinicTz),
	);
	const shortDocCode = formatShortEntityCode(documentId, 8).toLowerCase();
	const utf8Filename = `plan-${patientNameSlug || shortDocCode}-${dateSlug}.pdf`;
	const asciiFallbackFilename = `plan-${shortDocCode}-${dateSlug}.pdf`;
	return buildPdfContentDispositionHeader(utf8Filename, asciiFallbackFilename);
}

export async function register(app: FastifyInstance) {
	const pdfAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	} as const;

	// ────────────────────────────────────────────────────────────
	// GET /api/documents/:id/pdf  — issued documents (signed archive)
	// Чтение идёт под READ ONLY транзакцией, которая закрывается до печати PDF.
	// ────────────────────────────────────────────────────────────
	definePublicRoute(app, {
		method: "GET",
		path: "/api/documents/:id/pdf",
		handler: async ({ request, reply }) => {
			const portalPatient = await extractPortalPatient(request);
			let orgId = portalPatient?.organizationId;
			if (!orgId) {
				const principal = await requireVerifiedPrincipal(
					request,
					reply,
					{ anyOf: ["clinical.read", "patients.read"] },
					pdfAuthOptions,
				);
				if (!principal) return reply;
				orgId = principal.organizationId;
			}
			const parsedParams = documentPdfParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply
					.code(400)
					.send(
						apiError("Некорректный идентификатор документа (ожидается UUID)"),
					);
			}
			const { id } = parsedParams.data;
			const identity = getRequestIdentity(request);
			const access = evaluateClinicalAccess(identity.role, {
				clinicalRole: identity.clinicalRole ?? null,
				canSignMedicalRecords: identity.canSignMedicalRecords ?? false,
				specialties: identity.specialties ?? null,
			});

			const initialSources = await withTenantReadCtx(orgId, async (tx) => {
				const loadedDoc = await getDocumentById(orgId, id, tx);
				if (!loadedDoc) return { document: null, patient: null, clinicTz: null };
				const loadedPatient = await getPatientByIdFromDb(
					orgId,
					loadedDoc.patientId,
					tx,
				);
				const clinicTz = await clinicTimeZone(orgId, tx);
				return {
					document: loadedDoc,
					patient: loadedPatient ?? null,
					clinicTz,
				};
			});
			const document = initialSources.document;
			if (!document) {
				return reply.code(404).send(apiError("Документ не найден"));
			}

			if (portalPatient) {
				if (document.patientId !== portalPatient.patientId) {
					return reply
						.code(403)
						.send(apiError("Доступ к документам другого пациента запрещен (152-ФЗ / BOLA)"));
				}
				if (
					document.status !== "issued" ||
					!PORTAL_ALLOWED_DOC_KINDS.has(document.kind)
				) {
					return reply
						.code(404)
						.send(apiError("Документ не найден или недоступен в личном кабинете."));
				}
			} else if (clinicalDocKinds.has(document.kind)) {
				if (
					!access.hasClinicalAccess &&
					!isReceptionistAllowedPrimaryDoc(document.kind, identity.role)
				) {
					return reply.code(403).send(apiError("Доступ к медицинской тайне ограничен 152-ФЗ и 323-ФЗ: требуются права клинического персонала."));
				}
			}
			if (!initialSources.patient) {
				return reply.code(404).send(apiError("Пациент не найден"));
			}
			if (
				!portalPatient &&
				initialSources.patient.status === "archived" &&
				!access.hasClinicalAccess
			) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "patients.archived.read",
					message: "Доступ к документам архивного пациента разрешён только клиническому персоналу.",
				});
			}

			await auditMedicalAccessFromRequest(request, {
				organizationId: orgId,
				patientId: document.patientId,
				action:
					document.kind === "treatment_plan"
						? "EXPORT_TREATMENT_PLAN_PDF"
						: "EXPORT_MEDICAL_DOCUMENT_PDF",
				diagnosis: document.title,
			});
			if (document.status === "voided") {
				return reply
					.code(409)
					.send(apiError("Документ аннулирован: печатная форма недоступна."));
			}

			const parsedQuery = documentPdfQuerySchema.safeParse(request.query ?? {});
			if (!parsedQuery.success) {
				return reply
					.code(400)
					.send(apiError("Некорректные параметры запроса PDF-документа."));
			}
			const wantStamped =
				parsedQuery.data.stamped === "1" ||
				parsedQuery.data.stamped === "true" ||
				parsedQuery.data.variant === "stamped";

			if (document.frozenPdfPath && document.frozenPdfSha256) {
				try {
					if (wantStamped && document.stampedPdfPath && document.stampedPdfSha256) {
						const stampedBytes = await readFrozenDocumentPdfOffTx(
							document.stampedPdfPath,
							document.stampedPdfSha256,
						);
						return reply
							.header(
								"Content-Disposition",
								`attachment; filename="${documentAttachmentFileName(document, "pdf")}"`,
							)
							.type("application/pdf")
							.send(stampedBytes);
					}
					if (!wantStamped) {
						const frozenBytes = await readFrozenDocumentPdfOffTx(
							document.frozenPdfPath,
							document.frozenPdfSha256,
						);
						return reply
							.header(
								"Content-Disposition",
								`attachment; filename="${documentAttachmentFileName(document, "pdf")}"`,
							)
							.type("application/pdf")
							.send(frozenBytes);
					}
				} catch (err: unknown) {
					if (err instanceof MedLegalDomainError && err.statusCode === 409) {
						return reply.code(409).send(apiError(err.message));
					}
					throw err;
				}
			}

			if (document.status === "issued") {
				if (!documentHasIssuedArchiveMetadata(document)) {
					return reply.code(409).send(apiError(issuedArchiveIntegrityError));
				}
			}

			if (document.status === "issued" && document.kind === "treatment_plan") {
				if (!document.signatureAttestation) {
					const issuedSnapshot = await readIssuedDocumentSnapshot(document);
					if (!issuedSnapshot) {
						return reply
							.code(409)
							.send(
								apiError(
									"Архив выданного документа не прошёл проверку целостности.",
								),
							);
					}
					const issuedResult = await renderIssuedHtmlToPdf(
						applySignatureStampIfSigned(
							document,
							issuedSnapshot,
							initialSources.clinicTz ?? undefined,
						),
					);
					if (!issuedResult.ok) {
						return reply.code(503).send(apiError(issuedResult.error));
					}
					return reply
						.header(
							"Content-Disposition",
							`attachment; filename="${documentAttachmentFileName(document, "pdf")}"`,
						)
						.type("application/pdf")
						.send(issuedResult.pdf);
				}
			}

			if (
				document.status === "issued" &&
				document.signatureAttestation &&
				documentHasIssuedArchiveMetadata(document)
			) {
				const issuedSnapshot = await readIssuedDocumentSnapshot(document);
				if (!issuedSnapshot) {
					return reply
						.code(409)
						.send(
							apiError(
								"Архив выданного документа не прошёл проверку целостности.",
							),
						);
				}
				if (issuedSnapshot) {
					try {
						const frozen = await freezeDocumentPdfOffTx({
							organizationId: orgId,
							documentId: document.id,
							html: issuedSnapshot,
							existingFrozenPdfPath: document.frozenPdfPath,
							existingFrozenPdfSha256: document.frozenPdfSha256,
						});
						if (!document.frozenPdfPath || !document.frozenPdfSha256) {
							await withTenantWriteCtx(orgId, (tx) =>
								tx
									.update(generatedDocuments)
									.set({
										frozenPdfPath: frozen.frozenPdfPath,
										frozenPdfSha256: frozen.frozenPdfSha256,
										frozenPdfSizeBytes: BigInt(frozen.frozenPdfSizeBytes),
									})
									.where(
										and(
											eq(generatedDocuments.organizationId, orgId),
											eq(generatedDocuments.id, document.id),
										),
									),
							);
						}
						if (wantStamped) {
							const resolvedSignerRole =
								document.signatureAttestation.recipientRole?.trim() ||
								identity.role?.trim() ||
								"unknown";
							const stamped = await renderAndSaveStampedPdfOffTx({
								organizationId: orgId,
								documentId: document.id,
								baseHtml: issuedSnapshot,
								frozenPdfPath: frozen.frozenPdfPath,
								frozenPdfSha256: frozen.frozenPdfSha256,
								signerName:
									document.signatureAttestation.recipientFullName ||
									"",
								signerRole: resolvedSignerRole,
								legalSignatureClass: resolveLegalSignatureClass(
									document.legalSignatureClass,
								),
								signedAtIso:
									document.signatureAttestation.signedAt ||
									new Date().toISOString(),
								certSerial: document.doctorCertSerial,
							});
							await withTenantWriteCtx(orgId, (tx) =>
								tx
									.update(generatedDocuments)
									.set({
										stampedPdfPath: stamped.stampedPdfPath,
										stampedPdfSha256: stamped.stampedPdfSha256,
									})
									.where(
										and(
											eq(generatedDocuments.organizationId, orgId),
											eq(generatedDocuments.id, document.id),
										),
									),
							);
							return reply
								.header(
									"Content-Disposition",
									`attachment; filename="${documentAttachmentFileName(document, "pdf")}"`,
								)
								.type("application/pdf")
								.send(stamped.pdfBuffer);
						}
						return reply
							.header(
								"Content-Disposition",
								`attachment; filename="${documentAttachmentFileName(document, "pdf")}"`,
							)
							.type("application/pdf")
							.send(frozen.pdfBuffer);
					} catch (err: unknown) {
						if (err instanceof MedLegalDomainError) {
							return reply.code(err.statusCode).send(apiError(err.message));
						}
						throw err;
					}
				}
			}

			if (document.status === "issued") {
				return reply
					.code(409)
					.send(
						apiError(
							"Архивная копия выданного документа отсутствует или не прошла проверку целостности.",
						),
					);
			}

			const draftSources = await withTenantReadCtx(orgId, async (tx) => {
				const draftPatient = await getPatientByIdFromDb(
					orgId,
					document.patientId,
					tx,
				);
				if (!draftPatient) return { patient: null, context: null, clinicTz: null };
				const context = await resolveDocumentRenderContext(
					orgId,
					document.patientId,
					request.log,
					tx,
				);
				if (document.kind === "treatment_plan") {
					const clinicTz = await clinicTimeZone(orgId, tx);
					return { patient: draftPatient, context, clinicTz };
				}
				return {
					patient: draftPatient,
					context,
					clinicTz: null,
				};
			});
			const patient = draftSources.patient;
			if (!patient || !draftSources.context) {
				return reply.code(404).send(apiError("Пациент не найден"));
			}

			const draftHtml = renderDocumentHtml(document, patient, draftSources.context);
			const result = await renderIssuedHtmlToPdf(
				applySignatureStampIfSigned(
					document,
					draftHtml,
					(draftSources.clinicTz ?? initialSources.clinicTz) ?? undefined,
				),
			);
			if (!result.ok) {
				return reply.code(503).send(apiError(result.error));
			}

			const contentDisposition =
				document.kind === "treatment_plan"
					? buildTreatmentPlanPdfDispositionHeader(
							document.id,
							patient.fullName,
							draftSources.clinicTz,
						)
					: `attachment; filename="${documentAttachmentFileName(document, "pdf")}"`;

			return reply
				.header("Content-Disposition", contentDisposition)
				.type("application/pdf")
				.send(result.pdf);
		},
	});
}
