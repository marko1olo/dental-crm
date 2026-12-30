/**
 * fiscalSagaClearingAcquiringRoutes.ts — Wave W18 (DDL 0344) Fastify Routes
 *
 * Strictly uses `defineTenantQuery` (READ ONLY), `defineTenantMutation` (READ WRITE),
 * and `defineStreamRoute` (`runReadTx` / `runWriteTx` for off-TX KKT & streaming bank parsing),
 * serializing all BigInt values via `serializeBigIntsForJson` before `reply.send()`.
 */

import { Readable } from "node:stream";
import {
	w18AcquiringUploadRequestSchema,
	w18CreateClearingChainRequestSchema,
	w18ExecuteFiscalSagaRequestSchema,
	w18SettleClearingBatchRequestSchema,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { serializeBigIntsForJson } from "../../lib/moneyBigint.js";
import { FINANCE_CASHBOX_WRITE_PERMISSION } from "../../security/financeWriteGuard.js";
import {
	AcquiringReconcileError,
	listAcquiringReconcileBatchesInTx,
	reconcileAcquiringStatementStream,
} from "../../services/finance/acquiringReconcileService.js";
import {
	ClearingDomainError,
	createInterbranchClearingChainInTx,
	getInterbranchClearingSummaryInTx,
	settleMonthlyInterbranchBatchInTx,
} from "../../services/finance/interbranchClearingService.js";
import {
	executePaymentFiscalSaga,
	listFiscalSagaJobsInTx,
	PaymentFiscalSagaError,
} from "../../services/finance/paymentFiscalSaga.js";

const listFiscalJobsQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(100).default(50),
	})
	.strict();

const clearingSummaryQuerySchema = z
	.object({
		periodYm: z.string().regex(/^\d{4}-\d{2}$/).optional(),
	})
	.strict();

const acquiringListQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		limit: z.coerce.number().int().min(1).max(50).default(20),
	})
	.strict();

export function registerW18FiscalClearingRoutes(app: FastifyInstance): void {
	// 1. Fiscal receipt two-phase saga jobs list (READ ONLY)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/finance/fiscal-saga/jobs",
		permission: "finance.read",
		querySchema: listFiscalJobsQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const jobs = await listFiscalSagaJobsInTx(
				tx,
				organizationId,
				query.clinicId,
				query.limit,
			);
			return reply.send(
				serializeBigIntsForJson({
					jobs: jobs.map((j) => ({
						id: j.id,
						clinicId: j.clinicId,
						paymentId: j.paymentId,
						invoiceId: j.invoiceId,
						idempotencyKey: j.idempotencyKey,
						operationType: j.operationType,
						state: j.state,
						attempts: j.attempts,
						lastKktError: j.lastKktError,
						fdNumber: j.fdNumber,
						fpd: j.fpd,
						fnSerial: j.fnSerial,
						kktRegNumber: j.kktRegNumber,
						fiscalReceiptNumber: j.fiscalReceiptNumber,
						receiptTotalKopecks: j.receiptTotalKopecks,
						tlvTagsOrder: j.tlvTagsOrderJsonb,
						shiftAutoRotated: j.shiftAutoRotated,
						fiscalizedAt: j.fiscalizedAt?.toISOString() ?? null,
						createdAt: j.createdAt.toISOString(),
						updatedAt: j.updatedAt.toISOString(),
					})),
				}),
			);
		},
	});

	// 2. Two-phase PaymentFiscalSaga execution (OFF-TX KKT/OFD dispatch via defineStreamRoute)
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/finance/fiscal-saga/execute",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		bodySchema: w18ExecuteFiscalSagaRequestSchema,
		handler: async ({
			organizationId,
			runReadTx,
			runWriteTx,
			body,
			request,
			reply,
		}) => {
			const headerIdem = request.headers["idempotency-key"];
			const idempotencyKeyOverride =
				typeof headerIdem === "string" && headerIdem.trim().length >= 8
					? headerIdem.trim()
					: undefined;

			try {
				const result = await executePaymentFiscalSaga({
					runReadTx,
					runWriteTx,
					organizationId,
					input: body,
					idempotencyKeyOverride,
				});
				return reply.send(
					serializeBigIntsForJson({
						replayed: result.replayed,
						shiftGuard: result.shiftGuard,
						tlvTagsOrder: [...result.tlvTagsOrder],
						job: {
							id: result.job.id,
							clinicId: result.job.clinicId,
							paymentId: result.job.paymentId,
							invoiceId: result.job.invoiceId,
							idempotencyKey: result.job.idempotencyKey,
							operationType: result.job.operationType,
							state: result.job.state,
							attempts: result.job.attempts,
							lastKktError: result.job.lastKktError,
							fdNumber: result.job.fdNumber,
							fpd: result.job.fpd,
							fnSerial: result.job.fnSerial,
							kktRegNumber: result.job.kktRegNumber,
							fiscalReceiptNumber: result.job.fiscalReceiptNumber,
							receiptTotalKopecks: result.job.receiptTotalKopecks,
							tlvTagsOrder: [...result.job.tlvTagsOrderJsonb],
							shiftAutoRotated: result.job.shiftAutoRotated,
							fiscalizedAt: result.job.fiscalizedAt?.toISOString() ?? null,
							createdAt: result.job.createdAt.toISOString(),
							updatedAt: result.job.updatedAt.toISOString(),
						},
					}),
				);
			} catch (err) {
				if (err instanceof PaymentFiscalSagaError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	// 3. Interbranch clearing summary (READ ONLY)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/finance/clearing/summary",
		permission: "finance.read",
		querySchema: clearingSummaryQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			try {
				const summary = await getInterbranchClearingSummaryInTx(
					tx,
					organizationId,
					query.periodYm,
				);
				return reply.send(serializeBigIntsForJson(summary));
			} catch (err) {
				if (err instanceof ClearingDomainError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		},
	});

	// 4. Create 2-branch or 3-branch A -> B -> C clearing chain (READ WRITE TX)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/finance/clearing/entries",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		bodySchema: w18CreateClearingChainRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof ClearingDomainError) {
				await reply.status(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, organizationId, idempotencyKey, body, reply }) => {
			const created = await createInterbranchClearingChainInTx(tx, {
				organizationId,
				input: body,
				idempotencyKey,
			});
			return reply.status(201).send(serializeBigIntsForJson(created));
		},
	});

	// 5. Settle monthly mutual settlement act (`акт взаимозачёта`) (READ WRITE TX)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/finance/clearing/batches/settle",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		bodySchema: w18SettleClearingBatchRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof ClearingDomainError) {
				await reply.status(err.statusCode).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, principal, organizationId, body, reply }) => {
			const batch = await settleMonthlyInterbranchBatchInTx(tx, {
				organizationId,
				userId: principal.userId,
				input: body,
			});
			return reply.status(201).send(serializeBigIntsForJson(batch));
		},
	});

	// 6. List acquiring reconciliation batches (READ ONLY)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/finance/acquiring/reconcile",
		permission: "finance.read",
		querySchema: acquiringListQuerySchema,
		handler: async ({ tx, organizationId, query, reply }) => {
			const data = await listAcquiringReconcileBatchesInTx(
				tx,
				organizationId,
				query.clinicId,
				query.limit,
			);
			return reply.send(serializeBigIntsForJson(data));
		},
	});

	// 7. Stream & reconcile bank acquiring statement (CSV/XLSX/JSON) off-TX via defineStreamRoute
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/v1/finance/acquiring/reconcile",
		permission: FINANCE_CASHBOX_WRITE_PERMISSION,
		bodyLimit: 32 * 1024 * 1024,
		bodySchema: w18AcquiringUploadRequestSchema,
		handler: async ({
			principal,
			organizationId,
			runReadTx,
			runWriteTx,
			body,
			reply,
		}) => {
			try {
				const rawBytes = Buffer.from(body.contentBase64, "base64");
				const stream = Readable.from(chunkBuffer(rawBytes, 64 * 1024));
				const result = await reconcileAcquiringStatementStream({
					runReadTx,
					runWriteTx,
					organizationId,
					clinicId: body.clinicId,
					userId: principal.userId,
					bankProvider: body.bankProvider,
					sourceFormat: body.sourceFormat,
					sourceFilename: body.sourceFilename,
					reconciliationDate: body.reconciliationDate,
					stream,
				});
				return reply.status(result.replayed ? 200 : 201).send(
					serializeBigIntsForJson(result),
				);
			} catch (err) {
				if (err instanceof AcquiringReconcileError) {
					return reply.status(err.statusCode).send({
						error: err.code,
						message: err.message,
					});
				}
				throw err;
			}
		},
	});
}

function* chunkBuffer(buf: Buffer, chunkSize: number): Generator<Buffer, void, undefined> {
	for (let offset = 0; offset < buf.length; offset += chunkSize) {
		yield buf.subarray(offset, Math.min(offset + chunkSize, buf.length));
	}
}
