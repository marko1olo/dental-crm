import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { handleCreateInvoice } from "./handlers/createInvoiceHandler.js";
import { handleGetInvoiceById } from "./handlers/getInvoiceByIdHandler.js";
import { handleListInvoices } from "./handlers/listInvoicesHandler.js";
import { handlePendingInvoices } from "./handlers/pendingInvoicesHandler.js";
import { handleUpdateInvoice } from "./handlers/updateInvoiceHandler.js";

export {
	handleCreateInvoice,
	handleListInvoices,
	handlePendingInvoices,
	handleGetInvoiceById,
	handleUpdateInvoice,
};

const INVOICE_CRUD_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

export async function registerInvoiceCrudRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/invoices/pending",
		permission: { anyOf: ["finance.read", "clinical.read"] },
		authOptions: INVOICE_CRUD_AUTH_OPTIONS,
		handler: async ({ request, reply }) => handlePendingInvoices(request, reply),
	});

	for (const path of ["/api/invoices", "/api/v1/billing/invoices"]) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: { anyOf: ["finance.read", "clinical.read"] },
			authOptions: INVOICE_CRUD_AUTH_OPTIONS,
			handler: async ({ request, reply }) => handleListInvoices(request, reply),
		});
	}

	for (const path of [
		"/api/invoices",
		"/api/v1/billing/invoices",
		"/api/visits/:visitId/invoice",
		"/api/v1/visits/:visitId/invoice",
	]) {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: { anyOf: ["finance.write", "clinical.write"] },
			authOptions: INVOICE_CRUD_AUTH_OPTIONS,
			idempotency: "optional_header",
			handler: async ({ request, reply }) => handleCreateInvoice(request, reply),
		});
	}

	for (const path of [
		"/api/invoices/:id",
		"/api/v1/billing/invoices/:id",
		"/api/billing/invoices/:id",
	]) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: { anyOf: ["finance.read", "clinical.read"] },
			authOptions: INVOICE_CRUD_AUTH_OPTIONS,
			handler: async ({ request, reply }) => handleGetInvoiceById(request, reply),
		});
		defineTenantMutation(app, {
			method: "PATCH",
			path,
			permission: { anyOf: ["finance.write", "clinical.write"] },
			authOptions: INVOICE_CRUD_AUTH_OPTIONS,
			idempotency: "optional_header",
			handler: async ({ request, reply }) => handleUpdateInvoice(request, reply),
		});
		defineTenantMutation(app, {
			method: "PUT",
			path,
			permission: { anyOf: ["finance.write", "clinical.write"] },
			authOptions: INVOICE_CRUD_AUTH_OPTIONS,
			idempotency: "exempt_idempotent_put_or_delete",
			handler: async ({ request, reply }) => handleUpdateInvoice(request, reply),
		});
	}
}
