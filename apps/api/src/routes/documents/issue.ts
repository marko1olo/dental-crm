import { createHash } from "node:crypto";
import {
	issueDocumentSchema,
	type TaxXmlSnapshot,
} from "@dental/shared";
import { rublesToKopecks } from "@dental/shared/money";
import { sanitizeConsentSignatureSvg } from "../../utils/signatureSvgSanitize.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute } from "../../core/routeFactories.js";
import { getPaymentsByPatientIdInDb } from "../../db/billingQuery.js";
import {
	getDocumentById,
	getDocumentsByPatientId,
	issueGeneratedDocumentInDb,
} from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { paymentRefundCorrectionSelectionErrorForDocument } from "../../documents/guards.js";
import { settleRefundedPaymentsForPatient } from "../../documents/refundSettlement.js";
import { syncDocumentToPatientConsent } from "../consents/queries.js";
import {
	documentIssueBlockReason,
	renderDocumentHtml,
} from "../../documents/renderDocument.js";
import {
	buildTaxPaymentSnapshotForIssue,
	taxDocumentDuplicateSensitive,
	taxDocumentUsesPaymentSnapshot,
} from "../../documents/taxPaymentSnapshot.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
} from "../../security/permissions.js";
import {
	ACCOUNTANT_ALLOWED_DOC_KINDS,
	clinicalDocKinds,
	isAccountantDocumentRole,
	isCallCenterDocumentRole,
	isMarketerDocumentRole,
	isReceptionistAllowedPrimaryDoc,
} from "./query.js";
import {
	repairMojibakeDeep,
	repairMojibakeText,
} from "../../text/repairMojibake.js";
import {
	apiError,
	buildKnd1151156Xml,
	buildMedicalDocumentReleaseJournalEntry,
	resolveEffectiveTaxOfficeCode,
	documentIssueChainBlockReason,
	documentIssueValidationMessage,
	findIssuedDuplicateTaxCertificate,
	frozenTaxXmlClinicProfile,
	frozenTaxXmlPatient,
	frozenTaxXmlPayments,
	resolveDocumentRenderContext,
	taxSnapshotDocument,
	taxXmlSourceSnapshotForIssue,
	taxXmlSourceSnapshotSha256,
	toPublicGeneratedDocument,
} from "./shared.js";

const documentIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export async function register(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/documents/:id/issue",
		permission: { anyOf: ["clinical.write", "patients.write", "finance.write"] },
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ principal, organizationId: orgId, runReadTx, runWriteTx, request, reply }) => {
			const parsedParams = documentIdParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply
					.code(400)
					.send(
						apiError("Некорректный идентификатор документа (ожидается UUID)"),
					);
			}
			const { id } = parsedParams.data;

			const earlyParsedIssueInput = issueDocumentSchema.safeParse(request.body);
			if (!earlyParsedIssueInput.success) {
				return reply.code(400).send({
					error: "DocumentIssueValidationFailed",
					message: repairMojibakeText(documentIssueValidationMessage),
				});
			}

			const sanitizedSignatureSvg = sanitizeConsentSignatureSvg(
				earlyParsedIssueInput.data.signatureSvg,
			);
			if (!sanitizedSignatureSvg.ok) {
				return reply.code(400).send({
					error: "DocumentIssueValidationFailed",
					message: sanitizedSignatureSvg.message,
				});
			}

			const staffRole = principal?.role ?? request.user?.role ?? null;
			if (isMarketerDocumentRole(staffRole) || isCallCenterDocumentRole(staffRole)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.issue",
					role: staffRole,
					message:
						"Сотрудники маркетинга и колл-центра не имеют права выпускать документы пациентов (152-ФЗ / 323-ФЗ).",
				});
			}

			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});

			const isStaffScoped =
				principal?.authMode === "staff_token" ||
				(principal?.authMode === "demo_showcase" && Boolean(principal.userId));

			const prep = await runReadTx(async (tx) => {
				const existing = await getDocumentById(orgId, id, tx);
				if (!existing) {
					return { kind: "error" as const, status: 404, body: apiError("Документ не найден") };
				}

				if (isStaffScoped && staffRole) {
					const overrides = await fetchRoleMatrixOverrides(orgId, tx);
					const clinicalCtx = {
						clinicalRole: principal.clinicalRole ?? null,
						canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
						isMedicalWorker: principal.isMedicalWorker,
					};
					const hasClinicalOrPatientsWrite =
						roleHasPermissionWithOverrides(staffRole, "clinical.write", overrides, clinicalCtx) ||
						roleHasPermissionWithOverrides(staffRole, "patients.write", overrides, clinicalCtx);
					if (
						(isAccountantDocumentRole(staffRole) || !hasClinicalOrPatientsWrite) &&
						!ACCOUNTANT_ALLOWED_DOC_KINDS.has(existing.kind)
					) {
						return {
							kind: "error" as const,
							status: 403,
							body: {
								error: "PermissionDenied",
								permission: "clinical.document.issue",
								role: staffRole,
								message:
									"Бухгалтер и финансовый персонал могут выпускать только налоговые и финансовые документы (НДФЛ, счета, квитанции, акты, договоры, сметы).",
							},
						};
					}
				}

				if (
					clinicalDocKinds.has(existing.kind) &&
					!evalAccess.hasClinicalAccess &&
					!isReceptionistAllowedPrimaryDoc(existing.kind, staffRole)
				) {
					return {
						kind: "error" as const,
						status: 403,
						body: {
							error: "PermissionDenied",
							permission: "clinical.document.issue",
							role: staffRole,
							message:
								"Выдача клинических медицинских документов доступна только медицинскому персоналу (врачу или ассистенту).",
						},
					};
				}
				if (existing.status === "voided") {
					return {
						kind: "error" as const,
						status: 409,
						body: apiError("Аннулированный документ нельзя выдать."),
					};
				}
				if (existing.status === "issued") {
					return { kind: "error" as const, status: 409, body: apiError("Документ уже выдан.") };
				}

				const patient = await getPatientByIdFromDb(orgId, existing.patientId, tx);
				if (!patient) {
					return { kind: "error" as const, status: 404, body: apiError("Пациент не найден") };
				}
				if (patient.status === "archived" && !evalAccess.hasClinicalAccess) {
					return {
						kind: "error" as const,
						status: 403,
						body: {
							error: "PermissionDenied",
							permission: "patients.archived.read",
							role: staffRole,
							message:
								"Отказ в доступе к документам архивированного пациента (152-ФЗ / 323-ФЗ ст. 13).",
						},
					};
				}

				const patientPayments =
					taxDocumentUsesPaymentSnapshot(existing.kind) ||
					taxDocumentDuplicateSensitive(existing.kind)
						? await getPaymentsByPatientIdInDb(orgId, existing.patientId, tx)
						: [];
				const resolvedClinicTz =
					taxDocumentUsesPaymentSnapshot(existing.kind) ||
					existing.kind === "tax_deduction_certificate"
						? await clinicTimeZone(orgId, tx)
						: undefined;
				const taxPaymentSnapshot = taxDocumentUsesPaymentSnapshot(existing.kind)
					? buildTaxPaymentSnapshotForIssue(
							existing,
							patientPayments,
							await getDocumentsByPatientId(orgId, existing.patientId, tx),
							resolvedClinicTz,
						)
					: null;
				if (taxDocumentUsesPaymentSnapshot(existing.kind) && !taxPaymentSnapshot) {
					const duplicateTaxCertificate = await findIssuedDuplicateTaxCertificate(
						existing,
						patientPayments,
						tx,
					);
					if (duplicateTaxCertificate) {
						return {
							kind: "error" as const,
							status: 409,
							body: apiError(
								"За этот налоговый год и этого налогоплательщика уже выдана налоговая справка. Справка должна быть годовой; сначала аннулируйте или корректно оформите предыдущую справку.",
							),
						};
					}
					return {
						kind: "error" as const,
						status: 409,
						body: apiError(
							"Для налогового документа нет новых оплаченных фискальных чеков за выбранный год.",
						),
					};
				}

				const issueCandidate = taxSnapshotDocument(existing, taxPaymentSnapshot);
				const renderContext = await resolveDocumentRenderContext(
					orgId,
					existing.patientId,
					request.log,
					tx,
				);
				const chainBlockReason =
					await documentIssueChainBlockReason(issueCandidate, tx);
				if (chainBlockReason) {
					return { kind: "error" as const, status: 409, body: apiError(chainBlockReason) };
				}
				const blockReason = documentIssueBlockReason(
					issueCandidate,
					patient,
					renderContext,
				);
				if (blockReason) {
					return { kind: "error" as const, status: 409, body: apiError(blockReason) };
				}

				if (issueCandidate.kind === "payment_refund_correction_request") {
					const refundPayments = await getPaymentsByPatientIdInDb(orgId, existing.patientId, tx);
					const refundDocuments = await getDocumentsByPatientId(orgId, existing.patientId, tx);
					const refundLimitError = paymentRefundCorrectionSelectionErrorForDocument(
						issueCandidate,
						refundPayments,
						refundDocuments,
						existing.id,
					);
					if (refundLimitError) {
						return { kind: "error" as const, status: 409, body: apiError(refundLimitError) };
					}
				}
				const duplicateTaxCertificate = await findIssuedDuplicateTaxCertificate(
					issueCandidate,
					patientPayments,
					tx,
				);
				if (duplicateTaxCertificate) {
					return {
						kind: "error" as const,
						status: 409,
						body: apiError(
							"За этот налоговый год и этого налогоплательщика уже выдана налоговая справка. Справка должна быть годовой; сначала аннулируйте или корректно оформите предыдущую справку.",
						),
					};
				}

				return {
					kind: "ok" as const,
					patient,
					taxPaymentSnapshot,
					issueCandidate,
					renderContext,
					resolvedClinicTz,
					taxOfficeCode: await resolveEffectiveTaxOfficeCode(orgId, tx),
				};
			});

			if (prep.kind === "error") {
				return reply.code(prep.status).send(prep.body);
			}

			const {
				patient,
				taxPaymentSnapshot,
				issueCandidate,
				renderContext,
				resolvedClinicTz,
				taxOfficeCode,
			} = prep;
			const parsedIssueInput = earlyParsedIssueInput;

			const signatureAttestation = repairMojibakeDeep(
				parsedIssueInput.data.signatureAttestation,
			);
			const issuedAt = new Date().toISOString();
			const releaseJournalEntry = await buildMedicalDocumentReleaseJournalEntry(
				issueCandidate,
				issuedAt,
				signatureAttestation,
			);
			const taxXmlSourceSnapshot = taxXmlSourceSnapshotForIssue(
				issueCandidate,
				patient,
				taxPaymentSnapshot,
				issuedAt,
				renderContext?.clinicProfile,
				resolvedClinicTz,
			);
			let taxXmlSnapshot: TaxXmlSnapshot | null = null;
			let taxXmlStatus: "ready" | "unavailable" | undefined;
			let taxXmlWarning: string | undefined;
			if (issueCandidate.kind === "tax_deduction_certificate" && taxXmlSourceSnapshot) {
				const xmlPatient = frozenTaxXmlPatient(issueCandidate, patient);
				const xmlClinicProfile = frozenTaxXmlClinicProfile(
					issueCandidate,
					renderContext?.clinicProfile ?? taxXmlSourceSnapshot.clinicProfile,
				);
				const xmlPayments = frozenTaxXmlPayments(
					issueCandidate,
					renderContext?.payments ?? [],
				);
				const xmlResult = buildKnd1151156Xml(issueCandidate, xmlPatient, {
					clinicProfile: xmlClinicProfile,
					payments: xmlPayments,
					taxOfficeCode,
				});
				if (xmlResult.ok) {
					const xmlSourceSha256 = taxXmlSourceSnapshotSha256(taxXmlSourceSnapshot);
					taxXmlSnapshot = {
						fileName: xmlResult.fileName,
						xml: xmlResult.xml,
						taxOfficeCode: (taxOfficeCode ?? "").replace(/\D+/g, ""),
						sourceSnapshotSha256: xmlSourceSha256 ?? "",
						createdAt: issuedAt,
						sha256: createHash("sha256").update(xmlResult.xml).digest("hex"),
					};
					taxXmlStatus = "ready";
				} else {
					taxXmlStatus = "unavailable";
					taxXmlWarning = xmlResult.error;
					request.log.warn(
						{ documentId: id, statusCode: xmlResult.statusCode, reason: xmlResult.error },
						"[documents/issue] Не удалось сформировать XML КНД 1151156 при выдаче справки",
					);
				}
			} else if (issueCandidate.kind === "tax_deduction_certificate") {
				taxXmlStatus = "unavailable";
				taxXmlWarning =
					"Не удалось подготовить снимок данных клиники и пациента для выгрузки XML справки.";
				request.log.warn(
					{ documentId: id, reason: "missing_tax_xml_source_snapshot" },
					"[documents/issue] Пропущена сборка XML КНД 1151156: отсутствует снимок данных клиники/пациента",
				);
			}

			const issuedDocumentCandidate = {
				...issueCandidate,
				status: "issued" as const,
				issuedAt,
				signatureAttestation,
				releaseJournalEntry,
				taxXmlSourceSnapshot,
				taxXmlSnapshot,
			};
			const issuedHtml = renderDocumentHtml(
				issuedDocumentCandidate,
				patient,
				renderContext,
			);

			const document = await runWriteTx(async (tx) => {
				const issuedDoc = await issueGeneratedDocumentInDb(orgId, id, {
					issuedByUserId: principal?.userId ?? null,
					issuedAt,
					releaseJournalEntry,
					snapshotHtml: issuedHtml,
					signatureAttestation,
					signatureSvg: sanitizedSignatureSvg.value ?? null,
					taxPaymentSnapshot,
					taxXmlSourceSnapshot,
					taxXmlSnapshot,
					totalAmountKopecks: taxPaymentSnapshot
						? (issueCandidate.totalAmountRub != null ? rublesToKopecks(issueCandidate.totalAmountRub) : null)
						: issueCandidate.totalAmountKopecks,
					tx,
				});
				if (!issuedDoc) {
					return null;
				}

				if (issuedDoc.kind === "payment_refund_correction_request") {
					const settlement = await settleRefundedPaymentsForPatient(
						orgId,
						issuedDoc.patientId,
						tx,
					);
					request.log.info(
						{
							documentId: issuedDoc.id,
							refundedPaymentIds: settlement.refunded,
							partiallyRefundedPaymentIds: settlement.partiallyRefunded.map(
								(item) => item.paymentId,
							),
						},
						"возврат сведён с кассой при выдаче заявления",
					);
				}

				const consentKinds = new Set([
					"informed_consent",
					"procedure_specific_consent_packet",
					"anesthesia_consent_log",
					"personal_data_processing_consent",
					"minor_legal_representative_consent",
					"photo_video_consent",
					"medical_intervention_refusal",
				]);
				if (consentKinds.has(issuedDoc.kind)) {
					await syncDocumentToPatientConsent(
						orgId,
						issuedDoc.patientId,
						issuedDoc.kind,
						issuedDoc.id,
						new Date(issuedAt),
						tx,
					);
				}

				return issuedDoc;
			});

			if (!document) {
				return reply
					.code(409)
					.send(apiError("Статус документа нельзя изменить."));
			}

			const publicDoc = toPublicGeneratedDocument(document);
			return reply.send({
				...publicDoc,
				...(taxXmlStatus !== undefined ? { taxXmlStatus } : {}),
				...(taxXmlWarning !== undefined ? { taxXmlWarning } : {}),
			});
		},
	});
}
