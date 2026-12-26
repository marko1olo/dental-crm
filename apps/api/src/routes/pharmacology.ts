import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { definePublicRoute } from "../core/routeFactories.js";

const pharmacologyMedicationsQuerySchema = z
	.object({
		q: z.string().optional(),
		category: z.string().optional(),
	})
	.strict();

export async function registerPharmacologyRoutes(app: FastifyInstance) {
	/**
	 * 1. GET /api/pharmacology/references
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

