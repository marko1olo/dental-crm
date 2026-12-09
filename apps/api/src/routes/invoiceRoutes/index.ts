/**
 * DENTE Dental CRM — Invoices & Work Order Billing Routes Coordinator (Feature #41).
 */

import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { handleGenerateInvoiceFromPlan } from "./handlers/generateInvoiceHandler.js";
import { handleValidatePlan } from "./handlers/validatePlanHandler.js";
import { registerInvoiceCrudRoutes } from "./invoiceCrudHandlers.js";

export * from "./invoiceCalculationHelpers.js";
export * from "./invoiceCrudHandlers.js";
export { handleValidatePlan, handleGenerateInvoiceFromPlan };
export * from "./types.js";

const INVOICE_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export async function registerInvoiceRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/invoices/validate-plan",
		permission: { anyOf: ["finance.read", "clinical.read"] },
		authOptions: INVOICE_AUTH_OPTIONS,
		handler: async ({ request, reply }) => handleValidatePlan(request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/invoices/generate-from-plan",
		permission: { anyOf: ["finance.write", "clinical.write"] },
		authOptions: INVOICE_AUTH_OPTIONS,
		idempotency: "optional_header",
		handler: async ({ request, reply }) => handleGenerateInvoiceFromPlan(request, reply),
	});
	await registerInvoiceCrudRoutes(app);
}
