import fs from "node:fs";
import {
	checkupCycleCompleteBodySchema,
	checkupCycleNoticeBodySchema,
	createEmkCopyRequestBodySchema,
	createJudicialDossierBodySchema,
	createOrthodonticHandoverActBodySchema,
	createWarrantyClaimBodySchema,
	evaluateWarrantyMissBodySchema,
	formatShortEntityCode,
	formalResponseBodySchema,
	issueEmkCopyRequestBodySchema,
	medicalExtractIssueBodySchema,
	publicReviewReplyBodySchema,
	vkkInvitationBodySchema,
	vkkProtocolGenerateBodySchema,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { warrantyClaims } from "../../db/schema.js";
import {
	createEmkCopyRequestInTx,
	createOrthodonticHandoverActInTx,
	createWarrantyClaimInTx,
	completeWarrantyCheckupCycleInTx,
	evaluateWarrantyCheckupMissInTx,
	finalizeEmkCopyIssueInTx,
	gatherJudicialDossierSourceInTx,
	getJudicialDossierByIdInTx,
	issueFormalReclamationResponseInTx,
	issueMedicalRecordExtractInTx,
	issueVkkProtocolInTx,
	listCertificateCyclesInTx,
	listEmkCopyRequestsInTx,
	listJudicialDossiersInTx,
	listOrthodonticHandoverActsInTx,
	loadEmkCopyExportSourceInTx,
	MedLegalDomainError,
	preparePublicReviewReplyInTx,
	recordJudicialDossierExportInTx,
	resolveJudicialDossierZipPath,
	sendVkkInvitationInTx,
	sendWarrantyCycleNoticeInTx,
	streamJudicialDossierZipOffTx,
	writeEmkCopyBundleOffTx,
} from "../../services/medlegal/index.js";
import { randomUUID } from "node:crypto";
import { MEDLEGAL_PERMISSIONS } from "./medlegalRbac.js";

const idParamsSchema = z.object({ id: z.string().uuid() }).strict();
const cycleIdParamsSchema = z.object({ cycleId: z.string().uuid() }).strict();
const patientOptionalQuerySchema = z
	.object({ patientId: z.string().uuid().optional() })
	.strict();

function handleMedLegalError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof MedLegalDomainError) {
		void reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
			...(err.details !== undefined ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
}

export async function registerL3MedLegalRoutes(
	app: FastifyInstance,
): Promise<void> {
	// ── 1. Dual-Contour Warranty Checkup Cycles & Claims ─────────────────
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/warranty/certificates/:id/cycles",
		permission: MEDLEGAL_PERMISSIONS.warrantyRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		paramsSchema: idParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				return await listCertificateCyclesInTx(tx, organizationId, params.id);
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/warranty/cycles/:cycleId/send-notice",
		permission: "communications.write",
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: cycleIdParamsSchema,
		bodySchema: checkupCycleNoticeBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, params, body }) =>
			sendWarrantyCycleNoticeInTx(tx, {
				organizationId,
				cycleId: params.cycleId,
				body,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/warranty/cycles/:cycleId/complete",
		permission: MEDLEGAL_PERMISSIONS.warrantyWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: cycleIdParamsSchema,
		bodySchema: checkupCycleCompleteBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, params, body }) =>
			completeWarrantyCheckupCycleInTx(tx, {
				organizationId,
				cycleId: params.cycleId,
				body,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/warranty/cycles/:cycleId/evaluate-miss",
		permission: MEDLEGAL_PERMISSIONS.warrantyWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: cycleIdParamsSchema,
		bodySchema: evaluateWarrantyMissBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, params, body }) =>
			evaluateWarrantyCheckupMissInTx(tx, {
				organizationId,
				cycleId: params.cycleId,
				actorUserId: principal.userId ?? null,
				notes: body.notes ?? null,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/warranty/claims",
		permission: MEDLEGAL_PERMISSIONS.warrantyWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createWarrantyClaimBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const res = await createWarrantyClaimInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});
			void reply.code(201);
			return res;
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/warranty/claims",
		permission: MEDLEGAL_PERMISSIONS.warrantyRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: patientOptionalQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const rows = await tx
				.select()
				.from(warrantyClaims)
				.where(
					query.patientId
						? and(
								eq(warrantyClaims.organizationId, organizationId),
								eq(warrantyClaims.patientId, query.patientId),
							)
						: eq(warrantyClaims.organizationId, organizationId),
				)
				.orderBy(desc(warrantyClaims.createdAt))
				.limit(100);
			return { claims: rows };
		},
	});

	// ── 2. 10-Day ZoZPP Reclamations: VKK Invitation & Formal Response ───
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/reclamations/:id/vkk-invitation",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: idParamsSchema,
		bodySchema: vkkInvitationBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, params, body }) =>
			sendVkkInvitationInTx(tx, {
				organizationId,
				reclamationId: params.id,
				actorUserId: principal.userId ?? null,
				body,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/reclamations/:id/formal-response",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: idParamsSchema,
		bodySchema: formalResponseBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, params, body }) =>
			issueFormalReclamationResponseInTx(tx, {
				organizationId,
				reclamationId: params.id,
				actorUserId: principal.userId ?? null,
				body,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/reclamations/:id/vkk-protocol",
		permission: MEDLEGAL_PERMISSIONS.vkkProtocolIssue,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: idParamsSchema,
		bodySchema: vkkProtocolGenerateBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, params, body }) =>
			issueVkkProtocolInTx(tx, {
				organizationId,
				reclamationId: params.id,
				actorUserId: principal.userId ?? null,
				body,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/reclamations/:id/medical-extract",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: idParamsSchema,
		bodySchema: medicalExtractIssueBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, params, body }) =>
			issueMedicalRecordExtractInTx(tx, {
				organizationId,
				reclamationId: params.id,
				actorUserId: principal.userId ?? null,
				body,
			}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/reclamations/:id/public-review-reply",
		permission: MEDLEGAL_PERMISSIONS.reclamationAdminAction,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "optional_header",
		paramsSchema: idParamsSchema,
		bodySchema: publicReviewReplyBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, params, body }) =>
			preparePublicReviewReplyInTx(tx, {
				organizationId,
				reclamationId: params.id,
				actorUserId: principal.userId ?? null,
				body,
			}),
	});

	// ── 3. Orthodontic Handover Acts (art. 32 ZoZPP, *Kopecks BIGINT) ────
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/orthodontics/handover-acts",
		permission: MEDLEGAL_PERMISSIONS.warrantyWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createOrthodonticHandoverActBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const res = await createOrthodonticHandoverActInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});
			void reply.code(201);
			return res;
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/orthodontics/handover-acts",
		permission: MEDLEGAL_PERMISSIONS.warrantyRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: patientOptionalQuerySchema,
		handler: async ({ tx, organizationId, query }) => ({
			acts: await listOrthodonticHandoverActsInTx(
				tx,
				organizationId,
				query.patientId,
			),
		}),
	});

	// ── 4. EMK Copy Requests Tracker (425n / 789n) ───────────────────────
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/emk-copy-requests",
		permission: MEDLEGAL_PERMISSIONS.emkCopyWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createEmkCopyRequestBodySchema,
		onHandlerError: handleMedLegalError,
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const created = await createEmkCopyRequestInTx(tx, {
				organizationId,
				actorUserId: principal.userId ?? null,
				body,
			});
			void reply.code(201);
			return { request: created };
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/emk-copy-requests",
		permission: MEDLEGAL_PERMISSIONS.emkCopyRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: patientOptionalQuerySchema,
		handler: async ({ tx, organizationId, query }) => ({
			requests: await listEmkCopyRequestsInTx(
				tx,
				organizationId,
				query.patientId,
			),
		}),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/emk-copy-requests/:id/issue",
		permission: MEDLEGAL_PERMISSIONS.emkCopyWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({
			organizationId,
			principal,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			const parsedParams = idParamsSchema.safeParse(request.params);
			const parsedBody = issueEmkCopyRequestBodySchema.safeParse(
				request.body ?? {},
			);
			if (!parsedParams.success || !parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры выдачи копии ЭМК.",
				});
			}

			try {
				const source = await runReadTx((tx) =>
					loadEmkCopyExportSourceInTx(tx, organizationId, parsedParams.data.id),
				);
				const watermarkLabel =
					parsedBody.data.watermarkLabel ??
					`КОПИЯ МЕДИЦИНСКОЙ ДОКУМЕНТАЦИИ ДЛЯ: ${source.reqRow.requesterFullName}`;
				const bundle = await writeEmkCopyBundleOffTx({
					organizationId,
					requestId: source.reqRow.id,
					watermarkLabel,
					source,
				});
				const updated = await runWriteTx((tx) =>
					finalizeEmkCopyIssueInTx(tx, {
						organizationId,
						requestId: source.reqRow.id,
						actorUserId: principal?.userId ?? null,
						body: parsedBody.data,
						watermarkLabel,
						bundle,
					}),
				);
				return reply.send({ request: updated });
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	// ── 5. Streaming Judicial Vault (Судебный Сейф) ──────────────────────
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/judicial-dossier",
		permission: MEDLEGAL_PERMISSIONS.judicialVaultBuild,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({
			organizationId,
			principal,
			runReadTx,
			runWriteTx,
			request,
			reply,
		}) => {
			const parsedBody = createJudicialDossierBodySchema.safeParse(
				request.body,
			);
			if (!parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры сборки судебного сейфа.",
					details: parsedBody.error.issues,
				});
			}

			try {
				const dossierId = randomUUID();
				const source = await runReadTx((tx) =>
					gatherJudicialDossierSourceInTx(tx, {
						organizationId,
						body: parsedBody.data,
					}),
				);
				const zipResult = await streamJudicialDossierZipOffTx({
					organizationId,
					dossierId,
					body: parsedBody.data,
					source,
				});
				const created = await runWriteTx((tx) =>
					recordJudicialDossierExportInTx(tx, {
						dossierId,
						organizationId,
						patientId: parsedBody.data.patientId,
						actorUserId: principal?.userId ?? null,
						body: parsedBody.data,
						auditChainCheck: source.auditChainCheck,
						zipResult,
					}),
				);
				return reply.code(201).send({
					dossier: created,
					auditChainCheck: source.auditChainCheck,
					downloadUrl: `/api/medlegal/judicial-dossier/${created.id}/download`,
				});
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/judicial-dossier",
		permission: MEDLEGAL_PERMISSIONS.judicialVaultRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: patientOptionalQuerySchema,
		handler: async ({ tx, organizationId, query }) => ({
			dossiers: await listJudicialDossiersInTx(
				tx,
				organizationId,
				query.patientId,
			),
		}),
	});

	defineStreamRoute(app, {
		method: "GET",
		path: "/api/medlegal/judicial-dossier/:id/download",
		permission: MEDLEGAL_PERMISSIONS.judicialVaultRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({ organizationId, runReadTx, request, reply }) => {
			const parsed = idParamsSchema.safeParse(request.params);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор судебного досье.",
				});
			}
			try {
				const dossier = await runReadTx((tx) =>
					getJudicialDossierByIdInTx(tx, organizationId, parsed.data.id),
				);
				if (!dossier) {
					return reply.code(404).send({
						error: "JudicialDossierNotFound",
						message: "Судебное досье не найдено.",
					});
				}
				const absPath = resolveJudicialDossierZipPath(dossier.zipStoragePath);
				if (!fs.existsSync(absPath)) {
					return reply.code(404).send({
						error: "JudicialDossierArchiveMissing",
						message: "Файл архива судебного досье отсутствует на диске.",
					});
				}
				const stream = fs.createReadStream(absPath);
				return reply
					.header(
						"Content-Disposition",
						`attachment; filename="judicial-dossier-${formatShortEntityCode(dossier.id, 8)}.zip"`,
					)
					.header("X-Dossier-Sha256", dossier.zipSha256)
					.type("application/zip")
					.send(stream);
			} catch (err) {
				if (handleMedLegalError(err, reply)) return;
				throw err;
			}
		},
	});
}
