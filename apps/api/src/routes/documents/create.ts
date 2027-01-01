import { createDocumentSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { getPaymentsByPatientIdInDb } from "../../db/billingQuery.js";
import { getTreatmentPlanItemsForPatient } from "../../db/clinicalQuery.js";
import {
	createGeneratedDocumentInDb,
	getDocumentsByPatientId,
	treatmentItemRubAmounts,
} from "../../db/documentQuery.js";
import { getPatientByIdFromDb } from "../../db/patientsQuery.js";
import { getVisitByIdInDb } from "../../db/visitsQuery.js";
import {
	paidAmountRubForDocument,
	paymentReceiptSelectionErrorForDocument,
	paymentRefundCorrectionSelectionErrorForDocument,
	plannedAmountRubForDocument,
	taxPaymentSelectionErrorForDocument,
	validateDocumentCreation,
} from "../../documents/guards.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
} from "../../security/permissions.js";
import {
	repairMojibakeDeep,
	repairMojibakeText,
} from "../../text/repairMojibake.js";
import {
	apiError,
	documentCreateValidationMessageForRequest,
	toPublicGeneratedDocument,
} from "./shared.js";
import {
	ACCOUNTANT_ALLOWED_DOC_KINDS,
	clinicalDocKinds,
	isAccountantDocumentRole,
	isCallCenterDocumentRole,
	isMarketerDocumentRole,
	isReceptionistAllowedPrimaryDoc,
} from "./query.js";

export async function register(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/documents",
		permission: { anyOf: ["clinical.write", "patients.write", "finance.write"] },
		idempotency: "optional_header",
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
			// 152-ФЗ / 323-ФЗ: Создание документов запрещено маркетологам и операторам колл-центра
			const staffRole = principal?.role ?? req.user?.role ?? null;
			if (isMarketerDocumentRole(staffRole) || isCallCenterDocumentRole(staffRole)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.write",
					role: staffRole,
					message:
						"Сотрудники маркетинга и колл-центра не имеют права создавать документы пациентов (152-ФЗ / 323-ФЗ).",
				});
			}

			const parsedInput = createDocumentSchema.safeParse(req.body);
			if (!parsedInput.success) {
				return reply.code(400).send({
					error: "DocumentValidationFailed",
					message: repairMojibakeText(
						documentCreateValidationMessageForRequest(req.body),
					),
				});
			}
			const input = repairMojibakeDeep(parsedInput.data);

			const isStaffScoped =
				principal?.authMode === "staff_token" ||
				(principal?.authMode === "demo_showcase" && Boolean(principal.userId));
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
					!ACCOUNTANT_ALLOWED_DOC_KINDS.has(input.kind)
				) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.document.write",
						role: staffRole,
						message:
							"Бухгалтер и финансовый персонал могут создавать только налоговые и финансовые документы (НДФЛ, счета, квитанции, акты, договоры, сметы).",
					});
				}
			}

			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (
				clinicalDocKinds.has(input.kind) &&
				!evalAccess.hasClinicalAccess &&
				!isReceptionistAllowedPrimaryDoc(input.kind, staffRole)
			) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.write",
					role: staffRole,
					message:
						"Создание медицинских документов ограничено 323-ФЗ и 152-ФЗ: требуются права клинического персонала (врач / ассистент).",
				});
			}

			const patient = await getPatientByIdFromDb(orgId, input.patientId, tx);
			const visit = input.visitId
				? await getVisitByIdInDb(orgId, input.visitId, tx)
				: null;
			const patientPayments = await getPaymentsByPatientIdInDb(
				orgId,
				input.patientId,
				tx,
			);
			const patientPlanItems = await getTreatmentPlanItemsForPatient(
				orgId,
				input.patientId,
				tx,
			);
			const patientDocuments = await getDocumentsByPatientId(
				orgId,
				input.patientId,
				tx,
			);

			const validation = validateDocumentCreation(input, {
				patient: patient
					? {
							...patient,
							isAnonymous: patient.isAnonymous ?? null,
						}
					: null,
				visit: visit
					? {
							id: visit.id,
							patientId: visit.patientId,
						}
					: null,
				paidAmountRub: paidAmountRubForDocument(
					input.kind,
					input,
					patientPayments,
				),
				plannedAmountRub: plannedAmountRubForDocument(
					input.kind,
					input,
					patientPlanItems.map((item) => ({
						...item,
						...treatmentItemRubAmounts(item),
						quantity: Number(item.quantity),
					})),
				),
				taxPaymentSelectionError: taxPaymentSelectionErrorForDocument(
					input,
					patientPayments,
				),
				paymentReceiptSelectionError: paymentReceiptSelectionErrorForDocument(
					input,
					patientPayments,
				),
				paymentRefundCorrectionSelectionError:
					paymentRefundCorrectionSelectionErrorForDocument(
						input,
						patientPayments,
						patientDocuments,
					),
			});
			if (!validation.ok) {
				if (
					validation.code === "TaxPayerRequisitesRequiredError" ||
					validation.code === "TaxDeductionIdentificationRequiredError"
				) {
					return reply.code(422).send({
						error: "TaxPayerRequisitesRequiredError",
						message: validation.error,
					});
				}
				return reply.code(validation.statusCode).send(apiError(validation.error));
			}

			const document = await createGeneratedDocumentInDb(orgId, {
				...validation.input,
				tx,
			});
			return reply.code(201).send(toPublicGeneratedDocument(document));
		},
	});
}
