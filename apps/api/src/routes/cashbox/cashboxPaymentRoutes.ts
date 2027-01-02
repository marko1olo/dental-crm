/**
 * cashboxPaymentRoutes.ts — Layer 2: Cash Accounts, Operation Journal, Lab Orders & Installments Rails.
 *
 * 54-FZ compliant: integer kopecks, idempotency, honest patient attribution.
 */

import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { isValidDateParts, resolveClinicTimeZone } from "@dental/shared";
import { and, desc, eq, gte, inArray, lt, lte, or } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../security/cashboxAccessGuard.js";
import {
	requireResolvedStaffOrAdminOrganizationId,
} from "../../security/tenantContext.js";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { extractIdempotencyKey, isValidUuid } from "../../utils/httpIdempotency.js";
import {
	cashBoxes,
	cashExpenseReasons,
	cashOperations,
	payments,
} from "../../db/schema.js";
import {
	ensureOrganizationCashBoxes,
	ensureOrganizationExpenseReasons,
} from "../../db/seeds/seed_cash_and_reasons.js";
import { FiscalResilienceService } from "../../services/fiscalResilienceService.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { serializeBigIntsForJson } from "../../lib/moneyBigint.js";
import { registerCashInstallmentsRoutes } from "./cashInstallmentsRoutes.js";
import { registerPatientBalanceRoutes } from "./patientBalanceService.js";
import { registerCashLabPaymentRoutes } from "../lab/index.js";
import { processCashboxPayment } from "./cashboxPaymentProcessor.js";
import { cashOperationListQuerySchema } from "./cashboxSchemas.js";

const STRICT_YMD_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const STRICT_YMD_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;

function parseStrictCashboxFilterBound(
	raw: string,
	bound: "from" | "to",
	clinicTz: string,
): { date: Date; exclusive: boolean } | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const dateOnlyMatch = STRICT_YMD_ONLY_RE.exec(trimmed);
	if (dateOnlyMatch) {
		const year = Number(dateOnlyMatch[1]);
		const month = Number(dateOnlyMatch[2]);
		const day = Number(dateOnlyMatch[3]);
		if (!isValidDateParts(year, month, day)) {
			return null;
		}
		const dayBounds = getClinicDayBoundsUtc(trimmed, clinicTz);
		return bound === "from"
			? { date: dayBounds.startUtc, exclusive: false }
			: { date: dayBounds.endUtc, exclusive: true };
	}
	const ymdMatch = STRICT_YMD_PREFIX_RE.exec(trimmed);
	if (ymdMatch) {
		const year = Number(ymdMatch[1]);
		const month = Number(ymdMatch[2]);
		const day = Number(ymdMatch[3]);
		if (!isValidDateParts(year, month, day)) {
			return null;
		}
	}
	const parsed = new Date(trimmed);
	return Number.isNaN(parsed.getTime()) ? null : { date: parsed, exclusive: false };
}

const patchCashBoxParamsSchema = z
	.object({
		id: z.string().uuid("Некорректный UUID кассового аппарата."),
	})
	.strict();

const patchCashBoxBodySchema = z
	.object({
		name: z.string().trim().min(1).max(200).optional(),
		kkmModel: z.string().trim().max(200).nullable().optional(),
		kkmSerialNumber: z.string().trim().max(200).nullable().optional(),
		branchId: z.string().trim().max(200).nullable().optional(),
		kkmActive: z.boolean().optional(),
	})
	.strict();

export async function registerCashboxPaymentRoutes(app: FastifyInstance): Promise<void> {
	/**
	 * 1. GET /api/cash/cash-box
	 * Список 6 кассовых счетов клиники с балансами.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/cash/cash-box",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId: orgId, reply, runReadTx, runWriteTx }) => {
			let result = await runReadTx((tx) =>
				tx
					.select()
					.from(cashBoxes)
					.where(eq(cashBoxes.organizationId, orgId))
					.orderBy(cashBoxes.displayOrder),
			);

			if (result.length === 0) {
				result = await runWriteTx(async (tx) => {
					await ensureOrganizationCashBoxes(tx, orgId);
					return tx
						.select()
						.from(cashBoxes)
						.where(eq(cashBoxes.organizationId, orgId))
						.orderBy(cashBoxes.displayOrder);
				});
			}

			return reply.send({ data: result, total: result.length });
		},
	});

	/**
	 * 1b. PATCH /api/cash/cash-box/:id
	 * Обновление параметров кассового аппарата (модель, заводской номер, филиал, активность) в PostgreSQL.
	 */
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/cash/cash-box/:id",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsedParams = patchCashBoxParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор кассового аппарата.",
					details: parsedParams.error.issues,
				});
			}
			const parsedBody = patchCashBoxBodySchema.safeParse(request.body ?? {});
			if (!parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры обновления кассового аппарата.",
					details: parsedBody.error.issues,
				});
			}

			const { id } = parsedParams.data;
			const body = parsedBody.data;

			const setFields: {
				updatedAt: Date;
				name?: string;
				kkmModel?: string | null;
				kkmSerialNumber?: string | null;
				branchId?: string | null;
				kkmActive?: boolean;
			} = { updatedAt: new Date() };
			if (body.name) setFields.name = body.name;
			if (body.kkmModel !== undefined) setFields.kkmModel = body.kkmModel;
			if (body.kkmSerialNumber !== undefined) {
				setFields.kkmSerialNumber = body.kkmSerialNumber;
			}
			if (body.branchId !== undefined) setFields.branchId = body.branchId;
			if (body.kkmActive !== undefined) setFields.kkmActive = body.kkmActive;

			const [updated] = await tx
				.update(cashBoxes)
				.set(setFields)
				.where(and(eq(cashBoxes.id, id), eq(cashBoxes.organizationId, orgId)))
				.returning();

			if (!updated) {
				return reply
					.code(404)
					.send({ error: "NotFound", message: "Кассовый аппарат не найден" });
			}
			return reply.send({ data: updated });
		},
	});

	/**
	 * 2. GET /api/cash/expense-reasons
	 * 12 регламентированных статей расхода клиники.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/cash/expense-reasons",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId: orgId, reply, runReadTx, runWriteTx }) => {
			let reasons = await runReadTx((tx) =>
				tx
					.select()
					.from(cashExpenseReasons)
					.where(eq(cashExpenseReasons.organizationId, orgId))
					.orderBy(cashExpenseReasons.code),
			);

			if (reasons.length === 0) {
				reasons = await runWriteTx(async (tx) => {
					await ensureOrganizationExpenseReasons(tx, orgId);
					return tx
						.select()
						.from(cashExpenseReasons)
						.where(eq(cashExpenseReasons.organizationId, orgId))
						.orderBy(cashExpenseReasons.code);
				});
			}

			return reply.send({ data: reasons, total: reasons.length });
		},
	});

	// 3. Регистрация модульных маршрутов ЗТЛ: оплата наряда и фиксация installed (Feature #36)
	await registerCashLabPaymentRoutes(app);

	// 4. Регистрация модульных маршрутов рассрочки и траншей (Feature #37)
	await registerCashInstallmentsRoutes(app);

	// 4b. Регистрация модульных маршрутов баланса пациента и авансов (Feature #38)
	await registerPatientBalanceRoutes(app);

	/**
	 * 5. GET /api/cash/operation-list
	 * Журнал кассовых ордеров и проводок клиники.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/cash/operation-list",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsed = cashOperationListQuerySchema.safeParse(request.query || {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса журнала операций.",
					details: parsed.error.issues,
				});
			}
			const filters = parsed.data;
			const resolvedTz =
				filters.dateFrom || filters.dateTo
					? resolveClinicTimeZone(await clinicTimeZone(orgId, tx))
					: "";
			let fromBound: { date: Date; exclusive: boolean } | undefined;
			let toBound: { date: Date; exclusive: boolean } | undefined;
			if (filters.dateFrom) {
				const parsedFrom = parseStrictCashboxFilterBound(filters.dateFrom, "from", resolvedTz);
				if (!parsedFrom) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректный формат даты dateFrom.",
					});
				}
				fromBound = parsedFrom;
			}
			if (filters.dateTo) {
				const parsedTo = parseStrictCashboxFilterBound(filters.dateTo, "to", resolvedTz);
				if (!parsedTo) {
					return reply.code(400).send({
						error: "ValidationError",
						message: "Некорректный формат даты dateTo.",
					});
				}
				toBound = parsedTo;
			}

			const conditions = [eq(cashOperations.organizationId, orgId)];

			if (filters.cashBoxId) {
				conditions.push(eq(cashOperations.cashBoxId, filters.cashBoxId));
			}
			if (filters.operationType) {
				conditions.push(eq(cashOperations.operationType, filters.operationType));
			}
			if (fromBound) {
				conditions.push(gte(cashOperations.createdAt, fromBound.date));
			}
			if (toBound) {
				conditions.push(
					toBound.exclusive
						? lt(cashOperations.createdAt, toBound.date)
						: lte(cashOperations.createdAt, toBound.date),
				);
			}

			const ops = await tx
				.select()
				.from(cashOperations)
				.where(and(...conditions))
				.orderBy(desc(cashOperations.createdAt))
				.limit(100);

			// Resolve canonical `sbpOperationId` from metadata / linked payments.clientMutationId
			// so CashRegisterTapeSection never passes `cash_operations.id` to `/api/sbp/qr/:id/refund`.
			const extractSbpOpFromStr = (raw: unknown): string | null => {
				if (typeof raw !== "string") return null;
				const trimmed = raw.trim();
				if (!trimmed) return null;
				if (trimmed.startsWith("sbp:")) {
					const rest = trimmed.slice("sbp:".length);
					const refIdx = rest.indexOf(":refund:");
					const opId = refIdx > 0 ? rest.slice(0, refIdx) : rest;
					return opId.trim() || null;
				}
				return null;
			};

			const clientMutationIdsToLookup = new Set<string>();
			const paymentIdsToLookup = new Set<string>();
			for (const op of ops) {
				const meta = isPlainRecord(op.metadata) ? op.metadata : null;
				if (!meta) continue;
				const mutId = meta.clientMutationId;
				if (typeof mutId === "string" && mutId.trim()) {
					clientMutationIdsToLookup.add(mutId.trim());
				}
				const payId = meta.paymentId ?? meta.originalPaymentId;
				if (typeof payId === "string" && isValidUuid(payId.trim())) {
					paymentIdsToLookup.add(payId.trim());
				}
			}

			const sbpOpByMutationId = new Map<string, string>();
			const sbpOpByPaymentId = new Map<string, string>();
			if (clientMutationIdsToLookup.size > 0 || paymentIdsToLookup.size > 0) {
				const lookupConds = [];
				if (clientMutationIdsToLookup.size > 0) {
					lookupConds.push(
						inArray(payments.clientMutationId, Array.from(clientMutationIdsToLookup)),
					);
				}
				if (paymentIdsToLookup.size > 0) {
					lookupConds.push(inArray(payments.id, Array.from(paymentIdsToLookup)));
				}
				const linkedPays = await tx
					.select({
						id: payments.id,
						clientMutationId: payments.clientMutationId,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							lookupConds.length === 1 ? lookupConds[0] : or(...lookupConds),
						),
					)
					.limit(200);
				for (const lp of linkedPays) {
					const opId = extractSbpOpFromStr(lp.clientMutationId);
					if (opId) {
						sbpOpByPaymentId.set(lp.id, opId);
						if (lp.clientMutationId) {
							sbpOpByMutationId.set(lp.clientMutationId, opId);
						}
					}
				}
			}

			const enrichedOps = ops.map((op) => {
				const meta = isPlainRecord(op.metadata) ? op.metadata : null;
				const directOpId =
					(meta && typeof meta.sbpOperationId === "string" && meta.sbpOperationId.trim()) ||
					(meta && extractSbpOpFromStr(meta.clientMutationId)) ||
					(meta && extractSbpOpFromStr(meta.acquiringSourceKey)) ||
					(meta && typeof meta.clientMutationId === "string"
						? sbpOpByMutationId.get(meta.clientMutationId.trim())
						: undefined) ||
					(meta && typeof meta.paymentId === "string"
						? sbpOpByPaymentId.get(meta.paymentId.trim())
						: undefined) ||
					(meta && typeof meta.originalPaymentId === "string"
						? sbpOpByPaymentId.get(meta.originalPaymentId.trim())
						: undefined) ||
					null;
				return directOpId ? { ...op, sbpOperationId: directOpId } : op;
			});

			return reply.send({
				data: serializeBigIntsForJson(enrichedOps),
				total: enrichedOps.length,
			});
		},
	});

	/**
	 * 6. POST /api/cashbox/transactions/:id/retry-fiscalize
	 * Безопасная повторная фискализация чека (54-ФЗ) после восстановления связи/бумаги.
	 */
	const isIdParamsRequest = (
		req: FastifyRequest,
	): req is FastifyRequest<{ Params: { id: string } }> =>
		isPlainRecord(req.params) && typeof req.params.id === "string";

	const handleRetryFiscalize = async ({
		request,
		reply,
	}: {
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const orgId = await requireResolvedStaffOrAdminOrganizationId(
			request,
			reply,
			"retry-fiscalize cash transaction",
		);
		if (reply.sent) return reply;
		if (!orgId) return reply;

		if (!isIdParamsRequest(request)) {
			return reply.code(400).send({
				error: "TransactionIdRequired",
				message: "Не указан идентификатор транзакции для повторной фискализации.",
			});
		}

		return FiscalResilienceService.handleRetryFiscalizeRoute(
			request,
			reply,
			orgId,
		);
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/cashbox/transactions/:id/retry-fiscalize",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		handler: handleRetryFiscalize,
	});

	/**
	 * 7. POST /api/cashbox/payments
	 * Канонический эндпоинт проведения оплаты через кассу: целочисленные копейки (amountKopecks: bigint),
	 * проводка в кассовый журнал cashOperations, обновление баланса cashBoxes и кассовый чек.
	 */
	const handleCashboxPayment = async ({
		organizationId: orgId,
		principal,
		tx,
		request,
		reply,
	}: {
		organizationId: string;
		principal: { userId: string | null };
		tx: TenantDb;
		request: FastifyRequest;
		reply: FastifyReply;
	}) => {
		const idempotencyKey = extractIdempotencyKey(request);
		if (!idempotencyKey) {
			return reply.code(400).send({
				error: "IdempotencyKeyRequired",
				message:
					"Заголовок Idempotency-Key обязателен для проведения кассового платежа (Мандат 8bo).",
			});
		}
		const baseKey = idempotencyKey.includes("#")
			? idempotencyKey.split("#")[0]
			: idempotencyKey;
		if (!isValidUuid(baseKey || "")) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					"Заголовок Idempotency-Key должен содержать валидный UUID/UUIDv7.",
			});
		}

		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);

		const result = await processCashboxPayment(
			orgId,
			request.body,
			idempotencyKey,
			request.log,
			tx,
			principal.userId,
		);
		if (
			result.statusCode === 200 &&
			"data" in result.body &&
			typeof result.body.data === "object" &&
			result.body.data !== null &&
			"isReplay" in result.body.data &&
			Boolean(Reflect.get(result.body.data, "isReplay"))
		) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}
		return reply.code(result.statusCode).send(result.body);
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cashbox/payments",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		handler: handleCashboxPayment,
	});
}
