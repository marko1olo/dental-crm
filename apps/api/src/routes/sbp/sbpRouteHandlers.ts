import type { FastifyInstance, FastifyRequest } from "fastify";
import { definePublicRoute, defineStreamRoute, defineWebhookRoute } from "../../core/routeFactories.js";
import { attachApiContainerToFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../security/cashboxAccessGuard.js";
import { handleGenerateQr, handleVerifyPayload } from "./handlers/sbpQrRouteHandlers.js";
import { handleRefundSbpQr } from "./handlers/sbpRefundRouteHandler.js";
import { handleGetSbpStatus } from "./handlers/sbpStatusRouteHandler.js";
import { handleSbpWebhook } from "./handlers/sbpWebhookRouteHandler.js";

export {
	handleGenerateQr,
	handleVerifyPayload,
	handleSbpWebhook,
	handleGetSbpStatus,
};

function isSbpStatusRequest(
	req: FastifyRequest,
): req is FastifyRequest<{ Params: { id: string } }> {
	return (
		typeof req.params === "object" &&
		req.params !== null &&
		"id" in req.params &&
		typeof Reflect.get(req.params, "id") === "string"
	);
}

const sbpAuthOptions = {
	requireStaffToken: true,
} as const;

export interface RegisterSbpRoutesOptions {
	readonly container?: DenteApiContainer | undefined;
}

/**
 * Registers all SBP routes on Fastify instance.
 */
export function registerSbpRoutes(
	app: FastifyInstance,
	options?: RegisterSbpRoutesOptions,
): void {
	if (options?.container) {
		attachApiContainerToFastify(app, options.container);
	}
	const sbpQrSchema = {
		description:
			"SBP dynamic QR generation with mandatory RFC 9562 Idempotency-Key and organizationId isolation",
		headers: {
			type: "object",
			properties: {
				"idempotency-key": { type: "string" },
				"x-idempotency-key": { type: "string" },
			},
		},
	} as const;

	// P2-2 (S03) / S62-D4: one canonical URL per contract (Mandate 37, 05C).
	// Former aliases /api/billing/sbp/generate-qr, /api/sbp/create-qr,
	// /api/sbp/qr/create — removed (no callers found via route-caller recon).
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/sbp/generate-qr",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: sbpAuthOptions,
		schema: sbpQrSchema,
		handler: async ({ request, reply }) => handleGenerateQr(request, reply),
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/sbp/verify-payload",
		handler: async ({ request, reply }) => handleVerifyPayload(request, reply),
	});

	// S62-D4: single canonical SBP webhook registration.
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/sbp/webhook",
		handler: async ({ request, reply }) => handleSbpWebhook(request, reply),
	});

	// Canonical status URL used by the web polling client.
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/sbp/status/:id",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: sbpAuthOptions,
		handler: async ({ request, reply }) => {
			if (!isSbpStatusRequest(request)) {
				return reply.status(400).send({
					error: "MissingOperationId",
					message: "Идентификатор операции не указан.",
				});
			}
			return handleGetSbpStatus(request, reply);
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/sbp/qr/:id/refund",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: sbpAuthOptions,
		schema: sbpQrSchema,
		handler: async ({ request, reply }) => {
			if (!isSbpStatusRequest(request)) {
				return reply.status(400).send({
					error: "MissingOperationId",
					message: "Идентификатор операции не указан.",
				});
			}
			return handleRefundSbpQr(request, reply);
		},
	});
}
