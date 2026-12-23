import { createPaymentSchema } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { paymentValidationDetail } from "./fiscalReceiptService.js";
import { handleGetBillingPayments } from "./handlers/billingPaymentsHandler.js";
import { invoicePayHandler } from "./handlers/invoicePayWrapper.js";
import { handleCreatePayment } from "./handlers/paymentCreateHandler.js";

export {
	handleCreatePayment,
	handleGetBillingPayments,
};

const billingPaymentMutationSchema = {
	description:
		"Billing payment mutation endpoint with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
		},
	},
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

const billingInvoiceParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный идентификатор счёта (ожидается UUID)."),
	})
	.strict();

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
		"/api/billing/payments",
		"/api/payments",
		"/api/finance/payments",
	]) {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: BILLING_MUTATION_AUTH_OPTIONS,
			idempotency: "domain_managed",
			bodySchema: createPaymentSchema,
			validationErrorCode: "BillingValidationError",
			validationErrorMessage: paymentValidationDetail,
			handler: async ({ organizationId, tx, request, reply }) =>
				handleCreatePayment(request, reply, undefined, { organizationId, tx }),
		});
	}

	for (const path of [
		"/api/invoices/:id/pay",
	]) {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: BILLING_MUTATION_AUTH_OPTIONS,
			idempotency: "required_header",
			paramsSchema: billingInvoiceParamsSchema,
			validationErrorCode: "BillingValidationError",
			validationErrorMessage: "Некорректный идентификатор счёта (ожидается UUID).",
			handler: async ({ organizationId, tx, request, reply }) =>
				invoicePayHandler(request, reply, { organizationId, tx }),
		});
	}

	// 2FP-алиасы /api/billing/fiscal-queue/* удалены — каноническая очередь живёт в /api/fiscal/queue*.
}
