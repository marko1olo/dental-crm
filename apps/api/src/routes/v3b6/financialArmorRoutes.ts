import {
	acquiringReconcileBodySchema,
	createAccountingAdjustmentNoteBodySchema,
	listAccountingAdjustmentNotesQuerySchema,
	recordShiftHandoverDiscrepancyBodySchema,
	resolveAcquiringReconciliationItemBodySchema,
} from "@dental/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
} from "../../db/schema.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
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

class FinancialArmorHttpError extends Error {
	readonly statusCode: number;
	readonly errorCode: string;

	constructor(statusCode: number, errorCode: string, message: string) {
		super(message);
		this.name = "FinancialArmorHttpError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
	}
}

async function handleFinancialArmorError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof FinancialArmorHttpError) {
		await reply.code(err.statusCode).send({
			error: err.errorCode,
			message: err.message,
		});
		return true;
	}
	return false;
}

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
		onHandlerError: handleFinancialArmorError,
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const result = await createAccountingAdjustmentNoteInTx(
				tx,
				organizationId,
				principal.userId,
				body,
			);
			if (!result.ok) {
				throw new FinancialArmorHttpError(
					result.statusCode,
					result.error,
					result.message,
				);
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
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		paramsSchema: shiftIdParamsSchema,
		bodySchema: recordShiftHandoverDiscrepancyBodySchema,
		onHandlerError: handleFinancialArmorError,
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			const result = await recordShiftHandoverDiscrepancyInTx(
				tx,
				organizationId,
				params.id,
				principal.userId,
				body,
			);
			if (!result.ok) {
				throw new FinancialArmorHttpError(
					result.statusCode,
					result.error,
					result.message,
				);
			}
			return reply.code(201).send({
				ok: true,
				discrepancy: result.discrepancy,
				adjustingOperation: result.adjustingOperation,
				alertCreated: result.alertCreated,
			});
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cashbox/shifts/:id/acquiring-reconcile",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "optional_header",
		bodyLimit: 4 * 1024 * 1024,
		paramsSchema: shiftIdParamsSchema,
		bodySchema: acquiringReconcileBodySchema,
		onHandlerError: handleFinancialArmorError,
		handler: async ({ organizationId, params, body, tx, reply }) => {
			let parsedInput: ReturnType<typeof parseAcquiringReconcileInputOutsideTx>;
			try {
				parsedInput = parseAcquiringReconcileInputOutsideTx(body);
			} catch (err: unknown) {
				throw new FinancialArmorHttpError(
					400,
					"InvalidAcquiringRegistryPayload",
					err instanceof Error
						? err.message
						: "Не удалось разобрать реестр терминала.",
				);
			}

			const result = await persistAcquiringReconciliationInTx(
				tx,
				organizationId,
				params.id,
				body.provider,
				body.reconciliationDate,
				parsedInput.items,
				parsedInput.terminalTotalKopecks,
			);

			if (!result.ok) {
				throw new FinancialArmorHttpError(
					result.statusCode,
					result.error,
					result.message,
				);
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
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		authOptions: {
			requireStaffToken: true,
			allowAdminSecretBypass: false,
		},
		idempotency: "required_header",
		paramsSchema: acquiringItemParamsSchema,
		bodySchema: resolveAcquiringReconciliationItemBodySchema,
		onHandlerError: handleFinancialArmorError,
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
				throw new FinancialArmorHttpError(
					result.statusCode,
					result.error,
					result.message,
				);
			}
			return reply.code(200).send({
				ok: true,
				item: result.item,
				reconciliationStatus: result.reconciliationStatus,
			});
		},
	});
}
