import {
	acquiringReconcileBodySchema,
	createAccountingAdjustmentNoteBodySchema,
	listAccountingAdjustmentNotesQuerySchema,
	recordShiftHandoverDiscrepancyBodySchema,
	resolveAcquiringReconciliationItemBodySchema,
} from "@dental/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
} from "../../db/schema.js";
import {
	createAccountingAdjustmentNoteInTx,
	listAccountingAdjustmentNotesInTx,
	parseAcquiringReconcileInputOutsideTx,
	persistAcquiringReconciliationInTx,
	recordShiftHandoverDiscrepancyInTx,
	resolveAcquiringReconciliationItemInTx,
} from "../../services/v3b6/financialArmorService.js";

const shiftIdParamsSchema = z
	.object({
		id: z.string().uuid(),
	})
	.strict();

const acquiringItemParamsSchema = z
	.object({
		reconciliationId: z.string().uuid(),
		itemId: z.string().uuid(),
	})
	.strict();

export async function registerFinancialArmorRoutes(
	app: FastifyInstance,
): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/accounting/adjustment-notes",
		permission: "analytics.fraud_audit",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		bodySchema: createAccountingAdjustmentNoteBodySchema,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const result = await createAccountingAdjustmentNoteInTx(
				tx,
				organizationId,
				principal.userId,
				body,
			);
			if (!result.ok) {
				return reply.code(result.statusCode).send({
					error: result.error,
					message: result.message,
				});
			}
			return reply.code(201).send({
				ok: true,
				note: result.note,
				cashOperation: result.cashOperation,
			});
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/accounting/adjustment-notes",
		permission: "analytics.fraud_audit",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		querySchema: listAccountingAdjustmentNotesQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const notes = await listAccountingAdjustmentNotesInTx(
				tx,
				organizationId,
				query,
			);
			return reply.code(200).send({
				ok: true,
				notes,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cashbox/shifts/:id/handover-discrepancy",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		paramsSchema: shiftIdParamsSchema,
		bodySchema: recordShiftHandoverDiscrepancyBodySchema,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			const result = await recordShiftHandoverDiscrepancyInTx(
				tx,
				organizationId,
				params.id,
				principal.userId,
				body,
			);
			if (!result.ok) {
				return reply.code(result.statusCode).send({
					error: result.error,
					message: result.message,
				});
			}
			return reply.code(201).send({
				ok: true,
				discrepancy: result.discrepancy,
				adjustingOperation: result.adjustingOperation,
				alertCreated: result.alertCreated,
			});
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/cashbox/shifts/:id/acquiring-reconcile",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		bodyLimit: 4 * 1024 * 1024,
		paramsSchema: shiftIdParamsSchema,
		bodySchema: acquiringReconcileBodySchema,
		handler: async ({ organizationId, params, body, runWriteTx, reply }) => {
			let parsedInput: ReturnType<typeof parseAcquiringReconcileInputOutsideTx>;
			try {
				parsedInput = parseAcquiringReconcileInputOutsideTx(body);
			} catch (err: unknown) {
				return reply.code(400).send({
					error: "InvalidAcquiringRegistryPayload",
					message:
						err instanceof Error
							? err.message
							: "Не удалось разобрать реестр терминала.",
				});
			}

			const result = await runWriteTx((tx) =>
				persistAcquiringReconciliationInTx(
					tx,
					organizationId,
					params.id,
					body.provider,
					body.reconciliationDate,
					parsedInput.items,
					parsedInput.terminalTotalKopecks,
				),
			);

			if (!result.ok) {
				return reply.code(result.statusCode).send({
					error: result.error,
					message: result.message,
				});
			}

			return reply.code(201).send({
				ok: true,
				reconciliation: result.reconciliation,
				items: result.items,
				alertCreated: result.alertCreated,
			});
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/cashbox/shifts/:id/acquiring-reconciliations",
		permission: "finance.read",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		paramsSchema: shiftIdParamsSchema,
		handler: async ({ tx, organizationId, params, reply }) => {
			const reconciliations = await tx
				.select()
				.from(acquiringShiftReconciliations)
				.where(
					and(
						eq(acquiringShiftReconciliations.organizationId, organizationId),
						eq(acquiringShiftReconciliations.cashShiftId, params.id),
					),
				)
				.orderBy(desc(acquiringShiftReconciliations.createdAt))
				.limit(20);

			const reconIds = reconciliations.map((r) => r.id);
			const items =
				reconIds.length > 0
					? await tx
							.select()
							.from(acquiringReconciliationItems)
							.where(
								and(
									eq(
										acquiringReconciliationItems.organizationId,
										organizationId,
									),
									inArray(
										acquiringReconciliationItems.reconciliationId,
										reconIds,
									),
								),
							)
					: [];

			return reply.code(200).send({
				ok: true,
				reconciliations,
				items,
			});
		},
	});

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/cashbox/acquiring-reconciliations/:reconciliationId/items/:itemId/resolve",
		permission: "finance.write",
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		paramsSchema: acquiringItemParamsSchema,
		bodySchema: resolveAcquiringReconciliationItemBodySchema,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			const result = await resolveAcquiringReconciliationItemInTx(
				tx,
				organizationId,
				params.reconciliationId,
				params.itemId,
				principal.userId,
				body,
			);
			if (!result.ok) {
				return reply.code(result.statusCode).send({
					error: result.error,
					message: result.message,
				});
			}
			return reply.code(200).send({
				ok: true,
				item: result.item,
				reconciliationStatus: result.reconciliationStatus,
			});
		},
	});
}
