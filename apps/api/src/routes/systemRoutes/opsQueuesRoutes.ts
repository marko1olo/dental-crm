import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import {
	auditEvents,
	communicationOutbox,
	egiszOutbox,
	fiscalReceiptQueue,
	fiscalSagaJobs,
	mdlpOutboxTable,
	proactiveClinicalAlerts,
	systemBackgroundJobs,
} from "../../db/schema.js";
import { backgroundTaskGovernor } from "../../lib/backgroundTaskGovernor.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";

const queueDomainEnum = z.enum([
	"background_jobs",
	"fiscal",
	"egisz",
	"mdlp",
	"communications",
]);

export type OpsQueueDomain = z.infer<typeof queueDomainEnum>;

const SAFE_RETRYABLE_FISCAL_SAGA_STATES = [
	"LOCAL_RESERVED",
	"SHIFT_ROTATION_REQUIRED",
	"FAILED_REVERSIBLE",
	"DEAD_LETTER",
] as const;

const opsQueuesListQuerySchema = z
	.object({
		domain: z.enum(["all", ...queueDomainEnum.options]).optional(),
		limit: z.coerce.number().int().min(1).max(100).optional(),
	})
	.strict();

const opsQueueRetryParamsSchema = z
	.object({
		domain: queueDomainEnum,
		id: z.string().uuid(),
	})
	.strict();

const opsQueueRetryBodySchema = z
	.object({
		resetCircuitBreaker: z.boolean().optional(),
	})
	.strict()
	.optional();

export interface UnifiedOpsQueueItem {
	readonly domain: OpsQueueDomain;
	readonly id: string;
	readonly title: string;
	readonly status: string;
	readonly attempts: number;
	readonly maxAttempts: number | null;
	readonly lastError: string | null;
	readonly createdAt: string;
	readonly updatedAt: string | null;
}

export interface OpsDomainSummary {
	readonly domain: OpsQueueDomain;
	readonly pendingCount: number;
	readonly failedOrDlqCount: number;
}

async function queryDomainSummaryAndItems(
	tx: TenantDb,
	organizationId: string,
	selectedDomain: "all" | OpsQueueDomain,
	limit: number,
): Promise<{
	summaries: OpsDomainSummary[];
	items: UnifiedOpsQueueItem[];
}> {
	const summaries: OpsDomainSummary[] = [];
	const items: UnifiedOpsQueueItem[] = [];
	const include = (d: OpsQueueDomain): boolean =>
		selectedDomain === "all" || selectedDomain === d;

	if (include("background_jobs")) {
		const [counts] = await tx
			.select({
				pending: sql<number>`count(*) filter (where ${systemBackgroundJobs.status} in ('pending', 'processing'))::int`,
				failedOrDlq: sql<number>`count(*) filter (where ${systemBackgroundJobs.status} in ('failed', 'dead_letter'))::int`,
			})
			.from(systemBackgroundJobs)
			.where(eq(systemBackgroundJobs.organizationId, organizationId));
		summaries.push({
			domain: "background_jobs",
			pendingCount: Number(counts?.pending ?? 0),
			failedOrDlqCount: Number(counts?.failedOrDlq ?? 0),
		});

		const rows = await tx
			.select()
			.from(systemBackgroundJobs)
			.where(
				and(
					eq(systemBackgroundJobs.organizationId, organizationId),
					inArray(systemBackgroundJobs.status, [
						"pending",
						"processing",
						"failed",
						"dead_letter",
					]),
				),
			)
			.orderBy(desc(systemBackgroundJobs.createdAt))
			.limit(limit);

		for (const row of rows) {
			items.push({
				domain: "background_jobs",
				id: row.id,
				title: `${row.queueName}: ${row.taskName}`,
				status: row.status,
				attempts: row.retryCount,
				maxAttempts: row.maxRetries,
				lastError: row.lastError ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
			});
		}
	}

	if (include("fiscal")) {
		const [queueCounts] = await tx
			.select({
				pending: sql<number>`count(*) filter (where ${fiscalReceiptQueue.status} in ('pending_print', 'printing', 'offline_pending'))::int`,
				failedOrDlq: sql<number>`count(*) filter (where ${fiscalReceiptQueue.status} in ('failed', 'dead_letter', 'hardware_offline'))::int`,
			})
			.from(fiscalReceiptQueue)
			.where(eq(fiscalReceiptQueue.organizationId, organizationId));

		const [sagaCounts] = await tx
			.select({
				pending: sql<number>`count(*) filter (where ${fiscalSagaJobs.state} in ('LOCAL_RESERVED', 'KKT_DISPATCHING'))::int`,
				failedOrDlq: sql<number>`count(*) filter (where ${fiscalSagaJobs.state} in ('KKT_UNKNOWN_TIMEOUT', 'SHIFT_ROTATION_REQUIRED', 'FAILED_REVERSIBLE', 'DEAD_LETTER'))::int`,
			})
			.from(fiscalSagaJobs)
			.where(eq(fiscalSagaJobs.organizationId, organizationId));

		summaries.push({
			domain: "fiscal",
			pendingCount:
				Number(queueCounts?.pending ?? 0) + Number(sagaCounts?.pending ?? 0),
			failedOrDlqCount:
				Number(queueCounts?.failedOrDlq ?? 0) +
				Number(sagaCounts?.failedOrDlq ?? 0),
		});

		const rows = await tx
			.select()
			.from(fiscalReceiptQueue)
			.where(
				and(
					eq(fiscalReceiptQueue.organizationId, organizationId),
					inArray(fiscalReceiptQueue.status, [
						"pending_print",
						"printing",
						"hardware_offline",
						"offline_pending",
						"failed",
						"dead_letter",
					]),
				),
			)
			.orderBy(desc(fiscalReceiptQueue.createdAt))
			.limit(limit);

		for (const row of rows) {
			items.push({
				domain: "fiscal",
				id: row.id,
				title: `ККТ чек (${row.receiptType})`,
				status: row.status,
				attempts: row.retryCount,
				maxAttempts: null,
				lastError: row.lastError ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			});
		}

		const sagaRows = await tx
			.select()
			.from(fiscalSagaJobs)
			.where(
				and(
					eq(fiscalSagaJobs.organizationId, organizationId),
					inArray(fiscalSagaJobs.state, [
						"LOCAL_RESERVED",
						"KKT_DISPATCHING",
						"KKT_UNKNOWN_TIMEOUT",
						"SHIFT_ROTATION_REQUIRED",
						"FAILED_REVERSIBLE",
						"DEAD_LETTER",
					]),
				),
			)
			.orderBy(desc(fiscalSagaJobs.createdAt))
			.limit(limit);

		for (const row of sagaRows) {
			items.push({
				domain: "fiscal",
				id: row.id,
				title: `Фискальная сага ККТ (${row.operationType})`,
				status: row.state,
				attempts: row.attempts,
				maxAttempts: 5,
				lastError: row.lastKktError ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			});
		}
	}

	if (include("egisz")) {
		const [counts] = await tx
			.select({
				pending: sql<number>`count(*) filter (where ${egiszOutbox.status} in ('queued', 'validating', 'signing_pending', 'ready_for_dispatch', 'sending', 'registered_in_remd'))::int`,
				failedOrDlq: sql<number>`count(*) filter (where ${egiszOutbox.status} in ('failed', 'rejected_by_remd'))::int`,
			})
			.from(egiszOutbox)
			.where(eq(egiszOutbox.organizationId, organizationId));
		summaries.push({
			domain: "egisz",
			pendingCount: Number(counts?.pending ?? 0),
			failedOrDlqCount: Number(counts?.failedOrDlq ?? 0),
		});

		const rows = await tx
			.select()
			.from(egiszOutbox)
			.where(
				and(
					eq(egiszOutbox.organizationId, organizationId),
					inArray(egiszOutbox.status, [
						"queued",
						"validating",
						"signing_pending",
						"ready_for_dispatch",
						"sending",
						"failed",
						"rejected_by_remd",
					]),
				),
			)
			.orderBy(desc(egiszOutbox.createdAt))
			.limit(limit);

		for (const row of rows) {
			items.push({
				domain: "egisz",
				id: row.id,
				title: `ЕГИСЗ СЭМД (${row.docTypeNsiCode})`,
				status: row.status,
				attempts: row.attempts,
				maxAttempts: row.maxAttempts,
				lastError: row.lastErrorMessage ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			});
		}
	}

	if (include("mdlp")) {
		const [counts] = await tx
			.select({
				pending: sql<number>`count(*) filter (where ${mdlpOutboxTable.status} in ('pending', 'in_flight'))::int`,
				failedOrDlq: sql<number>`count(*) filter (where ${mdlpOutboxTable.status} in ('failed', 'dlq'))::int`,
			})
			.from(mdlpOutboxTable)
			.where(eq(mdlpOutboxTable.organizationId, organizationId));
		summaries.push({
			domain: "mdlp",
			pendingCount: Number(counts?.pending ?? 0),
			failedOrDlqCount: Number(counts?.failedOrDlq ?? 0),
		});

		const rows = await tx
			.select()
			.from(mdlpOutboxTable)
			.where(
				and(
					eq(mdlpOutboxTable.organizationId, organizationId),
					inArray(mdlpOutboxTable.status, [
						"pending",
						"in_flight",
						"failed",
						"dlq",
					]),
				),
			)
			.orderBy(desc(mdlpOutboxTable.createdAt))
			.limit(limit);

		for (const row of rows) {
			items.push({
				domain: "mdlp",
				id: row.id,
				title: `МДЛП Схема ${row.documentType}`,
				status: row.status,
				attempts: row.attempts,
				maxAttempts: row.maxAttempts,
				lastError: row.lastError ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			});
		}
	}

	if (include("communications")) {
		const [counts] = await tx
			.select({
				pending: sql<number>`count(*) filter (where ${communicationOutbox.status} in ('queued', 'sending'))::int`,
				failedOrDlq: sql<number>`count(*) filter (where ${communicationOutbox.status} = 'failed')::int`,
			})
			.from(communicationOutbox)
			.where(eq(communicationOutbox.organizationId, organizationId));
		summaries.push({
			domain: "communications",
			pendingCount: Number(counts?.pending ?? 0),
			failedOrDlqCount: Number(counts?.failedOrDlq ?? 0),
		});

		const rows = await tx
			.select()
			.from(communicationOutbox)
			.where(
				and(
					eq(communicationOutbox.organizationId, organizationId),
					inArray(communicationOutbox.status, ["queued", "sending", "failed"]),
				),
			)
			.orderBy(desc(communicationOutbox.createdAt))
			.limit(limit);

		for (const row of rows) {
			items.push({
				domain: "communications",
				id: row.id,
				title: `Коммуникация (${row.channel}: ${row.intent})`,
				status: row.status,
				attempts: row.attempts,
				maxAttempts: row.maxAttempts,
				lastError: row.lastErrorMessage ?? null,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			});
		}
	}

	items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	return { summaries, items: items.slice(0, limit) };
}

export function registerOpsQueuesRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		path: "/api/system/ops/queues",
		permission: "system.it_admin",
		querySchema: opsQueuesListQuerySchema,
		validationErrorCode: "OpsQueuesValidationError",
		validationErrorMessage: "Некорректные параметры фильтрации очередей.",
		handler: async ({ tx, organizationId, query }) => {
			const selectedDomain = query.domain ?? "all";
			const limit = query.limit ?? 50;
			const now = new Date();

			const { summaries, items } = await queryDomainSummaryAndItems(
				tx,
				organizationId,
				selectedDomain,
				limit,
			);

			const alertCountRows = await tx
				.select({
					domain: proactiveClinicalAlerts.alertDomain,
					count: sql<number>`count(*)::int`,
				})
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, organizationId),
						eq(proactiveClinicalAlerts.status, "active"),
						or(
							isNull(proactiveClinicalAlerts.expiresAt),
							gt(proactiveClinicalAlerts.expiresAt, now),
						),
					),
				)
				.groupBy(proactiveClinicalAlerts.alertDomain);

			const proactiveAlertsByDomain: Record<string, number> = {};
			for (const row of alertCountRows) {
				proactiveAlertsByDomain[row.domain] = Number(row.count ?? 0);
			}

			return {
				organizationId,
				summaries,
				items,
				proactiveAlertsByDomain,
				circuitBreakers: outboundCircuitBreakerRegistry.getAllSnapshots(),
				governor: backgroundTaskGovernor.getSnapshot(),
			};
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/system/ops/queues/:domain/:id/retry",
		permission: "system.it_admin",
		idempotency: "required_header",
		paramsSchema: opsQueueRetryParamsSchema,
		bodySchema: opsQueueRetryBodySchema,
		validationErrorCode: "OpsQueueRetryValidationError",
		validationErrorMessage: "Некорректные параметры повторного запуска задачи.",
		handler: async ({ tx, principal, organizationId, params, body, reply }) => {
			const now = new Date();
			const { domain, id } = params;
			let updatedId: string | null = null;
			let newStatus = "pending";

			if (domain === "background_jobs") {
				const [row] = await tx
					.update(systemBackgroundJobs)
					.set({
						status: "pending",
						retryCount: 0,
						scheduledFor: now,
						startedAt: null,
						finishedAt: null,
						lastError: null,
					})
					.where(
						and(
							eq(systemBackgroundJobs.id, id),
							eq(systemBackgroundJobs.organizationId, organizationId),
						),
					)
					.returning({ id: systemBackgroundJobs.id });
				updatedId = row?.id ?? null;
				newStatus = "pending";
			} else if (domain === "fiscal") {
				const [existingReceipt] = await tx
					.select({
						id: fiscalReceiptQueue.id,
						status: fiscalReceiptQueue.status,
					})
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.id, id),
							eq(fiscalReceiptQueue.organizationId, organizationId),
						),
					)
					.for("update")
					.limit(1);
				if (existingReceipt) {
					if (existingReceipt.status === "printed") {
						reply.code(409);
						return {
							error: "FiscalReceiptAlreadyPrinted",
							message:
								"Кассовый чек уже напечатан на ККТ и не подлежит повторной отправке.",
						};
					}
					if (existingReceipt.status === "printing") {
						reply.code(409);
						return {
							error: "FiscalReceiptPrintingInProgress",
							message:
								"Кассовый чек уже печатается на ККТ. Дождитесь завершения операции, чтобы исключить двойной чек.",
						};
					}
					const [row] = await tx
						.update(fiscalReceiptQueue)
						.set({
							status: "pending_print",
							retryCount: 0,
							lastError: null,
							updatedAt: now,
						})
						.where(
							and(
								eq(fiscalReceiptQueue.id, id),
								eq(fiscalReceiptQueue.organizationId, organizationId),
								inArray(fiscalReceiptQueue.status, [
									"pending_print",
									"hardware_offline",
									"offline_pending",
									"failed",
									"dead_letter",
								]),
							),
						)
						.returning({ id: fiscalReceiptQueue.id });
					if (!row?.id) {
						reply.code(409);
						return {
							error: "FiscalReceiptStateConflict",
							message:
								"Статус кассового чека не позволяет повторить отправку без проверки на ККТ.",
						};
					}
					updatedId = row.id;
					newStatus = "pending_print";
				} else {
					const [existingSaga] = await tx
						.select({ id: fiscalSagaJobs.id, state: fiscalSagaJobs.state })
						.from(fiscalSagaJobs)
						.where(
							and(
								eq(fiscalSagaJobs.id, id),
								eq(fiscalSagaJobs.organizationId, organizationId),
							),
						)
						.for("update")
						.limit(1);
					if (existingSaga?.state === "FISCAL_CONFIRMED") {
						reply.code(409);
						return {
							error: "OpsQueueItemAlreadyConfirmed",
							message:
								"Фискальный чек уже подтверждён ККТ и не подлежит повторной отправке.",
						};
					}
					if (existingSaga?.state === "KKT_DISPATCHING") {
						reply.code(409);
						return {
							error: "FISCAL_DISPATCH_IN_PROGRESS",
							message:
								"Чек уже отправляется на ККТ. Дождитесь завершения текущей операции, чтобы исключить двойной чек.",
						};
					}
					if (existingSaga?.state === "KKT_UNKNOWN_TIMEOUT") {
						reply.code(409);
						return {
							error: "FISCAL_RECONCILIATION_REQUIRED",
							message:
								"Статус предыдущей попытки печати чека неизвестен (таймаут ККТ/ОФД). Выполните сверку статуса на ККТ перед повтором, чтобы исключить двойной чек.",
						};
					}
					if (existingSaga) {
						const [sagaRow] = await tx
							.update(fiscalSagaJobs)
							.set({
								state: "LOCAL_RESERVED",
								attempts: 0,
								lastKktError: null,
								nextRetryAt: now,
								updatedAt: now,
							})
							.where(
								and(
									eq(fiscalSagaJobs.id, id),
									eq(fiscalSagaJobs.organizationId, organizationId),
									inArray(
										fiscalSagaJobs.state,
										[...SAFE_RETRYABLE_FISCAL_SAGA_STATES],
									),
								),
							)
							.returning({ id: fiscalSagaJobs.id });
						if (!sagaRow?.id) {
							reply.code(409);
							return {
								error: "FISCAL_RECONCILIATION_REQUIRED",
								message:
									"Состояние фискальной задачи не допускает слепой повтор без сверки статуса на ККТ.",
							};
						}
						updatedId = sagaRow.id;
						newStatus = "LOCAL_RESERVED";
					}
				}
			} else if (domain === "egisz") {
				const [row] = await tx
					.update(egiszOutbox)
					.set({
						status: "queued",
						attempts: 0,
						nextAttemptAt: now,
						lockedAt: null,
						lockedBy: null,
						lastErrorClass: null,
						lastErrorMessage: null,
						updatedAt: now,
					})
					.where(
						and(
							eq(egiszOutbox.id, id),
							eq(egiszOutbox.organizationId, organizationId),
						),
					)
					.returning({ id: egiszOutbox.id });
				updatedId = row?.id ?? null;
				newStatus = "queued";
				if (body?.resetCircuitBreaker) {
					outboundCircuitBreakerRegistry.reset("egisz");
				}
			} else if (domain === "mdlp") {
				const [row] = await tx
					.update(mdlpOutboxTable)
					.set({
						status: "pending",
						attempts: 0,
						nextRetryAt: now,
						lockedAt: null,
						lockedBy: null,
						lastError: null,
						updatedAt: now,
					})
					.where(
						and(
							eq(mdlpOutboxTable.id, id),
							eq(mdlpOutboxTable.organizationId, organizationId),
						),
					)
					.returning({ id: mdlpOutboxTable.id });
				updatedId = row?.id ?? null;
				newStatus = "pending";
				if (body?.resetCircuitBreaker) {
					outboundCircuitBreakerRegistry.reset("mdlp");
				}
			} else if (domain === "communications") {
				const [row] = await tx
					.update(communicationOutbox)
					.set({
						status: "queued",
						attempts: 0,
						nextAttemptAt: now,
						lockedAt: null,
						lockedBy: null,
						lastErrorClass: null,
						lastErrorMessage: null,
						updatedAt: now,
					})
					.where(
						and(
							eq(communicationOutbox.id, id),
							eq(communicationOutbox.organizationId, organizationId),
						),
					)
					.returning({ id: communicationOutbox.id });
				updatedId = row?.id ?? null;
				newStatus = "queued";
				if (body?.resetCircuitBreaker) {
					outboundCircuitBreakerRegistry.reset("telegram");
					outboundCircuitBreakerRegistry.reset("whatsapp");
					outboundCircuitBreakerRegistry.reset("sms");
					outboundCircuitBreakerRegistry.reset("max");
				}
			}

			if (!updatedId) {
				return reply.code(404).send({
					error: "OpsQueueItemNotFound",
					message: `Элемент очереди (${domain}/${id}) не найден в текущей клинике.`,
				});
			}

			await tx.insert(auditEvents).values({
				organizationId,
				actorUserId: principal.userId ?? null,
				entityType: "ops_queue",
				entityId: updatedId,
				action: "dlq_retry",
				reason: `Ручной перезапуск задачи домена ${domain} из панели операций`,
			});

			return {
				ok: true,
				domain,
				id: updatedId,
				newStatus,
			};
		},
	});
}
