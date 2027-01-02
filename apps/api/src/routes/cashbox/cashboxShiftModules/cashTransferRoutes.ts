/**
 * cashTransferRoutes.ts — Cash Introduction & Cash Withdrawal Endpoints.
 *
 * Implements:
 * - POST /api/cash/cash-introduction
 * - POST /api/cash/cash-withdrawal
 *
 * Strict compliance with:
 * - Order 804n / 54-FZ cash transfer accounting
 * - Mandate 8i: Integer kopeck exact arithmetic (calculateBalanceAdd / calculateBalanceSubtract)
 * - Safe pessimistic locking for cash drawer concurrency
 */

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { kopecksToNumericString, rublesToKopecks } from "@dental/shared";
import { CASHBOX_WRITE_PERMISSION } from "../../../security/cashboxAccessGuard.js";
import { requireResolvedStaffOrAdminOrganizationId } from "../../../security/tenantContext.js";
import { defineTenantMutation } from "../../../core/routeFactories.js";
import type { TenantDb } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
} from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import {
	cashIntroductionBodySchema,
	cashWithdrawalBodySchema,
} from "../cashboxSchemas.js";
import type {
	CashIntroductionResponseBody,
	CashWithdrawalResponseBody,
} from "../types.js";

export function registerCashTransferRoutes(app: FastifyInstance): void {
	/**
	 * 1. POST /api/cash/cash-introduction
	 * Служебное внесение наличных/разменной монеты в кассу.
	 */
	const handleCashIntroduction = async (
		request: FastifyRequest,
		reply: FastifyReply,
		externalCtx?: { organizationId: string; tx: TenantDb },
	) => {
		const orgId =
			externalCtx?.organizationId ??
			(await requireResolvedStaffOrAdminOrganizationId(
				request,
				reply,
				"cash introduction",
			));
		if (reply.sent) return reply;
		if (!orgId) return reply;

		const rawKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
		const idempotencyKey = typeof rawKey === "string" ? rawKey.trim() : Array.isArray(rawKey) ? rawKey[0]?.trim() : undefined;
		if (!idempotencyKey) {
			return reply.code(400).send({
				error: "IdempotencyKeyRequired",
				message: "Для проведения операции внесения обязателен заголовок Idempotency-Key (UUIDv7).",
			});
		}
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}

		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);

		const parsed = cashIntroductionBodySchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректная сумма внесения (должна быть больше нуля с точностью до копейки).",
				details: parsed.error.issues,
			});
		}

		const { cashBoxId, amountRub, reasonText, operatorId } = parsed.data;

		const runIntro = async (tx: TenantDb) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_transfer:' || ${idempotencyKey}))`,
			);

			await ensureOrganizationCashBoxes(tx, orgId);
			await assertAccountingPeriodOpen(tx, orgId, new Date());

			const [existingOp] = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${idempotencyKey}`,
					),
				)
				.limit(1);

			if (existingOp) {
				const requestedKop = BigInt(rublesToKopecks(amountRub));
				const boxMismatch = Boolean(cashBoxId && existingOp.cashBoxId !== cashBoxId);
				if (
					existingOp.operationType !== "introduction" ||
					existingOp.amountKopecks !== requestedKop ||
					boxMismatch
				) {
					return { kind: "idempotency_conflict" as const };
				}
				const [currentBox] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, existingOp.cashBoxId), eq(cashBoxes.organizationId, orgId)))
					.limit(1);

				return { kind: "ok" as const, operation: existingOp, cashBox: currentBox, isReplay: true };
			}

			let targetBox: typeof cashBoxes.$inferSelect | undefined;
			if (cashBoxId) {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, orgId)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				targetBox = box;
			} else {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, "main")))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				targetBox = box;
			}

			if (!targetBox) {
				return { kind: "box_not_found" as const };
			}

			const amountKopecks = BigInt(rublesToKopecks(amountRub));
			const beforeKop = targetBox.balanceKopecks ?? 0n;
			const afterKop = beforeKop + amountKopecks;

			// Находим активную смену
			const [activeShift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, orgId),
						eq(cashBoxShifts.cashBoxId, targetBox.id),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.for("update")
				.limit(1);

			// Обновляем баланс кассы
			const [updatedBox] = await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: afterKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)))
				.returning();

			// Обновляем статистику смены
			if (activeShift) {
				const prevIncomeKop = activeShift.incomeTotalKopecks ?? 0n;
				const nextIncomeKop = prevIncomeKop + amountKopecks;
				await tx
					.update(cashBoxShifts)
					.set({
						incomeTotalKopecks: nextIncomeKop,
						updatedAt: new Date(),
					})
					.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
			}

			// Регистрируем кассовую проводку
			const [operation] = await tx
				.insert(cashOperations)
				.values({
					organizationId: orgId,
					cashBoxId: targetBox.id,
					shiftId: activeShift?.id ?? null,
					operationType: "introduction",
					amountKopecks,
					balanceBeforeKopecks: beforeKop,
					balanceAfterKopecks: afterKop,
					reasonText,
					operatorId: operatorId ?? null,
					metadata: idempotencyKey ? { idempotencyKey } : null,
				})
				.returning();

			if (!operation || !updatedBox) {
				throw new Error("Не удалось зафиксировать операцию служебного внесения в кассу");
			}

			return { kind: "ok" as const, operation, cashBox: updatedBox, isReplay: false };
		};
		const result = externalCtx
			? await runIntro(externalCtx.tx)
			: await withTenantWriteCtx(orgId, runIntro);

		if (result.kind === "idempotency_conflict") {
			return reply.code(409).send({
				error: "IdempotencyKeyConflict",
				message: "Этот ключ операции уже использован для другой кассовой операции.",
			});
		}

		if (result.kind === "box_not_found" || !result.cashBox) {
			return reply.code(404).send({
				error: "CashBoxNotFound",
				message: "Кассовый счет для внесения не найден.",
			});
		}

		if (idempotencyKey) {
			reply.header("X-Idempotency-Key", idempotencyKey);
		}
		if (result.isReplay) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		const response: CashIntroductionResponseBody = {
			success: true,
			message: `Служебное внесение ${kopecksToNumericString(rublesToKopecks(amountRub))} ₽ проведено.`,
			operation: result.operation,
			cashBox: result.cashBox,
		};

		return reply.send(response);
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cash/cash-introduction",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		handler: async ({ organizationId, tx, request, reply }) =>
			handleCashIntroduction(request, reply, { organizationId, tx }),
	});

	/**
	 * 2. POST /api/cash/cash-withdrawal
	 * Служебное изъятие / инкассация наличных из кассы.
	 */
	const handleCashWithdrawal = async (
		request: FastifyRequest,
		reply: FastifyReply,
		externalCtx?: { organizationId: string; tx: TenantDb },
	) => {
		const orgId =
			externalCtx?.organizationId ??
			(await requireResolvedStaffOrAdminOrganizationId(
				request,
				reply,
				"cash withdrawal",
			));
		if (reply.sent) return reply;
		if (!orgId) return reply;

		const rawKey = request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
		const idempotencyKey = typeof rawKey === "string" ? rawKey.trim() : Array.isArray(rawKey) ? rawKey[0]?.trim() : undefined;
		if (!idempotencyKey) {
			return reply.code(400).send({
				error: "IdempotencyKeyRequired",
				message: "Для проведения операции изъятия обязателен заголовок Idempotency-Key (UUIDv7).",
			});
		}
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}

		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);

		const parsed = cashWithdrawalBodySchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректная сумма изъятия (должна быть больше нуля с точностью до копейки).",
				details: parsed.error.issues,
			});
		}

		const { cashBoxId, amountRub, reasonText, operatorId } = parsed.data;

		const runWithdrawal = async (tx: TenantDb) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_transfer:' || ${idempotencyKey}))`,
			);

			await ensureOrganizationCashBoxes(tx, orgId);
			await assertAccountingPeriodOpen(tx, orgId, new Date());

			const [existingOp] = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${idempotencyKey}`,
					),
				)
				.limit(1);

			if (existingOp) {
				const requestedKop = BigInt(rublesToKopecks(amountRub));
				const boxMismatch = Boolean(cashBoxId && existingOp.cashBoxId !== cashBoxId);
				if (
					existingOp.operationType !== "withdrawal" ||
					existingOp.amountKopecks !== requestedKop ||
					boxMismatch
				) {
					return { kind: "idempotency_conflict" as const };
				}
				const [currentBox] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, existingOp.cashBoxId), eq(cashBoxes.organizationId, orgId)))
					.limit(1);

				return { kind: "ok" as const, operation: existingOp, cashBox: currentBox, isReplay: true };
			}

			let targetBox: typeof cashBoxes.$inferSelect | undefined;
			if (cashBoxId) {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, orgId)))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				targetBox = box;
			} else {
				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, "main")))
					.orderBy(asc(cashBoxes.id))
					.for("update")
					.limit(1);
				targetBox = box;
			}

			if (!targetBox) {
				return { kind: "box_not_found" as const };
			}

			const amountKopecks = BigInt(rublesToKopecks(amountRub));
			const beforeKop = targetBox.balanceKopecks ?? 0n;
			if (beforeKop < amountKopecks) {
				return {
					kind: "insufficient_funds" as const,
					balanceBeforeKopecks: beforeKop,
					requestedAmountKopecks: amountKopecks,
				};
			}

			const rawAfterKop = beforeKop - amountKopecks;
			const afterKop = rawAfterKop > 0n ? rawAfterKop : 0n;

			const [activeShift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, orgId),
						eq(cashBoxShifts.cashBoxId, targetBox.id),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.for("update")
				.limit(1);

			const [updatedBox] = await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: afterKop,
					updatedAt: new Date(),
				})
				.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)))
				.returning();

			if (activeShift) {
				const prevExpenseKop = activeShift.expenseTotalKopecks ?? 0n;
				const nextExpenseKop = prevExpenseKop + amountKopecks;
				await tx
					.update(cashBoxShifts)
					.set({
						expenseTotalKopecks: nextExpenseKop,
						updatedAt: new Date(),
					})
					.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
			}

			const [operation] = await tx
				.insert(cashOperations)
				.values({
					organizationId: orgId,
					cashBoxId: targetBox.id,
					shiftId: activeShift?.id ?? null,
					operationType: "withdrawal",
					amountKopecks,
					balanceBeforeKopecks: beforeKop,
					balanceAfterKopecks: afterKop,
					reasonText,
					operatorId: operatorId ?? null,
					metadata: idempotencyKey ? { idempotencyKey } : null,
				})
				.returning();

			if (!operation || !updatedBox) {
				throw new Error("Не удалось зафиксировать операцию служебного изъятия из кассы");
			}

			return { kind: "ok" as const, operation, cashBox: updatedBox, isReplay: false };
		};
		const result = externalCtx
			? await runWithdrawal(externalCtx.tx)
			: await withTenantWriteCtx(orgId, runWithdrawal);

		if (result.kind === "idempotency_conflict") {
			return reply.code(409).send({
				error: "IdempotencyKeyConflict",
				message: "Этот ключ операции уже использован для другой кассовой операции.",
			});
		}

		if (result.kind === "box_not_found") {
			return reply.code(404).send({
				error: "CashBoxNotFound",
				message: "Кассовый счет не найден.",
			});
		}

		if (result.kind === "insufficient_funds") {
			return reply.code(400).send({
				error: "InsufficientFunds",
				message: `Недостаточно средств в кассе для изъятия. Доступно: ${kopecksToNumericString(result.balanceBeforeKopecks)} ₽, запрошено: ${kopecksToNumericString(result.requestedAmountKopecks)} ₽.`,
			});
		}

		if (!result.cashBox) {
			return reply.code(404).send({
				error: "CashBoxNotFound",
				message: "Кассовый счет не найден.",
			});
		}

		if (idempotencyKey) {
			reply.header("X-Idempotency-Key", idempotencyKey);
		}
		if (result.isReplay) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		const response: CashWithdrawalResponseBody = {
			success: true,
			message: `Инкассировали ${kopecksToNumericString(rublesToKopecks(amountRub))} ₽.`,
			operation: result.operation,
			cashBox: result.cashBox,
		};

		return reply.send(response);
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cash/cash-withdrawal",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		handler: async ({ organizationId, tx, request, reply }) =>
			handleCashWithdrawal(request, reply, { organizationId, tx }),
	});

	/**
	 * 3. POST /api/cash/cash-transfer
	 * Межкассовое перемещение средств между двумя кассами одной клиники (в одной ACID-транзакции).
	 */
	const cashBoxTransferBodySchema = z
		.object({
			fromCashBoxId: z.string().uuid("Некорректный ID исходной кассы"),
			toCashBoxId: z.string().uuid("Некорректный ID целевой кассы"),
			amountRub: z
				.number()
				.positive("Сумма перевода должна быть строго больше 0")
				.finite(),
			reasonText: z
				.string()
				.trim()
				.min(1, "Укажите основание перемещения")
				.max(250)
				.default("Межкассовое перемещение средств"),
			operatorId: z.string().uuid().optional().nullable(),
		})
		.strict();

	const handleCashBoxTransfer = async (
		request: FastifyRequest,
		reply: FastifyReply,
		externalCtx?: { organizationId: string; tx: TenantDb },
	) => {
		const orgId =
			externalCtx?.organizationId ??
			(await requireResolvedStaffOrAdminOrganizationId(
				request,
				reply,
				"cash box transfer",
			));
		if (reply.sent) return reply;
		if (!orgId) return reply;

		const rawKey =
			request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
		const idempotencyKey =
			typeof rawKey === "string"
				? rawKey.trim()
				: Array.isArray(rawKey)
					? rawKey[0]?.trim()
					: undefined;
		if (!idempotencyKey) {
			return reply.code(400).send({
				error: "IdempotencyKeyRequired",
				message:
					"Для проведения межкассового перевода обязателен заголовок Idempotency-Key (UUIDv7).",
			});
		}
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7).",
			});
		}

		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);

		const parsed = cashBoxTransferBodySchema.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры межкассового перевода.",
				details: parsed.error.issues,
			});
		}

		const { fromCashBoxId, toCashBoxId, amountRub, reasonText, operatorId } =
			parsed.data;
		if (fromCashBoxId === toCashBoxId) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Нельзя выполнить перевод в ту же самую кассу.",
			});
		}

		const amountKopecks = BigInt(rublesToKopecks(amountRub));
		if (amountKopecks <= 0n) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Сумма перевода должна быть больше 0 копеек.",
			});
		}

		const runTransfer = async (tx: TenantDb) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_transfer:' || ${idempotencyKey}))`,
			);
			await ensureOrganizationCashBoxes(tx, orgId);
			await assertAccountingPeriodOpen(tx, orgId, new Date());

			const [existingOutOp] = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${idempotencyKey}`,
					),
				)
				.limit(1);

			if (existingOutOp) {
				const existingMeta = existingOutOp.metadata;
				const existingCounterpartyId =
					existingMeta && typeof existingMeta === "object" && !Array.isArray(existingMeta)
						? Reflect.get(existingMeta, "counterpartyCashBoxId")
						: undefined;
				if (
					existingOutOp.operationType !== "transfer" ||
					existingOutOp.amountKopecks !== amountKopecks ||
					existingOutOp.cashBoxId !== fromCashBoxId ||
					existingCounterpartyId !== toCashBoxId
				) {
					return { kind: "idempotency_conflict" as const };
				}
				const [existingInOp] = await tx
					.select()
					.from(cashOperations)
					.where(
						and(
							eq(cashOperations.organizationId, orgId),
							eq(cashOperations.operationType, "transfer"),
							sql`${cashOperations.metadata}->>'parentIdempotencyKey' = ${idempotencyKey}`,
						),
					)
					.limit(1);
				const boxes = await tx
					.select()
					.from(cashBoxes)
					.where(
						and(
							eq(cashBoxes.organizationId, orgId),
							inArray(cashBoxes.id, [fromCashBoxId, toCashBoxId]),
						),
					);
				const fromBox = boxes.find((b) => b.id === fromCashBoxId);
				const toBox = boxes.find((b) => b.id === toCashBoxId);
				return {
					kind: "ok" as const,
					isReplay: true,
					outOperation: existingOutOp,
					inOperation: existingInOp ?? null,
					fromCashBox: fromBox ?? null,
					toCashBox: toBox ?? null,
				};
			}

			// Deterministic lock order (ORDER BY id ASC FOR UPDATE) prevents PG 40P01 deadlocks
			const orderedIds = [fromCashBoxId, toCashBoxId].sort();
			const lockedBoxes = await tx
				.select()
				.from(cashBoxes)
				.where(
					and(
						eq(cashBoxes.organizationId, orgId),
						inArray(cashBoxes.id, orderedIds),
					),
				)
				.orderBy(cashBoxes.id)
				.for("update");

			const fromBox = lockedBoxes.find((b) => b.id === fromCashBoxId);
			const toBox = lockedBoxes.find((b) => b.id === toCashBoxId);
			if (!fromBox || !toBox) {
				return { kind: "box_not_found" as const };
			}

			const fromBeforeKop = fromBox.balanceKopecks ?? 0n;
			if (fromBeforeKop < amountKopecks) {
				return {
					kind: "insufficient_funds" as const,
					balanceBeforeKopecks: fromBeforeKop,
					requestedAmountKopecks: amountKopecks,
				};
			}
			const fromAfterKop = fromBeforeKop - amountKopecks;

			const toBeforeKop = toBox.balanceKopecks ?? 0n;
			const toAfterKop = toBeforeKop + amountKopecks;

			const now = new Date();
			const [updatedFromBox] = await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: fromAfterKop,
					updatedAt: now,
				})
				.where(and(eq(cashBoxes.id, fromBox.id), eq(cashBoxes.organizationId, orgId)))
				.returning();

			const [updatedToBox] = await tx
				.update(cashBoxes)
				.set({
					balanceKopecks: toAfterKop,
					updatedAt: now,
				})
				.where(and(eq(cashBoxes.id, toBox.id), eq(cashBoxes.organizationId, orgId)))
				.returning();

			const openShifts = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, orgId),
						inArray(cashBoxShifts.cashBoxId, [fromBox.id, toBox.id]),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.for("update");
			const fromShift = openShifts.find((s) => s.cashBoxId === fromBox.id);
			const toShift = openShifts.find((s) => s.cashBoxId === toBox.id);

			const [outOperation] = await tx
				.insert(cashOperations)
				.values({
					organizationId: orgId,
					cashBoxId: fromBox.id,
					shiftId: fromShift?.id ?? null,
					operationType: "transfer",
					amountKopecks,
					balanceBeforeKopecks: fromBeforeKop,
					balanceAfterKopecks: fromAfterKop,
					reasonText: `${reasonText} (→ ${toBox.name})`,
					operatorId: operatorId ?? null,
					metadata: {
						idempotencyKey,
						transferDirection: "out",
						counterpartyCashBoxId: toBox.id,
					},
				})
				.returning();

			const [inOperation] = await tx
				.insert(cashOperations)
				.values({
					organizationId: orgId,
					cashBoxId: toBox.id,
					shiftId: toShift?.id ?? null,
					operationType: "transfer",
					amountKopecks,
					balanceBeforeKopecks: toBeforeKop,
					balanceAfterKopecks: toAfterKop,
					reasonText: `${reasonText} (← ${fromBox.name})`,
					operatorId: operatorId ?? null,
					metadata: {
						idempotencyKey: `${idempotencyKey}:in`,
						parentIdempotencyKey: idempotencyKey,
						transferDirection: "in",
						counterpartyCashBoxId: fromBox.id,
					},
				})
				.returning();

			if (!outOperation || !inOperation || !updatedFromBox || !updatedToBox) {
				throw new Error("Не удалось завершить межкассовое перемещение средств.");
			}

			return {
				kind: "ok" as const,
				isReplay: false,
				outOperation,
				inOperation,
				fromCashBox: updatedFromBox,
				toCashBox: updatedToBox,
			};
		};
		const result = externalCtx
			? await runTransfer(externalCtx.tx)
			: await withTenantWriteCtx(orgId, runTransfer);

		if (result.kind === "idempotency_conflict") {
			return reply.code(409).send({
				error: "IdempotencyKeyConflict",
				message: "Этот ключ операции уже использован для другой кассовой операции.",
			});
		}

		if (result.kind === "box_not_found") {
			return reply.code(404).send({
				error: "CashBoxNotFound",
				message: "Исходный или целевой кассовый счёт не найден.",
			});
		}

		if (result.kind === "insufficient_funds") {
			return reply.code(400).send({
				error: "InsufficientFunds",
				message: `Недостаточно средств в исходной кассе для перевода. Доступно: ${kopecksToNumericString(result.balanceBeforeKopecks)} ₽, запрошено: ${kopecksToNumericString(result.requestedAmountKopecks)} ₽.`,
			});
		}

		if (result.isReplay) {
			reply.header("idempotency-replayed", "true");
			reply.header("x-idempotency-replayed", "true");
		}

		return reply.send({
			success: true,
			message: `Перевели ${kopecksToNumericString(BigInt(rublesToKopecks(amountRub)))} ₽ между кассами.`,
			outOperation: result.outOperation,
			inOperation: result.inOperation,
			fromCashBox: result.fromCashBox,
			toCashBox: result.toCashBox,
		});
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/cash/cash-transfer",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		handler: async ({ organizationId, tx, request, reply }) =>
			handleCashBoxTransfer(request, reply, { organizationId, tx }),
	});
}
