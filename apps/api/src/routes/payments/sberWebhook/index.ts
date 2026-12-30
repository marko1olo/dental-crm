import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
	defineWebhookRoute,
} from "../../../core/routeFactories.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../../security/financeWriteGuard.js";
import {
	initiateSberPosPaymentHandler,
	getSberPosStatusHandler,
	reconcileRrnHandler,
	voidSberPosHandler,
	sberPosTransactionHandler,
} from "./idempotencyHandler.js";
import { reconcileInvoiceBalanceInDb, webhookHandler } from "./paymentStateTransition.js";

export { verifySberPosWebhookChecksum } from "./signatureVerifier.js";
export type { SberPosTransactionStatus, InitiateSberPosPaymentInput } from "./types.js";
export { reconcileInvoiceBalanceInDb, webhookHandler } from "./paymentStateTransition.js";

const sberPosMutationSchema = {
	description: "Sberbank POS mutation with mandatory RFC 9562 Idempotency-Key",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
} as const;

const sberPosAuthOptions = {
	requireStaffToken: true,
} as const;

export async function registerSberPosWebhookRoutes(app: FastifyInstance): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/payments/sberbank/pos/initiate",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: sberPosAuthOptions,
		idempotency: "optional_header",
		schema: sberPosMutationSchema,
		handler: async ({ tx, organizationId, request, reply }) =>
			initiateSberPosPaymentHandler(request, reply, { organizationId, tx }),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/payments/sberbank/pos/status/:orderId",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: sberPosAuthOptions,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			getSberPosStatusHandler(request, reply, { organizationId, tx, userId: principal.userId, userRole: principal.role }),
	});
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/payments/sberbank/pos/webhook",
		handler: async ({ request, reply }) => webhookHandler(request, reply),
	});
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/payments/sberbank/qr/webhook",
		handler: async ({ request, reply }) => webhookHandler(request, reply),
	});
	defineWebhookRoute(app, {
		method: "POST",
		path: "/api/payments/sberpos/webhook",
		handler: async ({ request, reply }) => webhookHandler(request, reply),
	});
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/payments/sberbank/pos/reconcile-rrn",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: sberPosAuthOptions,
		schema: sberPosMutationSchema,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			reconcileRrnHandler(request, reply, { organizationId, tx, userId: principal.userId, userRole: principal.role }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/payments/sberbank/pos/void",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: sberPosAuthOptions,
		idempotency: "optional_header",
		schema: sberPosMutationSchema,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			voidSberPosHandler(request, reply, { organizationId, tx, userId: principal.userId, userRole: principal.role }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/payments/sberbank/pos/transaction",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: sberPosAuthOptions,
		idempotency: "optional_header",
		schema: sberPosMutationSchema,
		handler: async ({ tx, principal, organizationId, request, reply }) =>
			sberPosTransactionHandler(request, reply, { organizationId, tx, userId: principal.userId }),
	});
	// 2FP-алиас POST /api/payments/sberbank/pos/reversal удалён — каноническая отмена живёт в POST /api/payments/sberbank/pos/void.
}
