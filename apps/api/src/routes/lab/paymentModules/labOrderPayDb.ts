import { formatShortEntityCode, kopecksToRub, rubToKopecks } from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { cashBoxes, cashBoxShifts, cashExpenseReasons, cashOperations, labOrders } from "../../../db/schema.js";
import { ensureOrganizationExpenseReasons } from "../../../db/seeds/seed_cash_and_reasons.js";
import { resolveAmountToPayKopecks, resolveTargetCashBox } from "./labOrderCashBoxFinder.js";

export interface LabOrderPayInput {
	readonly cashBoxId?: string | undefined;
	readonly amountRub?: number | undefined;
	readonly amountKopecks?: number | bigint | undefined;
	readonly notes?: string | undefined;
	readonly idempotencyKey?: string | undefined;
}

export type LabOrderPayResult =
	| { readonly kind: "order_not_found" }
	| { readonly kind: "already_paid" }
	| { readonly kind: "invalid_amount" }
	| { readonly kind: "amount_exceeds_cost"; readonly maxAllowedKopecks: number }
	| { readonly kind: "no_cash_box" }
	| { readonly kind: "cash_shift_required" }
	| { readonly kind: "idempotency_conflict" }
	| {
			readonly kind: "insufficient_funds";
			readonly balanceBeforeKopecks: number;
			readonly requestedKopecks: number;
	  }
	| {
			readonly kind: "ok";
			readonly operation: typeof cashOperations.$inferSelect;
			readonly labOrder: typeof labOrders.$inferSelect;
			readonly amountKopecks: number;
			readonly isReplay?: boolean;
	  };

export async function executeLabOrderPayment(
	orgId: string,
	orderId: string,
	input: LabOrderPayInput,
	existingTx?: TenantDb,
): Promise<LabOrderPayResult> {
	const runInTx = async (tx: TenantDb): Promise<LabOrderPayResult> => {
		const [order] = await tx
			.select()
			.from(labOrders)
			.where(and(eq(labOrders.id, orderId), eq(labOrders.organizationId, orgId)))
			.orderBy(asc(labOrders.id))
			.for("update")
			.limit(1);

		if (!order) return { kind: "order_not_found" as const };

		if (input.idempotencyKey) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${orgId}:lab_pay_idem:${input.idempotencyKey}`}, 0))`,
			);
			const [existingOp] = await tx
				.select()
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, orgId),
						sql`${cashOperations.metadata}->>'idempotencyKey' = ${input.idempotencyKey}`,
					),
				)
				.limit(1);

			if (existingOp) {
				if (existingOp.labOrderId && existingOp.labOrderId !== orderId) {
					return { kind: "idempotency_conflict" as const };
				}
				return {
					kind: "ok" as const,
					operation: existingOp,
					labOrder: order,
					amountKopecks: Number(existingOp.amountKopecks ?? 0),
					isReplay: true,
				};
			}
		}

		if (order.paidFromCashOperationId) return { kind: "already_paid" as const };

		const amountToPayKopecks = resolveAmountToPayKopecks(input, order);
		if (amountToPayKopecks <= 0) return { kind: "invalid_amount" as const };

		// Защита розницы клиники (Мандат 8e / Кассовая безопасность):
		// Списание технику из кассы не может превышать себестоимость наряда ЗТЛ!
		// Если себестоимость наряда нулевая или не заполнена — выплата из кассы заблокирована (Дефект 4).
		const orderCostKopecks =
			order.labCostKopecks != null && Number(order.labCostKopecks) > 0
				? Number(order.labCostKopecks)
				: 0;

		if (orderCostKopecks <= 0 || amountToPayKopecks > orderCostKopecks) {
			return { kind: "amount_exceeds_cost" as const, maxAllowedKopecks: orderCostKopecks };
		}

		const targetBox = await resolveTargetCashBox(tx, orgId, input.cashBoxId);
		if (!targetBox) return { kind: "no_cash_box" as const };

		await ensureOrganizationExpenseReasons(tx, orgId);
		const [reason11] = await tx
			.select()
			.from(cashExpenseReasons)
			.where(and(eq(cashExpenseReasons.organizationId, orgId), eq(cashExpenseReasons.code, 11)))
			.limit(1);

		const currentBalanceKopecks = BigInt(targetBox.balanceKopecks ?? 0n);
		const amountToPayBig = BigInt(amountToPayKopecks);
		if (currentBalanceKopecks < amountToPayBig) {
			return {
				kind: "insufficient_funds" as const,
				balanceBeforeKopecks: Number(currentBalanceKopecks),
				requestedKopecks: amountToPayKopecks,
			};
		}
		const balanceAfterKopecks = currentBalanceKopecks - amountToPayBig;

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

		// Наличный расход из ящика "main" без открытой кассовой смены запрещён (расхождение Z-отчёта, 8bm).
		// Безнал и прочие сейфы/счета ("account", "cashless", "extra", "expenses") допустимы без смены.
		if (targetBox.type === "main" && !targetBox.isCashless && !activeShift) {
			return { kind: "cash_shift_required" as const };
		}

		await tx
			.update(cashBoxes)
			.set({
				balanceKopecks: balanceAfterKopecks,
				updatedAt: new Date(),
			})
			.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

		if (activeShift) {
			const prevExpenseKop = BigInt(activeShift.expenseTotalKopecks ?? 0n);
			await tx
				.update(cashBoxShifts)
				.set({
					expenseTotalKopecks: prevExpenseKop + amountToPayBig,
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
				operationType: "expense",
				amountKopecks: amountToPayBig,
				balanceBeforeKopecks: currentBalanceKopecks,
				balanceAfterKopecks: balanceAfterKopecks,
				reasonId: reason11?.id ?? null,
				reasonCode: 11,
				reasonText: `Оплата услуг зуботехнической лаборатории по заказу ${order.orderNumber || `ЛО-${formatShortEntityCode(order.id, 8)}`}${input.notes ? ` (${input.notes})` : ""}`,
				labOrderId: order.id,
				patientId: order.patientId,
				metadata: input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : null,
			})
			.returning();

		if (!operation) {
			throw new Error("Не удалось создать кассовую операцию списания ЗТЛ");
		}

		const [updatedOrder] = await tx
			.update(labOrders)
			.set({ paidFromCashOperationId: operation.id, updatedAt: new Date() })
			.where(and(eq(labOrders.id, order.id), eq(labOrders.organizationId, orgId)))
			.returning();

		if (!updatedOrder) {
			throw new Error("Не удалось обновить статус оплаты наряда лаборатории");
		}

		return {
			kind: "ok" as const,
			operation,
			labOrder: updatedOrder,
			amountKopecks: amountToPayKopecks,
		};
	};
	return existingTx ? runInTx(existingTx) : withTenantWriteCtx(orgId, runInTx);
}
