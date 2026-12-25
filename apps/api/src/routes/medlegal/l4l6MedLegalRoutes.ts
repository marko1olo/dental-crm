import {
	createPdnDestructionActBodySchema,
	createPdnIncidentBodySchema,
	dmsPreflightLegalBodySchema,
	egiszBatchSignMoBodySchema,
	egiszDssSignRequestBodySchema,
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
	signEgiszOutboxWithCryptoProDssOffTx,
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
		permission: { anyOf: ["finance.read", "clinical.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
					return reply
						.header(
							"Content-Disposition",
							`attachment; filename="${exported.xmlFileName}.zip"`,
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
		permission: { anyOf: ["egisz.submit", "clinical.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		querySchema: egiszSlaMonitorQuerySchema,
		handler: async ({ tx, organizationId, query }) =>
			listEgiszSlaMonitorInTx(tx, organizationId, query),
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/egisz/batch-sign-mo",
		permission: { anyOf: ["egisz.submit", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		bodySchema: egiszBatchSignMoBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/egisz/dss-sign",
		permission: { anyOf: ["egisz.submit", "clinical.write"] },
		authOptions: { requireStaffToken: true, allowClinicTokenWithoutStaff: false },
		bodySchema: egiszDssSignRequestBodySchema,
		handler: async ({ organizationId, principal, body, reply }) => {
			try {
				const result = await signEgiszOutboxWithCryptoProDssOffTx(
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

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/medlegal/mdlp/batch-route",
		permission: { anyOf: ["inventory.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["settings.read", "clinical.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: async ({ tx, organizationId }) =>
			getPdnComplianceOverviewInTx(tx, organizationId),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/pdn-compliance/generate-lna",
		permission: { anyOf: ["settings.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["settings.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["settings.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["settings.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["clinical.read", "settings.read"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: async ({ tx, organizationId }) => ({
			audits: await listVkkQualityAuditsInTx(tx, organizationId),
		}),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/medlegal/vkk-audits/generate",
		permission: { anyOf: ["clinical.write", "settings.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: { allowClinicTokenWithoutStaff: true },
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
