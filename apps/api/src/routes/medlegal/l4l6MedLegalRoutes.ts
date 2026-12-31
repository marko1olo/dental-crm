import {
	createPdnDestructionActBodySchema,
	createPdnIncidentBodySchema,
	dmsPreflightLegalBodySchema,
	egiszBatchSignMoBodySchema,
	egiszSlaMonitorQuerySchema,
	exportTksZipBodySchema,
	generatePdnLnaBundleBodySchema,
	generateVkkAuditBodySchema,
	issueTaxCorrectionBodySchema,
	mdlpBatchRouteBodySchema,
	taxBatchPrepareBodySchema,
	taxSubmissionsListQuerySchema,
	updatePdnIncidentBodySchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { MEDLEGAL_PERMISSIONS } from "./medlegalRbac.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	batchSignEgiszOutboxMoOffTx,
	createPdnDestructionActInTx,
	createPdnIncidentInTx,
	dispatchMdlpOutboxOffTx,
	exportTaxSubmissionTksZipOffTx,
	generatePdnLnaBundleInTx,
	generateVkkAuditInTx,
	getPdnComplianceOverviewInTx,
	issueTaxCorrectionInTx,
	listEgiszSlaMonitorInTx,
	listTaxDeductionSubmissionsInTx,
	listVkkQualityAuditsInTx,
	MedLegalDomainError,
	preflightDmsRegistryLegalInTx,
	prepareTaxDeductionBatchInTx,
	routeAndCreateMdlpOutboxInTx,
	updatePdnIncidentInTx,
} from "../../services/medlegal/index.js";

const uuidIdParamsSchema = z.object({ id: z.string().uuid() }).strict();

function handleL4L6MedLegalError(err: unknown, reply: FastifyReply): boolean {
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

export async function registerL4L6MedLegalRoutes(
	app: FastifyInstance,
): Promise<void> {
	// ═══════════════════════════════════════════════════════════════════════
	// Wave L4: FNS KND 1151156 / 1184043 Batch, Corrections & TKS/ZIP Export
	// ═══════════════════════════════════════════════════════════════════════

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/tax-deductions",
		permission: MEDLEGAL_PERMISSIONS.taxRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: taxSubmissionsListQuerySchema,
		handler: async ({ tx, organizationId, query }) => ({
			submissions: await listTaxDeductionSubmissionsInTx(
				tx,
				organizationId,
				query,
			),
		}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/tax-deductions/batch-prepare",
		permission: MEDLEGAL_PERMISSIONS.taxWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: taxBatchPrepareBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const prepared = await prepareTaxDeductionBatchInTx(
				tx,
				organizationId,
				principal?.userId ?? null,
				body,
			);
			return reply.code(201).send(prepared);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/tax-deductions/:id/correct",
		permission: MEDLEGAL_PERMISSIONS.taxWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		paramsSchema: uuidIdParamsSchema,
		bodySchema: issueTaxCorrectionBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, params, body, reply }) => {
			const correction = await issueTaxCorrectionInTx(
				tx,
				organizationId,
				params.id,
				principal?.userId ?? null,
				body,
			);
			return reply.code(201).send({ correction });
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/tax-deductions/:id/export-tks-zip",
		permission: MEDLEGAL_PERMISSIONS.taxWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		paramsSchema: uuidIdParamsSchema,
		bodySchema: exportTksZipBodySchema,
		handler: async ({ organizationId, principal, params, body, reply }) => {
			try {
				const exported = await exportTaxSubmissionTksZipOffTx(
					organizationId,
					params.id,
					principal?.userId ?? null,
					body,
				);
				if (body.responseFormat === "zip") {
					const safeXmlBase = exported.xmlFileName.replace(/["\\;\r\n]/g, "_");
					return reply
						.header(
							"Content-Disposition",
							`attachment; filename="${safeXmlBase}.zip"`,
						)
						.header("X-Xml-Sha256", exported.xmlSha256)
						.type("application/zip")
						.send(exported.zipBuffer);
				}
				return reply.code(200).send({
					submission: exported.submission,
					xmlFileName: exported.xmlFileName,
					xmlSha256: exported.xmlSha256,
					tksChannel: exported.tksChannel,
					tksReceiptId: exported.tksReceiptId,
					signatureAttached: exported.signatureAttached,
					zipBase64: exported.zipBuffer.toString("base64"),
				});
			} catch (err) {
				if (handleL4L6MedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	// ═══════════════════════════════════════════════════════════════════════
	// Wave L5: EGISZ Order 209n SLA, MO Batch Sign, CryptoPro DSS & MDLP Router
	// ═══════════════════════════════════════════════════════════════════════

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/egisz/sla-monitor",
		permission: MEDLEGAL_PERMISSIONS.egiszSlaRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		querySchema: egiszSlaMonitorQuerySchema,
		handler: async ({ tx, organizationId, query }) =>
			listEgiszSlaMonitorInTx(tx, organizationId, query),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/egisz/batch-sign-mo",
		permission: MEDLEGAL_PERMISSIONS.egiszMoSign,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: egiszBatchSignMoBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
			if (
				body.signingMode === "cryptopro_dss_cloud" &&
				principal.authMode !== "staff_token" &&
				principal.authMode !== "admin_secret"
			) {
				return reply.code(401).send({
					error: "StaffAuthRequired",
					message:
						"Требуется личная авторизация сотрудника для облачного подписания.",
				});
			}
			try {
				const result = await batchSignEgiszOutboxMoOffTx(
					organizationId,
					principal?.userId ?? null,
					body,
				);
				return reply.code(200).send(result);
			} catch (err) {
				if (handleL4L6MedLegalError(err, reply)) return;
				throw err;
			}
		},
	});
	// 2FP duplicate POST /api/medlegal/egisz/dss-sign removed (canonical: POST /api/medlegal/egisz/batch-sign-mo with signingMode: "cryptopro_dss_cloud").

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/mdlp/batch-route",
		permission: MEDLEGAL_PERMISSIONS.mdlpWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: mdlpBatchRouteBodySchema,
		handler: async ({
			organizationId,
			principal,
			runWriteTx,
			body,
			reply,
		}) => {
			try {
				const routed = await runWriteTx((tx) =>
					routeAndCreateMdlpOutboxInTx(
						tx,
						organizationId,
						principal?.userId ?? null,
						body,
					),
				);
				const dispatchResult = body.dispatchImmediately
					? await dispatchMdlpOutboxOffTx(organizationId, routed.outboxId)
					: null;
				return reply.code(201).send({
					routed,
					dispatchResult,
				});
			} catch (err) {
				if (handleL4L6MedLegalError(err, reply)) return;
				throw err;
			}
		},
	});

	// ═══════════════════════════════════════════════════════════════════════
	// Wave L6: 152-FZ / 420-FZ / RKN 179, VKK Order 785n & DMS Legal Preflight
	// ═══════════════════════════════════════════════════════════════════════

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/pdn-compliance",
		permission: MEDLEGAL_PERMISSIONS.pdnRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({ tx, organizationId }) =>
			getPdnComplianceOverviewInTx(tx, organizationId),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/pdn-compliance/generate-lna",
		permission: MEDLEGAL_PERMISSIONS.pdnWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: generatePdnLnaBundleBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const bundle = await generatePdnLnaBundleInTx(
				tx,
				organizationId,
				principal?.userId ?? null,
				body,
			);
			return reply.code(201).send(bundle);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/pdn-compliance/incidents",
		permission: MEDLEGAL_PERMISSIONS.pdnWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: createPdnIncidentBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const incident = await createPdnIncidentInTx(
				tx,
				organizationId,
				principal?.userId ?? null,
				body,
			);
			return reply.code(201).send({ incident });
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/medlegal/pdn-compliance/incidents/:id",
		permission: MEDLEGAL_PERMISSIONS.pdnWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		paramsSchema: uuidIdParamsSchema,
		bodySchema: updatePdnIncidentBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, params, body, reply }) => {
			const incident = await updatePdnIncidentInTx(
				tx,
				organizationId,
				params.id,
				principal?.userId ?? null,
				body,
			);
			return reply.code(200).send({ incident });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/pdn-compliance/destruction-acts",
		permission: MEDLEGAL_PERMISSIONS.pdnWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: createPdnDestructionActBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const act = await createPdnDestructionActInTx(
				tx,
				organizationId,
				principal?.userId ?? null,
				body,
			);
			return reply.code(201).send({ act });
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/medlegal/vkk-audits",
		permission: MEDLEGAL_PERMISSIONS.vkkAuditRead,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		handler: async ({ tx, organizationId }) => ({
			audits: await listVkkQualityAuditsInTx(tx, organizationId),
		}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/vkk-audits/generate",
		permission: MEDLEGAL_PERMISSIONS.vkkAuditWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		bodySchema: generateVkkAuditBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, body, reply }) => {
			const audit = await generateVkkAuditInTx(
				tx,
				organizationId,
				principal?.userId ?? null,
				body,
			);
			return reply.code(201).send({ audit });
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/dms-registries/:id/preflight-legal",
		permission: MEDLEGAL_PERMISSIONS.dmsPreflightWrite,
		authOptions: { allowClinicTokenWithoutStaff: false, requireStaffToken: true },
		paramsSchema: uuidIdParamsSchema,
		bodySchema: dmsPreflightLegalBodySchema,
		onHandlerError: (err, reply) => handleL4L6MedLegalError(err, reply),
		handler: async ({ tx, organizationId, principal, params, body, reply }) => {
			const preflight = await preflightDmsRegistryLegalInTx(
				tx,
				organizationId,
				params.id,
				principal?.userId ?? null,
				body,
			);
			return reply.code(200).send(preflight);
		},
	});
}
