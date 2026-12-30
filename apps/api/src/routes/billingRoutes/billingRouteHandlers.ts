import { createPaymentSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
import { paymentValidationDetail } from "./fiscalReceiptService.js";
import { handleGetBillingPayments } from "./handlers/billingPaymentsHandler.js";
import { handleCreatePayment } from "./handlers/paymentCreateHandler.js";

export {
	handleCreatePayment,
	handleGetBillingPayments,
};

// Financial read endpoints (finance.read) require a verified staff session so
// kiosk/reception clinic tokens cannot bypass RBAC (D-01).
const BILLING_READ_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

// Money mutations (finance.write) require a real staff identity (never a bare
// clinic token or admin-secret header bypass) so audit trails stay attributable.
const BILLING_MUTATION_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

export async function registerBillingRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/billing/payments",
		permission: "finance.read",
		authOptions: BILLING_READ_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetBillingPayments(request, reply, { organizationId, tx }),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/payments",
		permission: "finance.read",
		authOptions: BILLING_READ_AUTH_OPTIONS,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetBillingPayments(request, reply, { organizationId, tx }),
	});
	// 2FP-алиас GET /api/billing/invoices удалён — канонический реестр счетов живёт в GET /api/invoices.

	for (const path of [
		"/api/payments",
		"/api/finance/payments",
	]) {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: FINANCE_CASHBOX_WRITE_PERMISSION,
			authOptions: BILLING_MUTATION_AUTH_OPTIONS,
			idempotency: "domain_managed",
			bodySchema: createPaymentSchema,
			validationErrorCode: "BillingValidationError",
			validationErrorMessage: paymentValidationDetail,
			handler: async ({ organizationId, tx, request, reply }) =>
				handleCreatePayment(request, reply, undefined, { organizationId, tx }),
		});
	}

	// 2FP-алиасы POST /api/billing/payments и POST /api/invoices/:id/pay удалены —
	// канонические маршруты оплаты: POST /api/finance/payments, POST /api/payments, POST /api/cashbox/payments.
	// 2FP-алиасы /api/billing/fiscal-queue/* удалены — каноническая очередь живёт в /api/fiscal/queue*.
}
