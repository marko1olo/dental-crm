import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../core/routeFactories.js";
import {
	etagMatchesIfNoneMatch,
	resolveStaticCatalog,
} from "../services/catalogs/staticCatalogRegistry.js";

const catalogParamsSchema = z
	.object({
		catalogKind: z.string().trim().min(1).max(64),
	})
	.strict();

export function registerCatalogsRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/catalogs/:catalogKind",
		permission: {
			anyOf: [
				"clinical.read",
				"patients.read",
				"settings.read",
				"schedule.read",
				"finance.read",
			],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			allowUnverifiedHeaderRead: true,
		},
		paramsSchema: catalogParamsSchema,
		handler: async ({ params, request, reply }) => {
			const catalog = resolveStaticCatalog(params.catalogKind);
			if (!catalog) {
				reply.code(404);
				return {
					ok: false,
					error: "UnknownCatalogKind",
					message: `Справочник «${params.catalogKind}» не найден.`,
					availableCatalogs: [
						"mkb10",
						"consent-templates",
						"warranty-presets",
						"clinical-bundles",
						"anesthetics",
					],
				};
			}

			reply.header("ETag", catalog.etag);
			reply.header("Cache-Control", "private, max-age=300, must-revalidate");
			reply.header("Vary", "Authorization, Accept-Encoding");

			if (etagMatchesIfNoneMatch(request.headers["if-none-match"], catalog.etag)) {
				return reply.code(304).send();
			}

			reply.type("application/json; charset=utf-8");
			return reply.code(200).send(catalog.serializedJson);
		},
	});
}
