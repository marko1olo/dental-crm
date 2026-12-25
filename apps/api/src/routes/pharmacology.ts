import {
	DentalInteractionMatrixEngine,
	checkInteractionsRequestSchema,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	definePublicRoute,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { patientDrugAllergies } from "../db/schema.js";

const pharmacologyMedicationsQuerySchema = z
	.object({
		q: z.string().optional(),
		category: z.string().optional(),
	})
	.strict();

export async function registerPharmacologyRoutes(app: FastifyInstance) {
	/**
	 * 1. POST /api/pharmacology/check-interactions
	 * Real-time clinical checking of prescribed dental drugs against
	 * patient allergies, chronic medications, and local anesthetics/vasoconstrictors.
	 */
	defineTenantQuery(app, {
		method: "POST",
		path: "/api/pharmacology/check-interactions",
		permission: { anyOf: ["clinical.read", "patients.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = checkInteractionsRequestSchema.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "PharmacologyValidationError",
					message: "Некорректные параметры для проверки взаимодействий.",
					details: parsed.error.format(),
				});
			}
			const input = parsed.data;

			const allergies = await tx
				.select()
				.from(patientDrugAllergies)
				.where(
					and(
						eq(patientDrugAllergies.organizationId, orgId),
						eq(patientDrugAllergies.patientId, input.patientId),
					),
				);

			const result = DentalInteractionMatrixEngine.evaluatePrescriptionSafety(
				input,
				allergies.map((a) => ({
					allergenGroup: a.allergenGroup,
					reactionSeverity: a.reactionSeverity,
					hasSamterTriad: a.hasSamterTriad,
				})),
			);

			return reply.send({
				success: true,
				audit: result,
			});
		},
	});

	/**
	 * 2. GET /api/pharmacology/references
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/pharmacology/references",
		handler: async ({ reply }) => {
			const { getPharmacologyReferencesSnapshot } = await import(
				"../services/catalogs/warmupStatutoryCatalogs.js"
			);
			const references = getPharmacologyReferencesSnapshot();
			return reply.send(references);
		},
	});

	/**
	 * 3. GET /api/pharmacology/medications
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/pharmacology/medications",
		handler: async ({ request, reply }) => {
			const parsedQuery = pharmacologyMedicationsQuerySchema.safeParse(request.query ?? {});
			const query = parsedQuery.success ? parsedQuery.data : {};
			const { getPharmacologyMedicationsSnapshot } = await import(
				"../services/catalogs/warmupStatutoryCatalogs.js"
			);
			const medications = getPharmacologyMedicationsSnapshot({
				...(query.q ? { q: query.q } : {}),
				...(query.category ? { category: query.category } : {}),
			});
			return reply.send(medications);
		},
	});

	/**
	 * 4. GET /api/pharmacology/catalog
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/pharmacology/catalog",
		handler: async ({ reply }) => {
			const {
				getPharmacologyMedicationsSnapshot,
				getPharmacologyReferencesSnapshot,
				getWarmupCatalogsStatus,
			} = await import("../services/catalogs/warmupStatutoryCatalogs.js");
			return reply.send({
				success: true,
				medications: getPharmacologyMedicationsSnapshot(),
				references: getPharmacologyReferencesSnapshot(),
				status: getWarmupCatalogsStatus(),
			});
		},
	});

	/**
	 * 5. GET /api/pharmacology/warmup-status
	 */
	definePublicRoute(app, {
		method: "GET",
		path: "/api/pharmacology/warmup-status",
		handler: async ({ reply }) => {
			const { getWarmupCatalogsStatus } = await import(
				"../services/catalogs/warmupStatutoryCatalogs.js"
			);
			return reply.send(getWarmupCatalogsStatus());
		},
	});
}

