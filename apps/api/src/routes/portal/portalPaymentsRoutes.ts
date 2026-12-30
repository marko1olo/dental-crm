import type { FastifyInstance } from "fastify";
import { definePublicRoute } from "../../core/routeFactories.js";
import { getApiContainerForFastify } from "../../di/createApiContainer.js";
import type { DenteApiContainer } from "../../di/types.js";
import { handleConfirmSbp } from "./payments/confirmSbpHandler.js";
import { handleCreateCardOrder } from "./payments/createCardOrderHandler.js";
import {
	handleCreateSbpQr,
	handleGetPaymentStatus,
} from "./payments/sbpQrAndStatusHandlers.js";

/**
 * Portal Payments Routes Facade (Thin Gateway).
 * Decomposed into acyclic modules under ./payments/ (Mandates 8b, 8zi).
 */
export async function registerPortalPaymentsRoutes(
	server: FastifyInstance,
	options?: { readonly container?: DenteApiContainer | undefined },
): Promise<void> {
	const container = options?.container ?? getApiContainerForFastify(server);

	// 11. Create Dynamic SBP QR Code for Stage/Invoice Payment (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/payments/create-sbp-qr",
		handler: async ({ request, reply }) => handleCreateSbpQr(request, reply),
	});

	// 11b. Create Online Card Payment Order via Acquiring Gateway (Protected)
	definePublicRoute(server, {
		method: "POST",
		path: "/payments/create-card-order",
		handler: async ({ request, reply }) =>
			handleCreateCardOrder(request, reply, container),
	});

	// 12. Confirm SBP Payment & Enqueue 54-FZ Fiscal Receipt (Protected)
	// definePublicRoute leaves PG connection unheld during external Sberbank HTTP check
	definePublicRoute(server, {
		method: "POST",
		path: "/payments/confirm-sbp",
		handler: async ({ request, reply }) => handleConfirmSbp(request, reply),
	});

	// 13. Get Payment / Invoice Status (Protected)
	definePublicRoute(server, {
		method: "GET",
		path: "/payments/status",
		handler: async ({ request, reply }) => handleGetPaymentStatus(request, reply),
	});
}
