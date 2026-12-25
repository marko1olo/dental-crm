import {
	approveLabSettlementActBodySchema,
	assignLabOrderPartnerBodySchema,
	createDentalLabPartnerBodySchema,
	createLabOrderRevisionBodySchema,
	createLabPartnerTokenBodySchema,
	generateLabSettlementActBodySchema,
	LAB_PARTNER_STATUS_VALUES,
	LAB_SETTLEMENT_ACT_STATUS_VALUES,
	PERIOD_YM_REGEX,
	reconcileLabSettlementActBodySchema,
	updateDentalLabPartnerBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	MAX_CAD_STREAM_BYTES,
	openCadDownloadStream,
	streamCadUploadToOrder,
} from "../../services/labExchange/labCadStreamService.js";
import { sendLabExchangeErrorReply } from "../../services/labExchange/labExchangeErrors.js";
import {
	attachDownloadStreamAbortCleanup,
	cadDownloadQuerySchema,
	cadUploadQuerySchema,
	extractReadableBodyStream,
	registerCadBinaryParsers,
	sanitizeContentDispositionFilename,
} from "./cadStreamRouteHelpers.js";
import {
	addLabOrderRevision,
	listLabOrderRevisions,
} from "../../services/labExchange/labExchangePortalService.js";
import {
	assignLabOrderToPartner,
	createDentalLabPartner,
	issueLabPartnerAccessToken,
	listDentalLabPartners,
	listLabPartnerAccessTokens,
	revokeLabPartnerAccessToken,
	updateDentalLabPartner,
} from "../../services/labExchange/labPartnerService.js";
import {
	approveLabSettlementAct,
	generateLabSettlementAct,
	listLabSettlementActs,
	reconcileLabSettlementActPayment,
} from "../../services/labExchange/labSettlementService.js";
import {
	LAB_SLA_LOOKAHEAD_HOURS,
	scanLabExchangeSlaAlerts,
} from "../../services/labExchange/labSlaDetectorService.js";

const partnerIdParamsSchema = z
	.object({ partnerId: z.string().uuid() })
	.strict();
const tokenIdParamsSchema = z
	.object({ tokenId: z.string().uuid() })
	.strict();
const orderIdParamsSchema = z
	.object({ orderId: z.string().uuid() })
	.strict();
const actIdParamsSchema = z
	.object({ actId: z.string().uuid() })
	.strict();

const listPartnersQuerySchema = z
	.object({ status: z.enum(LAB_PARTNER_STATUS_VALUES).optional() })
	.strict();

const listActsQuerySchema = z
	.object({
		labPartnerId: z.string().uuid().optional(),
		periodYm: z.string().regex(PERIOD_YM_REGEX).optional(),
		status: z.enum(LAB_SETTLEMENT_ACT_STATUS_VALUES).optional(),
	})
	.strict();

const slaQuerySchema = z
	.object({
		windowHours: z.coerce
			.number()
			.int()
			.min(1)
			.max(168)
			.default(LAB_SLA_LOOKAHEAD_HOURS),
	})
	.strict();

const slaScanBodySchema = z
	.object({
		windowHours: z
			.number()
			.int()
			.min(1)
			.max(168)
			.default(LAB_SLA_LOOKAHEAD_HOURS),
	})
	.strict();

export async function registerLabExchangeClinicRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		path: "/api/lab-exchange/partners",
		permission: "clinical.read",
		querySchema: listPartnersQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				const partners = await listDentalLabPartners(
					tx,
					organizationId,
					query.status,
				);
				return { partners };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/partners",
		permission: "settings.write",
		idempotency: "required_header",
		bodySchema: createDentalLabPartnerBodySchema,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			try {
				const partner = await createDentalLabPartner(
					tx,
					organizationId,
					principal.userId,
					body,
				);
				return reply.code(201).send({ partner });
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/lab-exchange/partners/:partnerId",
		permission: "settings.write",
		idempotency: "required_header",
		paramsSchema: partnerIdParamsSchema,
		bodySchema: updateDentalLabPartnerBodySchema,
		handler: async ({
			tx,
			principal,
			organizationId,
			params,
			body,
			reply,
		}) => {
			try {
				const partner = await updateDentalLabPartner(
					tx,
					organizationId,
					params.partnerId,
					principal.userId,
					body,
				);
				return { partner };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		path: "/api/lab-exchange/partners/:partnerId/tokens",
		permission: "settings.read",
		paramsSchema: partnerIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				const tokens = await listLabPartnerAccessTokens(
					tx,
					organizationId,
					params.partnerId,
				);
				return { tokens };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/partners/:partnerId/tokens",
		permission: "settings.write",
		idempotency: "required_header",
		paramsSchema: partnerIdParamsSchema,
		bodySchema: createLabPartnerTokenBodySchema,
		handler: async ({
			tx,
			principal,
			organizationId,
			params,
			body,
			reply,
		}) => {
			try {
				const issued = await issueLabPartnerAccessToken(
					tx,
					organizationId,
					params.partnerId,
					principal.userId,
					body,
				);
				return reply.code(201).send(issued);
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/tokens/:tokenId/revoke",
		permission: "settings.write",
		idempotency: "required_header",
		paramsSchema: tokenIdParamsSchema,
		handler: async ({ tx, principal, organizationId, params, reply }) => {
			try {
				const token = await revokeLabPartnerAccessToken(
					tx,
					organizationId,
					params.tokenId,
					principal.userId,
				);
				return { token };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/lab-exchange/orders/:orderId/assign",
		permission: "clinical.write",
		idempotency: "required_header",
		paramsSchema: orderIdParamsSchema,
		bodySchema: assignLabOrderPartnerBodySchema,
		handler: async ({
			tx,
			principal,
			organizationId,
			params,
			body,
			reply,
		}) => {
			try {
				const order = await assignLabOrderToPartner(
					tx,
					organizationId,
					params.orderId,
					principal.userId,
					body,
				);
				return { order };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		path: "/api/lab-exchange/orders/:orderId/revisions",
		permission: "clinical.read",
		paramsSchema: orderIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			try {
				const revisions = await listLabOrderRevisions(
					tx,
					organizationId,
					params.orderId,
				);
				return { revisions };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/orders/:orderId/revisions",
		permission: "clinical.write",
		idempotency: "required_header",
		paramsSchema: orderIdParamsSchema,
		bodySchema: createLabOrderRevisionBodySchema,
		handler: async ({
			tx,
			principal,
			organizationId,
			params,
			body,
			reply,
		}) => {
			try {
				const revision = await addLabOrderRevision(
					tx,
					organizationId,
					params.orderId,
					"clinic_staff",
					principal.userId,
					null,
					body,
				);
				return reply.code(201).send({ revision });
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		path: "/api/lab-exchange/sla-alerts",
		permission: "clinical.read",
		querySchema: slaQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				const alerts = await scanLabExchangeSlaAlerts(tx, organizationId, {
					windowHours: query.windowHours,
					persistAlerts: false,
				});
				return { alerts };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/sla-alerts/scan",
		permission: "clinical.write",
		idempotency: "required_header",
		bodySchema: slaScanBodySchema,
		handler: async ({ tx, organizationId, body, reply }) => {
			try {
				const alerts = await scanLabExchangeSlaAlerts(tx, organizationId, {
					windowHours: body.windowHours,
					persistAlerts: true,
				});
				return { alerts };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantQuery(app, {
		path: "/api/lab-exchange/acts",
		permission: "finance.read",
		querySchema: listActsQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				const acts = await listLabSettlementActs(tx, organizationId, query);
				return { acts };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/acts/generate",
		permission: "finance.write",
		idempotency: "required_header",
		bodySchema: generateLabSettlementActBodySchema,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			try {
				const act = await generateLabSettlementAct(
					tx,
					organizationId,
					principal.userId,
					body,
				);
				return reply.code(201).send({ act });
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/acts/:actId/approve",
		permission: "finance.write",
		idempotency: "required_header",
		paramsSchema: actIdParamsSchema,
		bodySchema: approveLabSettlementActBodySchema,
		handler: async ({
			tx,
			principal,
			organizationId,
			params,
			body,
			reply,
		}) => {
			try {
				const act = await approveLabSettlementAct(
					tx,
					organizationId,
					params.actId,
					principal.userId,
					body,
				);
				return { act };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/lab-exchange/acts/:actId/reconcile-payment",
		permission: "finance.write",
		idempotency: "required_header",
		paramsSchema: actIdParamsSchema,
		bodySchema: reconcileLabSettlementActBodySchema,
		handler: async ({
			tx,
			principal,
			organizationId,
			params,
			body,
			reply,
		}) => {
			try {
				const act = await reconcileLabSettlementActPayment(
					tx,
					organizationId,
					params.actId,
					principal.userId,
					body,
				);
				return { act };
			} catch (err: unknown) {
				const handled = sendLabExchangeErrorReply(reply, err);
				if (handled) return handled;
				throw err;
			}
		},
	});

	await app.register(async (clinicStreamApp) => {
		registerCadBinaryParsers(clinicStreamApp);

		defineStreamRoute(clinicStreamApp, {
			method: "POST",
			path: "/api/lab-exchange/orders/:orderId/cad-stream",
			permission: "clinical.write",
			bodyLimit: MAX_CAD_STREAM_BYTES + 1024 * 1024,
			paramsSchema: orderIdParamsSchema,
			querySchema: cadUploadQuerySchema,
			handler: async ({
				principal,
				organizationId,
				params,
				query,
				request,
				reply,
			}) => {
				try {
					const headerFileName =
						typeof request.headers["x-cad-filename"] === "string"
							? request.headers["x-cad-filename"]
							: undefined;
					const cadUpload = await streamCadUploadToOrder({
						organizationId,
						orderId: params.orderId,
						partnerFilterId: null,
						actorKind: "clinic_staff",
						actorId: principal.userId,
						fileName: query.fileName ?? headerFileName,
						stage: query.stage,
						comment: query.comment,
						sourceStream: extractReadableBodyStream(request),
					});
					return reply.code(201).send({ cadUpload });
				} catch (err: unknown) {
					const handled = sendLabExchangeErrorReply(reply, err);
					if (handled) return handled;
					throw err;
				}
			},
		});

		defineStreamRoute(clinicStreamApp, {
			method: "GET",
			path: "/api/lab-exchange/orders/:orderId/cad-stream",
			permission: "clinical.read",
			paramsSchema: orderIdParamsSchema,
			querySchema: cadDownloadQuerySchema,
			handler: async ({ organizationId, params, query, request, reply }) => {
				try {
					const file = await openCadDownloadStream({
						organizationId,
						orderId: params.orderId,
						partnerFilterId: null,
						assetId: query.assetId,
					});
					attachDownloadStreamAbortCleanup(request, reply, file.stream);
					const safeFileName = sanitizeContentDispositionFilename(file.fileName);
					return reply
						.header("Content-Type", file.mimeType)
						.header("Content-Length", String(file.sizeBytes))
						.header("X-Content-Type-Options", "nosniff")
						.header("X-CAD-SHA256", file.sha256)
						.header("X-CAD-Asset-Id", file.cadFileAssetId)
						.header(
							"Content-Disposition",
							`attachment; filename="${safeFileName}"`,
						)
						.send(file.stream);
				} catch (err: unknown) {
					const handled = sendLabExchangeErrorReply(reply, err);
					if (handled) return handled;
					throw err;
				}
			},
		});
	});
}
