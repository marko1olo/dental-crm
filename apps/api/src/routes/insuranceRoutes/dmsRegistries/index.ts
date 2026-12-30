import {
	addDmsRegistryItemsBodySchema,
	createDmsBillingRegistryBodySchema,
	listDmsBillingRegistriesQuerySchema,
	reconcileDmsBankPaymentBodySchema,
	recordDmsMeeDefectBodySchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../../security/financeWriteGuard.js";
import {
	addItemsToDmsBillingRegistry,
	createDmsBillingRegistry,
	DmsClaimsRegistryError,
	getDmsBillingRegistryDetail,
	listDmsBillingRegistries,
	reconcileDmsRegistryWithBankStatement,
	recordDmsMeeDefects,
	renderDmsRegistryExport,
	submitDmsBillingRegistry,
} from "../../../services/insurance/dmsClaimsRegistryService.js";

const registryIdParamsSchema = z
	.object({
		registryId: z
			.string()
			.uuid("Параметр registryId должен быть валидным UUID."),
	})
	.strict();

const registryDetailQuerySchema = z
	.object({
		format: z.enum(["json", "xml", "csv", "act_html"]).default("json"),
	})
	.strict();

const UUID_REGEX =
	/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function resolveActorUserId(userId: string | null | undefined): string | null {
	return userId && UUID_REGEX.test(userId) ? userId : null;
}

function buildContentDispositionAttachment(filename: string): string {
	const asciiFallback = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
	const encoded = encodeURIComponent(filename);
	return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function handleDmsRegistryError(err: unknown, reply: FastifyReply): boolean {
	if (err instanceof DmsClaimsRegistryError) {
		reply.code(err.statusCode).send({
			error: err.code,
			message: err.message,
		});
		return true;
	}
	return false;
}

export async function registerDmsRegistryRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/insurance/dms-registries",
		permission: "finance.read",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		querySchema: listDmsBillingRegistriesQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const registries = await listDmsBillingRegistries(
				tx,
				organizationId,
				query,
			);
			return reply.code(200).send({
				success: true,
				registries,
				total: registries.length,
			});
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/insurance/dms-registries/:registryId",
		permission: "finance.read",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		paramsSchema: registryIdParamsSchema,
		querySchema: registryDetailQuerySchema,
		handler: async ({ tx, organizationId, params, query, reply }) => {
			try {
				const loaded = await getDmsBillingRegistryDetail(
					tx,
					organizationId,
					params.registryId,
				);
				if (query.format !== "json") {
					const rendered = await renderDmsRegistryExport(
						tx,
						organizationId,
						loaded.row,
						loaded.itemRows,
						query.format,
					);
					return reply
						.code(200)
						.header("Content-Type", rendered.contentType)
						.header(
							"Content-Disposition",
							buildContentDispositionAttachment(rendered.filename),
						)
						.send(rendered.body);
				}
				return reply.code(200).send({
					success: true,
					...loaded.detail,
				});
			} catch (err: unknown) {
				if (handleDmsRegistryError(err, reply)) {
					return reply;
				}
				throw err;
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/dms-registries",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		bodySchema: createDmsBillingRegistryBodySchema,
		onHandlerError: handleDmsRegistryError,
		execute: async ({ tx, organizationId, principal, body, reply }) => {
			const created = await createDmsBillingRegistry(
				tx,
				organizationId,
				resolveActorUserId(principal.userId),
				body,
			);
			return reply.code(201).send({
				success: true,
				...created,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/dms-registries/:registryId/items",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: registryIdParamsSchema,
		bodySchema: addDmsRegistryItemsBodySchema,
		onHandlerError: handleDmsRegistryError,
		execute: async ({ tx, organizationId, params, body, reply }) => {
			const result = await addItemsToDmsBillingRegistry(
				tx,
				organizationId,
				params.registryId,
				body,
			);
			return reply.code(200).send({
				success: true,
				...result,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/dms-registries/:registryId/submit",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: registryIdParamsSchema,
		onHandlerError: handleDmsRegistryError,
		execute: async ({ tx, organizationId, params, reply }) => {
			const result = await submitDmsBillingRegistry(
				tx,
				organizationId,
				params.registryId,
			);
			return reply.code(200).send({
				success: true,
				...result,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/dms-registries/:registryId/mee-defects",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: registryIdParamsSchema,
		bodySchema: recordDmsMeeDefectBodySchema,
		onHandlerError: handleDmsRegistryError,
		execute: async ({ tx, organizationId, params, body, reply }) => {
			const result = await recordDmsMeeDefects(
				tx,
				organizationId,
				params.registryId,
				body,
			);
			return reply.code(200).send({
				success: true,
				...result,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/insurance/dms-registries/:registryId/reconcile",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		paramsSchema: registryIdParamsSchema,
		bodySchema: reconcileDmsBankPaymentBodySchema,
		onHandlerError: handleDmsRegistryError,
		execute: async ({ tx, organizationId, params, body, reply }) => {
			const result = await reconcileDmsRegistryWithBankStatement(
				tx,
				organizationId,
				params.registryId,
				body,
			);
			return reply.code(200).send({
				success: true,
				...result,
			});
		},
	});
}
