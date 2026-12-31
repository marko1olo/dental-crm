import { voidDocumentSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	getDocumentById,
	voidGeneratedDocumentInDb,
} from "../../db/documentQuery.js";
import { settleRefundedPaymentsForPatient } from "../../documents/refundSettlement.js";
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
} from "./query.js";
import {
	repairMojibakeDeep,
	repairMojibakeText,
} from "../../text/repairMojibake.js";
import {
	apiError,
	documentVoidValidationMessage,
	toPublicGeneratedDocument,
} from "./shared.js";

const documentIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

export async function register(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/documents/:id/void",
		permission: { anyOf: ["clinical.write", "patients.write", "finance.write"] },
		idempotency: "optional_header",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
			const parsedParams = documentIdParamsSchema.safeParse(req.params);
			if (!parsedParams.success) {
				return reply
					.code(400)
					.send(
						apiError("Некорректный идентификатор документа (ожидается UUID)"),
					);
			}
			const { id } = parsedParams.data;
			const existing = await getDocumentById(orgId, id, tx);
			if (!existing) {
				return reply.code(404).send(apiError("Документ не найден"));
			}

			const staffRole = principal?.role ?? req.user?.role ?? null;
			if (isMarketerDocumentRole(staffRole) || isCallCenterDocumentRole(staffRole)) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.void",
					role: staffRole,
					message:
						"Сотрудники маркетинга и колл-центра не имеют права аннулировать документы пациентов (152-ФЗ / 323-ФЗ).",
				});
			}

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
					!ACCOUNTANT_ALLOWED_DOC_KINDS.has(existing.kind)
				) {
					return reply.code(403).send({
						error: "PermissionDenied",
						permission: "clinical.document.void",
						role: staffRole,
						message:
							"Бухгалтер и финансовый персонал могут аннулировать только налоговые и финансовые документы (НДФЛ, счета, квитанции, акты, договоры, сметы).",
					});
				}
			}
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal?.clinicalRole ?? null,
				canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
				isMedicalWorker: principal?.isMedicalWorker,
			});
			if (clinicalDocKinds.has(existing.kind) && !evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.document.void",
					role: staffRole,
					message:
						"Аннулирование медицинских документов ограничено 323-ФЗ и 152-ФЗ: требуются права клинического персонала (врач / главный врач).",
				});
			}

			const parsedVoidInput = voidDocumentSchema.safeParse(req.body);
			if (!parsedVoidInput.success) {
				return reply.code(400).send({
					error: "DocumentVoidValidationFailed",
					message: repairMojibakeText(documentVoidValidationMessage),
				});
			}

			const voidAttestationInput = repairMojibakeDeep(
				parsedVoidInput.data.voidAttestation,
			);
			const correctionDocumentId =
				voidAttestationInput.correctionDocumentId ?? null;
			if (correctionDocumentId === id) {
				return reply
					.code(409)
					.send(
						apiError("Документ не может ссылаться на себя как на исправление."),
					);
			}
			if (existing.status === "voided") {
				return reply.code(409).send(apiError("Документ уже аннулирован."));
			}
			if (existing.status !== "issued") {
				return reply
					.code(409)
					.send(
						apiError(
							"Аннулировать можно только выданный документ. Черновик достаточно удалить или изменить.",
						),
					);
			}

			if (correctionDocumentId) {
				const correctionDocument = await getDocumentById(
					orgId,
					correctionDocumentId,
					tx,
				);
				if (
					!correctionDocument ||
					correctionDocument.organizationId !== existing.organizationId ||
					correctionDocument.patientId !== existing.patientId ||
					correctionDocument.status !== "issued"
				) {
					return reply
						.code(409)
						.send(
							apiError(
								"Исправляющий документ должен быть ВЫДАН, относиться к тому же пациенту и той же клинике.",
							),
						);
				}
			}

			const voidedAt = new Date().toISOString();
			const voidedDoc = await voidGeneratedDocumentInDb(orgId, id, {
				voidedByUserId: principal?.userId ?? null,
				voidedAt,
				voidAttestation: {
					...voidAttestationInput,
					voidedAt,
				},
				tx,
			});
			if (voidedDoc && voidedDoc.kind === "payment_refund_correction_request") {
				const settlement = await settleRefundedPaymentsForPatient(
					orgId,
					voidedDoc.patientId,
					tx,
				);
				req.log.info(
					{ documentId: voidedDoc.id, restoredPaymentIds: settlement.restored },
					"аннулирование заявления на возврат сведено с кассой",
				);
			}
			const document = voidedDoc;

			if (!document) {
				return reply
					.code(409)
					.send(apiError("Статус документа нельзя изменить."));
			}

			return reply.send(toPublicGeneratedDocument(document));
		},
	});
}
