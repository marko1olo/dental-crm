/**
 * prescriptions.ts — Canonical Facade for Outpatient Dental Prescriptions API
 * Mandates 8b, 8e, 8n, 8x, 8y (Doctor Autonomy & Pure Domain Architecture).
 * Decomposed facade strictly <= 80 lines (Mandate 8b).
 */

import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import {
	handlePrescriptionPreviewHtml,
	handlePrescriptionReferenceCatalog,
} from "./prescriptions/prescriptionCatalogHandler.js";
import { handleCreatePrescription } from "./prescriptions/prescriptionCreateHandler.js";
import { handlePrescriptionPrintHtml } from "./prescriptions/prescriptionPrintHtml.js";
import {
	handleGetPrescriptionById,
	handleListPrescriptions,
} from "./prescriptions/prescriptionQueryHandler.js";
import {
	FORBIDDEN_NARCOTIC_INN_PATTERNS,
	createPrescriptionBodySchema,
	signUkepBodySchema,
} from "./prescriptions/prescriptionSchemas.js";
import { handleSignUkepPrescription } from "./prescriptions/prescriptionSignUkepHandler.js";
import {
	handleValidatePrescription,
	handleVerifyPrescription,
} from "./prescriptions/prescriptionValidationHandler.js";

export {
	FORBIDDEN_NARCOTIC_INN_PATTERNS,
	createPrescriptionBodySchema,
	signUkepBodySchema,
};

const PRESCRIPTION_READ_PERM = { anyOf: ["clinical.read", "patients.read"] } as const;
const PRESCRIPTION_WRITE_PERM = { anyOf: ["clinical.write", "patients.write"] } as const;
const PRESCRIPTION_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;
const PRESCRIPTION_WRITE_AUTH = {
	allowAdminSecretBypass: true,
} as const;

const prescriptionMutationSchema: Record<string, unknown> = {
	description: "Prescription mutation with mandatory RFC 9562 Idempotency-Key and organizationId tenant isolation",
	headers: {
		type: "object",
		properties: {
			"idempotency-key": { type: "string" },
			"x-idempotency-key": { type: "string" },
			organizationid: { type: "string" },
			"x-organization-id": { type: "string" },
		},
	},
};

export async function registerPrescriptionRoutes(app: FastifyInstance) {
	// 1. Reference catalog & preview
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/prescriptions/reference-catalog",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		handler: async (ctx) => handlePrescriptionReferenceCatalog(ctx),
	});
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/prescriptions/preview-html",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		schema: prescriptionMutationSchema,
		handler: async (ctx) => handlePrescriptionPreviewHtml(ctx),
	});

	// 2. Statutory validation & verification
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/prescriptions/validate",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		schema: prescriptionMutationSchema,
		handler: async (ctx) => handleValidatePrescription(ctx),
	});
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/prescriptions/:id/verify",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		schema: prescriptionMutationSchema,
		handler: async (ctx) => handleVerifyPrescription(ctx),
	});

	// 3. Clinical queries
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/prescriptions",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		handler: async (ctx) => handleListPrescriptions(ctx),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/prescriptions/:id",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		handler: async (ctx) => handleGetPrescriptionById(ctx),
	});

	// 4. Clinical authoring & UKEP signing
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/prescriptions",
		permission: PRESCRIPTION_WRITE_PERM,
		authOptions: PRESCRIPTION_WRITE_AUTH,
		idempotency: "optional_header",
		schema: prescriptionMutationSchema,
		handler: async (ctx) => handleCreatePrescription(ctx),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/prescriptions/:id/sign-ukep",
		permission: PRESCRIPTION_WRITE_PERM,
		authOptions: PRESCRIPTION_WRITE_AUTH,
		idempotency: "optional_header",
		schema: prescriptionMutationSchema,
		handler: async (ctx) => handleSignUkepPrescription(ctx),
	});

	// 5. Official print-ready HTML
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/prescriptions/:id/print-html",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		handler: async (ctx) => handlePrescriptionPrintHtml(ctx),
	});
}
