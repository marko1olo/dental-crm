/**
 * DENTE Dental CRM — 1C:Enterprise (1С:Бухгалтерия 8.3 / 1С:Медицина)
 * CommerceML 2.09 Thin Fastify Route Layer (<= 250L).
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { TenantDb } from "../db/rls.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import {
	buildCommerceMlInspectionSliceInTx,
	commerceMlPermission,
	executeCommerceMlExportInTx,
	exportPostBodySchema,
	exportQuerySchema,
	handleCatalogXmlRequest,
	handleCheckDoublePostingRequest,
	handleInboundSyncRequest,
	handleOffersXmlRequest,
	handleValidatePackageRequest,
	parseInboundCommerceMlSyncXml,
	parseInboundCommerceMlSyncXmlStream,
	sendCommerceMlExportReply,
} from "../services/finance/commerceMl/index.js";

export {
	parseInboundCommerceMlSyncXml,
	parseInboundCommerceMlSyncXmlStream,
};

export async function registerCommerceMlRoutes(
	app: FastifyInstance,
): Promise<void> {
	if (!app.hasContentTypeParser("application/xml")) {
		app.addContentTypeParser(
			["application/xml", "text/xml"],
			{ parseAs: "buffer" },
			(_req, body, done) => {
				done(null, body);
			},
		);
	}

	// GET /export intentionally writes the exported package SHA-256 to `commerceml_exported_packages`
	// so `checkDoublePosting` can warn accountants against duplicate 1C ledger posting.
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/export",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: async ({ organizationId, runWriteTx, request, reply }) => {
			const parsedQuery = exportQuerySchema.safeParse(request.query || {});
			if (!parsedQuery.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						parsedQuery.error.issues[0]?.message ??
						"Некорректные параметры запроса экспорта CommerceML.",
					details: parsedQuery.error.issues,
				});
			}
			const outcome = await runWriteTx((tx) =>
				executeCommerceMlExportInTx(organizationId, parsedQuery.data, tx),
			);
			return sendCommerceMlExportReply(reply, outcome);
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/export",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsedBody = exportPostBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						parsedBody.error.issues[0]?.message ??
						"Некорректное тело запроса экспорта CommerceML.",
					details: parsedBody.error.issues,
				});
			}
			const outcome = await executeCommerceMlExportInTx(
				organizationId,
				parsedBody.data,
				tx,
			);
			return sendCommerceMlExportReply(reply, outcome);
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/catalog",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: ({ tx, organizationId, request, reply }) =>
			handleCatalogXmlRequest(tx, organizationId, request, reply),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/offers",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: ({ tx, organizationId, request, reply }) =>
			handleOffersXmlRequest(tx, organizationId, request, reply),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/sync",
		permission: commerceMlPermission("integrations.commerceml.sync"),
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: ({ tx, organizationId, principal, request, reply }) =>
			handleInboundSyncRequest(
				tx,
				organizationId,
				principal.userId,
				request,
				reply,
			),
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/validate",
		permission: commerceMlPermission("integrations.commerceml.validate"),
		authOptions: { requireStaffToken: true },
		handler: ({ organizationId, request, reply }) =>
			handleValidatePackageRequest(organizationId, request, reply),
	});

	defineTenantQuery(app, {
		method: "POST",
		path: "/api/v1/integrations/1c/commerceml/check-double-posting",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: ({ tx, organizationId, request, reply }) =>
			handleCheckDoublePostingRequest(tx, organizationId, request, reply),
	});

	const handleInspectionSlice = async (
		slice: "shifts" | "acts" | "materials",
		organizationId: string,
		tx: TenantDb,
		request: FastifyRequest,
		reply: FastifyReply,
	) => {
		const parsedQuery = exportQuerySchema.safeParse(request.query || {});
		if (!parsedQuery.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					parsedQuery.error.issues[0]?.message ??
					"Некорректные параметры запроса CommerceML.",
				details: parsedQuery.error.issues,
			});
		}
		const payload = await buildCommerceMlInspectionSliceInTx(
			organizationId,
			slice,
			parsedQuery.data,
			tx,
		);
		return reply.send(payload);
	};

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/shifts",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: ({ organizationId, tx, request, reply }) =>
			handleInspectionSlice("shifts", organizationId, tx, request, reply),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/acts",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: ({ organizationId, tx, request, reply }) =>
			handleInspectionSlice("acts", organizationId, tx, request, reply),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/integrations/1c/commerceml/materials",
		permission: commerceMlPermission("integrations.commerceml.export"),
		authOptions: { requireStaffToken: true },
		handler: ({ organizationId, tx, request, reply }) =>
			handleInspectionSlice("materials", organizationId, tx, request, reply),
	});
}

export default registerCommerceMlRoutes;
