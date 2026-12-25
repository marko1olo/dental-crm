import {
	createLabOrderRevisionBodySchema,
	partnerUpdateOrderStageBodySchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../../core/routeFactories.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	MAX_CAD_STREAM_BYTES,
	openCadDownloadStream,
	streamCadUploadToOrder,
} from "../../services/labExchange/labCadStreamService.js";
import { sendLabExchangeErrorReply } from "../../services/labExchange/labExchangeErrors.js";
import {
	addLabOrderRevision,
	listPartnerOrders,
	updatePartnerOrderStage,
} from "../../services/labExchange/labExchangePortalService.js";
import { authenticateLabPartnerRequest } from "../../services/labExchange/labPartnerService.js";
import {
	attachDownloadStreamAbortCleanup,
	cadDownloadQuerySchema,
	cadUploadQuerySchema,
	extractReadableBodyStream,
	registerCadBinaryParsers,
	sanitizeContentDispositionFilename,
} from "./cadStreamRouteHelpers.js";

const orderIdParamsSchema = z
	.object({ orderId: z.string().uuid() })
	.strict();

const partnerOrdersQuerySchema = z
	.object({
		status: z.string().trim().min(1).max(40).optional(),
	})
	.strict();

export async function registerLabExchangePartnerRoutes(
	app: FastifyInstance,
): Promise<void> {
	await app.register(async (partnerApp) => {
		registerCadBinaryParsers(partnerApp);

		definePublicRoute(partnerApp, {
			method: "GET",
			path: "/api/lab-exchange/partner/orders",
			querySchema: partnerOrdersQuerySchema,
			handler: async ({ query, request, reply }) => {
				try {
					const ctx = await authenticateLabPartnerRequest(
						request,
						"orders:read",
					);
					const orders = await withTenantReadCtx(ctx.organizationId, (tx) =>
						listPartnerOrders(tx, ctx.organizationId, ctx.partner, query.status),
					);
					return {
						partner: {
							id: ctx.partner.id,
							name: ctx.partner.name,
							anonymizePatientFio: ctx.partner.anonymizePatientFio,
						},
						orders,
					};
				} catch (err: unknown) {
					const handled = sendLabExchangeErrorReply(reply, err);
					if (handled) return handled;
					throw err;
				}
			},
		});

		definePublicRoute(partnerApp, {
			method: "PATCH",
			path: "/api/lab-exchange/partner/orders/:orderId/stage",
			paramsSchema: orderIdParamsSchema,
			bodySchema: partnerUpdateOrderStageBodySchema,
			handler: async ({ params, body, request, reply }) => {
				try {
					const ctx = await authenticateLabPartnerRequest(
						request,
						"orders:write",
					);
					const order = await withTenantWriteCtx(ctx.organizationId, (tx) =>
						updatePartnerOrderStage(
							tx,
							ctx.organizationId,
							ctx.partner,
							params.orderId,
							body,
						),
					);
					return { order };
				} catch (err: unknown) {
					const handled = sendLabExchangeErrorReply(reply, err);
					if (handled) return handled;
					throw err;
				}
			},
		});

		definePublicRoute(partnerApp, {
			method: "POST",
			path: "/api/lab-exchange/partner/orders/:orderId/revisions",
			paramsSchema: orderIdParamsSchema,
			bodySchema: createLabOrderRevisionBodySchema,
			handler: async ({ params, body, request, reply }) => {
				try {
					const ctx = await authenticateLabPartnerRequest(
						request,
						"orders:write",
					);
					const revision = await withTenantWriteCtx(ctx.organizationId, (tx) =>
						addLabOrderRevision(
							tx,
							ctx.organizationId,
							params.orderId,
							"lab_partner",
							ctx.partner.id,
							ctx.partner.id,
							body,
						),
					);
					return reply.code(201).send({ revision });
				} catch (err: unknown) {
					const handled = sendLabExchangeErrorReply(reply, err);
					if (handled) return handled;
					throw err;
				}
			},
		});

		definePublicRoute(partnerApp, {
			method: "POST",
			path: "/api/lab-exchange/partner/orders/:orderId/cad-stream",
			bodyLimit: MAX_CAD_STREAM_BYTES + 1024 * 1024,
			paramsSchema: orderIdParamsSchema,
			querySchema: cadUploadQuerySchema,
			handler: async ({ params, query, request, reply }) => {
				try {
					const ctx = await authenticateLabPartnerRequest(request, "cad:write");
					const headerFileName =
						typeof request.headers["x-cad-filename"] === "string"
							? request.headers["x-cad-filename"]
							: undefined;
					const result = await streamCadUploadToOrder({
						organizationId: ctx.organizationId,
						orderId: params.orderId,
						partnerFilterId: ctx.partner.id,
						actorKind: "lab_partner",
						actorId: ctx.partner.id,
						fileName: query.fileName ?? headerFileName,
						stage: query.stage,
						comment: query.comment,
						sourceStream: extractReadableBodyStream(request),
					});
					return reply.code(201).send({ cadUpload: result });
				} catch (err: unknown) {
					const handled = sendLabExchangeErrorReply(reply, err);
					if (handled) return handled;
					throw err;
				}
			},
		});

		definePublicRoute(partnerApp, {
			method: "GET",
			path: "/api/lab-exchange/partner/orders/:orderId/cad-stream",
			paramsSchema: orderIdParamsSchema,
			querySchema: cadDownloadQuerySchema,
			handler: async ({ params, query, request, reply }) => {
				try {
					const ctx = await authenticateLabPartnerRequest(request, "cad:read");
					const file = await openCadDownloadStream({
						organizationId: ctx.organizationId,
						orderId: params.orderId,
						partnerFilterId: ctx.partner.id,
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
