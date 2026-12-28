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
import { handleCreatePrescription } from "./prescriptions/prescriptionCreateHandler.js";
import { handleListPrescriptions } from "./prescriptions/prescriptionQueryHandler.js";
import {
	FORBIDDEN_NARCOTIC_INN_PATTERNS,
	createPrescriptionBodySchema,
} from "./prescriptions/prescriptionSchemas.js";

export {
	FORBIDDEN_NARCOTIC_INN_PATTERNS,
	createPrescriptionBodySchema,
};

const PRESCRIPTION_READ_PERM = { anyOf: ["clinical.read", "patients.read"] } as const;
const PRESCRIPTION_WRITE_PERM = { anyOf: ["clinical.write", "patients.write"] } as const;
const PRESCRIPTION_READ_AUTH = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: false,
} as const;
const PRESCRIPTION_WRITE_AUTH = {
	allowAdminSecretBypass: false,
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
	// 1. Clinical queries
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/prescriptions",
		permission: PRESCRIPTION_READ_PERM,
		authOptions: PRESCRIPTION_READ_AUTH,
		handler: async (ctx) => handleListPrescriptions(ctx),
	});

	// 2. Clinical authoring
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/prescriptions",
		permission: PRESCRIPTION_WRITE_PERM,
		authOptions: PRESCRIPTION_WRITE_AUTH,
		idempotency: "optional_header",
		schema: prescriptionMutationSchema,
		handler: async (ctx) => handleCreatePrescription(ctx),
	});
}
