/**
 * labOrderBatchPatchHandler.ts — Пакетное обновление статусов нарядов ЗТЛ (пакетная сдача курьеру).
 * Мандаты 8e, 8ba: макро-батч вместо поштучной рутины.
 * Полная ACID-транзакционность и идемпотентность (Мандаты 8d, 8zp, 8bo).
 */

import {
	CANONICAL_PG_LAB_STATUSES,
	formatDateRu,
	isValidUuid,
	mapStageToCanonicalPgStatus,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { TenantTxRunner } from "../../../core/routeFactories.js";
import type { LabOrderStatus } from "../../../db/labQuery.js";
import { onTenantTxCommit, type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import { labOrderEvents, labOrders, users } from "../../../db/schema.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { requireVerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { evaluateLabClinicalAccess } from "../ordersCrudRoutes.js";
import { isPermittedLabStatusTransition } from "../ordersCrudModules/labOrderStatusTransitions.js";
import { mapStageOrStatusToMilestone } from "../types.js";
import { executeLabOrderPatchTx } from "./labOrderPatchDb.js";

function toLabOrderStatus(status: string): LabOrderStatus | null {
	const canonical = mapStageToCanonicalPgStatus(status);
	return CANONICAL_PG_LAB_STATUSES.find((candidate) => candidate === canonical) ?? null;
}

const batchStatusSchema = z
	.object({
		orderIds: z
			.array(z.string().uuid("Некорректный UUID наряда ЗТЛ"))
			.min(1, "Выберите хотя бы один наряд ЗТЛ")
			.max(200, "За один раз можно обновить не более 200 нарядов ЗТЛ"),
		status: z.enum([
			"draft",
			"sent",
			"in_progress",
			"shipped",
			"received",
			"ready",
			"ready_in_clinic",
			"refitting",
			"fitted",
			"completed",
			"cancelled",
			"rejected_remake",
		]),
		stage: z.string().optional(),
		notes: z.string().max(2000).optional(),
	})
	.strict();

export async function batchPatchLabOrdersHandler(
	request: FastifyRequest,
	reply: FastifyReply,
	ctx?: { organizationId?: string; tx?: TenantDb; runWriteTx?: TenantTxRunner },
) {
	let orgId = ctx?.organizationId;
	if (!orgId) {
		const principal = await requireVerifiedPrincipal(request, reply, "clinical.write", {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		});
		if (!principal) return;
		orgId = principal.organizationId;
	}

	const { staffRole, evalAccess } = evaluateLabClinicalAccess(request);
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.lab_order.write",
			role: staffRole,
			message: `Недостаточно прав доступа для пакетного обновления нарядов ЗТЛ: ${evalAccess.reason}`,
		});
	}

	const rawIdempotencyKey = request.headers["idempotency-key"];
	const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : null;
	if (idempotencyKey) {
		if (!isValidUuid(idempotencyKey)) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректный заголовок Idempotency-Key (ожидается UUID).",
			});
		}
		if (typeof reply.header === "function") {
			reply.header("Idempotency-Key", idempotencyKey);
		}
	}

	const parsed = batchStatusSchema.safeParse(request.body);
	if (!parsed.success) {
		const firstError = parsed.error.issues[0]?.message ?? "Некорректные параметры пакетного обновления нарядов ЗТЛ.";
		return reply.code(400).send({
			error: "ValidationError",
			message: firstError,
		});
	}

	const { orderIds, status, stage, notes } = parsed.data;
	const sortedOrderIds = Array.from(new Set(orderIds)).sort();
	const targetStatus: LabOrderStatus = toLabOrderStatus(status) ?? "draft";

	const identity = getRequestIdentity(request);
	const actorId = identity.userId ?? request.user?.id ?? null;
	const rawActorName =
		typeof request.user?.fullName === "string" ? request.user.fullName.trim() : "";

	const runBatchTx = async (tx: TenantDb) => {
			let resolvedActorName = rawActorName;
			if (!resolvedActorName && actorId) {
				const [actorRow] = await tx
					.select({ fullName: users.fullName })
					.from(users)
					.where(and(eq(users.id, actorId), eq(users.organizationId, orgId)))
					.limit(1);
				resolvedActorName = actorRow?.fullName?.trim() || "";
			}
			const batchActor = { userId: actorId, fullName: resolvedActorName };
			const updatedOrders: Array<typeof labOrders.$inferSelect> = [];
			const skippedOrders: Array<{ id: string; reason: string }> = [];

			// Детерминированная пакетная блокировка строк (anti-40P01)
			const lockedRows = await tx
				.select()
				.from(labOrders)
				.where(and(eq(labOrders.organizationId, orgId), inArray(labOrders.id, sortedOrderIds)))
				.orderBy(asc(labOrders.id))
				.for("update");
			const lockedById = new Map(lockedRows.map((row) => [row.id, row]));

			const effectiveStage = stage ?? status;
			const isWarrantyBatch =
				targetStatus === "refitting" ||
				effectiveStage === "warranty_rework" ||
				effectiveStage === "correction_remake" ||
				effectiveStage === "correction_required" ||
				effectiveStage === "refitting";
			if (isWarrantyBatch) {
				for (const id of sortedOrderIds) {
					const result = await executeLabOrderPatchTx(
						tx,
						orgId,
						id,
						{ stage: effectiveStage, notes: notes ?? "Пакетная сдача наряда ЗТЛ курьеру" },
						targetStatus,
						undefined,
						batchActor,
					);
					if (result.kind === "ok") {
						updatedOrders.push(result.updated);
					} else if (result.kind === "not_found") {
						skippedOrders.push({ id, reason: "Заказ не найден" });
					} else if (result.kind === "parent_order_not_found") {
						skippedOrders.push({ id, reason: "Исходный заказ ЗТЛ не найден" });
					} else if (result.kind === "appointment_not_found") {
						skippedOrders.push({ id, reason: "Запись на примерку не найдена" });
					} else if (result.kind === "laboratory_not_found") {
						skippedOrders.push({ id, reason: "Зуботехническая лаборатория не найдена" });
					} else if (result.kind === "doctor_not_found") {
						skippedOrders.push({ id, reason: "Указанный врач не найден или неактивен" });
					} else if (result.kind === "locked_installed") {
						skippedOrders.push({ id, reason: "Заказ заблокирован в статусе installed" });
					} else if (result.kind === "invalid_due_date") {
						skippedOrders.push({ id, reason: "Некорректная дата срока выполнения" });
					} else if (result.kind === "invalid_amount") {
						skippedOrders.push({ id, reason: "Некорректная сумма наряда ЗТЛ" });
					} else if (result.kind === "invalid_transition") {
						skippedOrders.push({
							id,
							reason: `Недопустимый переход из «${result.currentStatus}» в «${result.targetStatus}»`,
						});
					}
				}
			} else {
				const canonicalTarget = toLabOrderStatus(targetStatus);
				const eligibleIds: string[] = [];

				for (const id of sortedOrderIds) {
					const currentOrder = lockedById.get(id);
					if (!currentOrder) {
						skippedOrders.push({ id, reason: "Заказ не найден" });
						continue;
					}
					if (currentOrder.isLockedInstalled) {
						skippedOrders.push({ id, reason: "Заказ заблокирован в статусе installed" });
						continue;
					}
					const currentStatus = toLabOrderStatus(currentOrder.status) ?? "draft";
					if (!canonicalTarget) {
						skippedOrders.push({
							id,
							reason: `Недопустимый переход из «${currentStatus}» в «${targetStatus}»`,
						});
						continue;
					}
					if (canonicalTarget !== currentOrder.status && !isPermittedLabStatusTransition(currentStatus, canonicalTarget)) {
						skippedOrders.push({
							id,
							reason: `Недопустимый переход из «${currentStatus}» в «${canonicalTarget}»`,
						});
						continue;
					}
					eligibleIds.push(id);
				}

				if (eligibleIds.length > 0 && canonicalTarget) {
					const now = new Date();
					const noteTrimmed = (notes ?? "Пакетная сдача наряда ЗТЛ курьеру").trim();
					const orgTz = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIMEZONE;
					const prefixedNote = `[${formatDateRu(now, orgTz)}]: ${noteTrimmed}`;
					const isInstalledOrCompleted =
						canonicalTarget === "completed" ||
						effectiveStage === "installed" ||
						effectiveStage === "fixed" ||
						effectiveStage === "patient_fixation";

					const batchUpdated = await tx
						.update(labOrders)
						.set({
							status: canonicalTarget,
							stage: effectiveStage,
							updatedAt: now,
							...(canonicalTarget === "sent" ? { sentAt: sql`COALESCE(${labOrders.sentAt}, ${now})` } : {}),
							...(canonicalTarget === "completed" ? { completedAt: sql`COALESCE(${labOrders.completedAt}, ${now})` } : {}),
							...(canonicalTarget === "cancelled"
								? { cancelledAt: sql`COALESCE(${labOrders.cancelledAt}, ${now})` }
								: {
										cancelledAt: sql`CASE WHEN ${labOrders.status} = ${canonicalTarget} THEN ${labOrders.cancelledAt} ELSE NULL END`,
									}),
							...(isInstalledOrCompleted
								? { isLockedInstalled: true, installedAt: sql`COALESCE(${labOrders.installedAt}, ${now})` }
								: {}),
							...(noteTrimmed
								? {
										clinicalNotes: sql`CASE WHEN ${labOrders.clinicalNotes} IS NULL OR ${labOrders.clinicalNotes} = '' THEN ${prefixedNote} ELSE ${labOrders.clinicalNotes} || E'\n' || ${prefixedNote} END`,
									}
								: {}),
						})
						.where(and(eq(labOrders.organizationId, orgId), inArray(labOrders.id, eligibleIds)))
						.returning();

					updatedOrders.push(...batchUpdated);

					const milestone = mapStageOrStatusToMilestone(effectiveStage || canonicalTarget);
					const eventNotes = noteTrimmed || `Смена этапа: ${effectiveStage || canonicalTarget}`;
					const emptyPhotoUrls: string[] = [];
					await tx.insert(labOrderEvents).values(
						batchUpdated.map((order) => ({
							organizationId: orgId,
							labOrderId: order.id,
							milestone,
							actorType: "clinic_doctor" as const,
							actorId,
							actorName: resolvedActorName,
							notes: eventNotes,
							photoUrls: emptyPhotoUrls,
						})),
					);
				}
			}

			const payload = {
				success: true,
				updatedCount: updatedOrders.length,
				skippedCount: skippedOrders.length,
				orders: updatedOrders,
				skipped: skippedOrders,
			};

			onTenantTxCommit(() => {
				for (const order of updatedOrders) {
					wsBroker.broadcastToOrganization(orgId, {
						type: "LAB_ORDER_UPDATED",
						payload: {
							patientId: order.patientId,
							orderId: order.id,
							status: order.status,
						},
					});
				}
			});

			return { kind: "ok" as const, updatedOrders, payload };
		};

	try {
		const batchResult = ctx?.tx
			? await runBatchTx(ctx.tx)
			: await (ctx?.runWriteTx ?? ((fn) => withTenantWriteCtx(orgId, fn)))(runBatchTx);

		return reply.send(batchResult.payload);
	} catch (err: unknown) {
		request.log.error(
			{ err, orgId, orderIdsCount: orderIds.length },
			"Failed to batch patch dental laboratory orders in batchPatchLabOrdersHandler",
		);
		return reply.code(500).send({
			error: "DatabaseError",
			message: "Не удалось выполнить пакетное обновление нарядов ЗТЛ. Повторите попытку позже.",
		});
	}
}
