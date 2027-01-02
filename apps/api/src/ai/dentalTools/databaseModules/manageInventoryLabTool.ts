/**
 * manageInventoryLabTool.ts — Domain multiplexer for FEFO warehouse inventory
 * (Soft Negative Stock allowed per Mandate 8v/8aa), batch BOM write-off,
 * dental laboratory orders (ЗТЛ), and batch autoclave logs.
 *
 * Reuses `fefoStockService` and `saveShiftAutoclaveRecords` (SSOT).
 * Zero physical-world simulators, zero per-pouch tracking.
 */

import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, lte, ne } from "drizzle-orm";
import { z } from "zod";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	inventoryItems,
	inventorySuppliers,
	labOrders,
	labSettlementActs,
	patients,
	procedureTechCards,
	purchaseOrderItems,
	purchaseOrders,
	sterilizationLogs,
	stockBatches,
} from "../../../db/schema.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { saveShiftAutoclaveRecords } from "../../../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { fefoStockService } from "../../../services/inventory/fefoStockService.js";
import { reconcileLabSettlementActPayment } from "../../../services/labExchange/labSettlementService.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	buildConflictOutcome,
	buildForbiddenOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkCashboxStaffAllowed,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	effectiveUserRole,
	formatMoney,
	readActionName,
	resolvePatientId,
} from "./domainToolGuards.js";
import { executeInventoryStornoAction } from "./inventoryStornoToolAction.js";

const READ_ACTIONS = new Set([
	"list_inventory",
	"list_low_stock",
	"list_tech_cards",
	"list_lab_orders",
	"list_sterilization_logs",
]);

const HARD_LOCK_ACTIONS = new Set([
	"receive_batch",
	"writeoff_bom_batch",
	"storno",
	"create_lab_order",
	"update_lab_order_status",
	"cancel_lab_order",
	"pay_order",
	"create_purchase_order",
	"log_autoclave_batch",
]);

export const manageInventoryLabSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("list_inventory"),
		limit: z.number().int().min(1).max(60).default(30),
	}).strict(),
	z.object({
		action: z.literal("list_low_stock"),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("receive_batch"),
		inventoryItemId: z.string().uuid(),
		batchNumber: z.string().trim().min(1).max(80),
		expirationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		quantity: z.number().positive(),
		purchasePricePerUnitRub: z.number().nonnegative().optional(),
		notes: z.string().max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("writeoff_bom_batch"),
		items: z.array(z.object({
			inventoryItemId: z.string().uuid(),
			quantity: z.number().positive(),
			reason: z.string().max(240).optional(),
		}).strict()).min(1).max(50),
		visitId: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_tech_cards"),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("list_lab_orders"),
		status: z.string().trim().max(40).optional(),
		patientId: z.string().uuid().optional(),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("create_lab_order"),
		patientId: z.string().uuid().optional(),
		laboratoryName: z.string().trim().min(1).max(160),
		toothFdi: z.string().trim().max(40).optional(),
		material: z.string().trim().max(160),
		colorVita: z.string().trim().max(32).optional(),
		labCostKopecks: z.number().int().nonnegative().default(0),
		priceKopecks: z.number().int().nonnegative().default(0),
		dueDate: z.string().optional(),
		clinicalNotes: z.string().max(1000).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update_lab_order_status"),
		labOrderId: z.string().uuid(),
		status: z.enum(["draft", "sent", "in_progress", "shipped", "received", "refitting", "completed", "cancelled"]),
		labComments: z.string().max(600).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_sterilization_logs"),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("log_autoclave_batch"),
		dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		cycles: z.array(z.object({
			deviceName: z.string().trim().max(120).optional(),
			cycleNumber: z.number().int().min(1).max(99).optional(),
			targetTemperatureC: z.number().min(100).max(200).default(134),
			targetPressureBar: z.number().min(0).max(5).default(2.1),
			exposureTimeMinutes: z.number().int().min(1).max(120).default(5),
			packagedItemsCount: z.number().int().min(1).max(500).default(10),
			chemicalIndicator5Verified: z.boolean().default(true),
			itemsDescriptionRu: z.string().max(240).optional(),
		}).strict()).min(1).max(20),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("cancel_lab_order"),
		labOrderId: z.string().uuid().optional(),
		orderId: z.string().uuid().optional(),
		reason: z.string().trim().min(2).max(400),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("create_purchase_order"),
		supplierId: z.string().uuid(),
		items: z.array(z.object({
			inventoryItemId: z.string().uuid(),
			itemTitle: z.string().trim().min(1).max(200).optional(),
			orderedPacks: z.number().positive().default(1),
			packMultiplier: z.number().positive().default(1),
			unitCostKopecks: z.number().int().nonnegative().default(0),
		}).strict()).min(1).max(50),
		notes: z.string().max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("storno"),
		transactionId: z.string().uuid().optional(),
		visitId: z.string().uuid().optional(),
		items: z.array(z.object({
			inventoryItemId: z.string().uuid().optional(),
			name: z.string().trim().min(1).max(200).optional(),
			quantity: z.number().finite().positive(),
		}).strict()).min(1).max(50).optional(),
		services: z.array(z.object({
			serviceId: z.string().uuid().optional(),
			serviceCode: z.string().trim().min(1).max(60).optional(),
			title: z.string().trim().min(1).max(240).optional(),
			quantity: z.number().finite().positive().default(1),
		}).strict()).min(1).max(20).optional(),
		reason: z.string().trim().min(2).max(400),
		notes: z.string().trim().max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("pay_order"),
		actId: z.string().uuid().optional(),
		labOrderId: z.string().uuid().optional(),
		bankStatementTxId: z.string().uuid().optional(),
		cashBoxId: z.string().uuid().optional(),
		amountKopecks: z.number().int().positive().optional(),
		note: z.string().trim().max(400).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageInventoryLabInput = z.infer<typeof manageInventoryLabSchema>;

export async function handleManageInventoryLab(
	args: ManageInventoryLabInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;
	const isRead = READ_ACTIONS.has(args.action);
	if (args.action === "pay_order") {
		const staffDenied = checkCashboxStaffAllowed(context, "оплата акта лаборатории");
		if (staffDenied) return staffDenied;
		const finDenied = await checkToolPermissionWithOverrides(context, "finance.write", {
			allowSoloDoctorOverride: true,
		});
		if (finDenied) return finDenied;
	} else if (args.action === "list_lab_orders") {
		const clinDenied = await checkToolPermissionWithOverrides(context, "clinical.read", {
			allowSoloDoctorOverride: true,
		});
		if (clinDenied) return clinDenied;
		const evalAccess = evaluateClinicalAccess(effectiveUserRole(context) ?? null);
		if (!evalAccess.hasClinicalAccess) {
			return buildForbiddenOutcome(`Отказ в доступе к нарядам лаборатории: ${evalAccess.reason}`);
		}
	} else {
		const permDenied = await checkToolPermissionWithOverrides(
			context,
			isRead ? "inventory.read" : "inventory.write",
		);
		if (permDenied) return permDenied;
	}

	switch (args.action) {
		case "list_inventory": {
			return withTenantReadCtx(orgId, async (tx) => {
					const items = await tx
						.select()
						.from(inventoryItems)
						.where(eq(inventoryItems.organizationId, orgId))
						.orderBy(desc(inventoryItems.updatedAt))
						.limit(args.limit);
					const batches = await tx
						.select()
						.from(stockBatches)
						.where(and(eq(stockBatches.organizationId, orgId), eq(stockBatches.status, "active")))
						.orderBy(stockBatches.expirationDate)
						.limit(100);
					return {
						success: true,
						itemsCount: items.length,
						items: items.map((i) => ({
							id: i.id,
							name: i.name,
							category: i.category,
							unit: i.unit,
							currentQty: i.currentQty,
							minQty: i.minQty,
							unitCostKopecks: i.unitCostKopecks.toString(),
							expirationDate: i.expirationDate,
						})),
						activeBatches: batches.slice(0, 30).map((b) => ({
							id: b.id,
							inventoryItemId: b.inventoryItemId,
							batchNumber: b.batchNumber,
							remainingQty: b.remainingQty,
							expirationDate: b.expirationDate,
						})),
						message: `Позиций на складе: ${items.length}, активных партий FEFO: ${batches.length}.`,
					};
				});
		}

		case "list_low_stock": {
			return withTenantReadCtx(orgId, async (tx) => {
					const rows = await tx
						.select()
						.from(inventoryItems)
						.where(
							and(
								eq(inventoryItems.organizationId, orgId),
								lte(inventoryItems.currentQty, inventoryItems.minQty),
							),
						)
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						lowStockItems: rows.map((r) => ({
							id: r.id,
							name: r.name,
							unit: r.unit,
							currentQty: r.currentQty,
							minQty: r.minQty,
						})),
						message: `Позиций ниже минимального остатка: ${rows.length}.`,
					};
				});
		}

		case "receive_batch": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`оприходование партии «${args.batchNumber}» (${args.quantity})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const created = await fefoStockService.receiveBatch(tx, {
					organizationId: orgId,
					inventoryItemId: args.inventoryItemId,
					batchNumber: args.batchNumber,
					expirationDate: args.expirationDate,
					quantity: args.quantity,
					purchasePricePerUnit: args.purchasePricePerUnitRub ?? null,
					userId: context.userId ?? context.doctorId ?? null,
					notes: args.notes ?? null,
				});
				return {
					success: true,
					batch: {
						id: created.id,
						inventoryItemId: created.inventoryItemId,
						batchNumber: created.batchNumber,
						expirationDate: created.expirationDate,
						remainingQty: created.remainingQty,
						status: created.status,
					},
					message: `Партия «${created.batchNumber}» оприходована.`,
				};
			});
		}

		case "writeoff_bom_batch": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`пакетное списание материалов (${args.items.length} поз.)`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const results: Array<{
					inventoryItemId: string;
					requested: number;
					overdraft: boolean;
					deficitQty: number;
					isNegativeStock: boolean;
				}> = [];
				for (const item of args.items) {
					const deducted = await fefoStockService.deductFefo(tx, {
						organizationId: orgId,
						inventoryItemId: item.inventoryItemId,
						requiredQty: item.quantity,
						visitId: args.visitId ?? context.activeVisitId ?? null,
						userId: context.userId ?? context.doctorId ?? null,
						allowOverdraft: true,
						notes: item.reason ?? "Пакетное списание по техкарте",
					});
					results.push({
						inventoryItemId: item.inventoryItemId,
						requested: item.quantity,
						overdraft: deducted.isOverdraft,
						deficitQty: deducted.deficitQty,
						isNegativeStock: Boolean(deducted.isNegativeStock),
					});
				}
				return {
					success: true,
					writtenOffCount: results.length,
					items: results,
					message: `Списано материалов пакетно: ${results.length} поз. (отрицательный остаток допустим без блокировок).`,
				};
			});
		}

		case "list_tech_cards": {
			return withTenantReadCtx(orgId, async (tx) => {
					const rows = await tx
						.select()
						.from(procedureTechCards)
						.where(eq(procedureTechCards.organizationId, orgId))
						.orderBy(desc(procedureTechCards.updatedAt))
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						techCards: rows,
						message: `Найдено технологических карт: ${rows.length}.`,
					};
				});
		}

		case "list_lab_orders": {
			return withTenantReadCtx(orgId, async (tx) => {
					const conds = [eq(labOrders.organizationId, orgId)];
					if (args.patientId) conds.push(eq(labOrders.patientId, args.patientId));
					if (args.status) {
						conds.push(eq(labOrders.status, args.status));
					} else {
						conds.push(ne(labOrders.status, "cancelled"));
					}
					const rows = await tx
						.select({
							id: labOrders.id,
							orderNumber: labOrders.orderNumber,
							patientId: labOrders.patientId,
							patientName: patients.fullName,
							laboratoryName: labOrders.laboratoryName,
							toothFdi: labOrders.toothFdi,
							material: labOrders.material,
							colorVita: labOrders.colorVita,
							status: labOrders.status,
							labCostKopecks: labOrders.labCostKopecks,
							priceKopecks: labOrders.priceKopecks,
							dueDate: labOrders.dueDate,
						})
						.from(labOrders)
						.leftJoin(patients, eq(labOrders.patientId, patients.id))
						.where(and(...conds))
						.orderBy(desc(labOrders.createdAt))
						.limit(args.limit);
					return {
						success: true,
						count: rows.length,
						labOrders: rows.map((r) => ({
							...r,
							labCostKopecks: r.labCostKopecks.toString(),
							labCostFormatted: formatMoney(r.labCostKopecks).formatted,
							priceKopecks: r.priceKopecks.toString(),
							dueDate: r.dueDate ? r.dueDate.toISOString() : null,
						})),
						message: `Нарядов зуботехнической лаборатории: ${rows.length}.`,
					};
				});
		}

		case "create_lab_order": {
			const patientId = resolvePatientId(args.patientId, context);
			if (!patientId) return buildValidationOutcome("Укажите patientId для создания наряда в лабораторию.");
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание наряда в лабораторию «${args.laboratoryName}» (${args.material})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [pat] = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
					.limit(1);
				if (!pat) return buildNotFoundOutcome("Пациент не найден в текущей клинике.");
				const orderNumber = `LAB-${Date.now().toString().slice(-6)}-${randomBytes(2).toString("hex").toUpperCase()}`;
				const secureToken = randomBytes(16).toString("hex");
				const parsedDue = args.dueDate ? new Date(args.dueDate) : null;
				const [created] = await tx
					.insert(labOrders)
					.values({
						organizationId: orgId,
						patientId,
						doctorId: context.doctorId ?? context.userId ?? null,
						laboratoryName: args.laboratoryName,
						orderNumber,
						secureToken,
						toothFdi: args.toothFdi ?? null,
						material: args.material,
						colorVita: args.colorVita ?? null,
						status: "draft",
						labCostKopecks: BigInt(args.labCostKopecks),
						priceKopecks: BigInt(args.priceKopecks),
						dueDate: parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null,
						clinicalNotes: args.clinicalNotes ?? null,
					})
					.returning();
				return {
					success: true,
					patientId,
					labOrderId: created?.id,
					orderNumber,
					status: created?.status ?? "draft",
					message: `Наряд №${orderNumber} в лабораторию «${args.laboratoryName}» создан.`,
				};
			});
		}

		case "update_lab_order_status": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`перевод наряда лаборатории в статус «${args.status}»`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const now = new Date();
				const [updated] = await tx
					.update(labOrders)
					.set({
						status: args.status,
						...(args.labComments !== undefined ? { labComments: args.labComments } : {}),
						...(args.status === "sent" ? { sentAt: now } : {}),
						...(args.status === "completed" ? { completedAt: now } : {}),
						...(args.status === "cancelled" ? { cancelledAt: now } : {}),
						updatedAt: now,
					})
					.where(and(eq(labOrders.id, args.labOrderId), eq(labOrders.organizationId, orgId)))
					.returning({
						id: labOrders.id,
						orderNumber: labOrders.orderNumber,
						status: labOrders.status,
					});
				if (!updated) return buildNotFoundOutcome("Наряд лаборатории не найден в текущей клинике.");
				return {
					success: true,
					labOrder: updated,
					message: `Наряд №${updated.orderNumber ?? updated.id} переведён в статус «${updated.status}».`,
				};
			});
		}

		case "list_sterilization_logs": {
			return withTenantReadCtx(orgId, async (tx) => {
					const autoclaveRows = await tx
						.select()
						.from(sterilizationLogs)
						.where(eq(sterilizationLogs.organizationId, orgId))
						.orderBy(desc(sterilizationLogs.createdAt))
						.limit(args.limit);
					return {
						success: true,
						autoclaveCount: autoclaveRows.length,
						autoclaveLogs: autoclaveRows.map((r) => ({
							id: r.id,
							deviceName: r.deviceName,
							cycleNumber: r.cycleNumber,
							status: r.status,
							temperatureCelsius: r.temperatureCelsius,
							pressureBar: r.pressureBar,
							durationMin: r.durationMin,
							createdAt: r.createdAt.toISOString(),
						})),
						message: `Журнал автоклавирования: ${autoclaveRows.length}.`,
					};
				});
		}

		case "log_autoclave_batch": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`пакетная запись циклов автоклавирования за ${args.dateKey} (${args.cycles.length} циклов)`,
			);
			if (guard) return guard;
			const warnings: string[] = [];
			return withTenantWriteCtx(orgId, async (tx) => {
				const savedCount = await saveShiftAutoclaveRecords(
					tx,
					orgId,
					{ autoclaveCycles: args.cycles },
					context.userId ?? context.doctorId ?? null,
					args.dateKey,
					(msg) => warnings.push(msg),
				);
				return {
					success: true,
					savedCyclesCount: savedCount,
					warnings,
					message: `В журнал автоклавирования за ${args.dateKey} внесено циклов: ${savedCount}.`,
				};
			});
		}

		case "cancel_lab_order": {
			const targetOrderId = args.labOrderId ?? args.orderId;
			if (!targetOrderId) {
				return buildValidationOutcome("Укажите orderId или labOrderId для отмены наряда лаборатории.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`отмена наряда лаборатории (${args.reason})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const now = new Date();
				const [updated] = await tx
					.update(labOrders)
					.set({
						status: "cancelled",
						cancelledAt: now,
						labComments: args.reason,
						updatedAt: now,
					})
					.where(and(eq(labOrders.id, targetOrderId), eq(labOrders.organizationId, orgId)))
					.returning({
						id: labOrders.id,
						orderNumber: labOrders.orderNumber,
						status: labOrders.status,
					});
				if (!updated) return buildNotFoundOutcome("Наряд лаборатории не найден в текущей клинике.");
				return {
					success: true,
					labOrderId: updated.id,
					orderNumber: updated.orderNumber,
					status: updated.status,
					message: `Наряд №${updated.orderNumber ?? updated.id} отменён.`,
				};
			});
		}

		case "create_purchase_order": {
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`создание заказа поставщику (${args.items.length} поз.)`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [supplier] = await tx
					.select({ id: inventorySuppliers.id, name: inventorySuppliers.name })
					.from(inventorySuppliers)
					.where(
						and(
							eq(inventorySuppliers.id, args.supplierId),
							eq(inventorySuppliers.organizationId, orgId),
						),
					)
					.limit(1);
				if (!supplier) return buildNotFoundOutcome("Поставщик не найден в текущей клинике.");
				let totalKop = 0n;
				const preparedItems = args.items.map((item) => {
					const orderedBaseUnits = Math.max(1, Math.round(item.orderedPacks * item.packMultiplier));
					const unitKop = BigInt(item.unitCostKopecks);
					const lineKop = unitKop * BigInt(orderedBaseUnits);
					totalKop += lineKop;
					return {
						inventoryItemId: item.inventoryItemId,
						itemTitle: item.itemTitle ?? "Расходный материал",
						orderedPacks: item.orderedPacks,
						packMultiplier: item.packMultiplier,
						orderedBaseUnits,
						unitCostKopecks: unitKop,
						lineTotalKopecks: lineKop,
					};
				});
				const orderNumber = `PO-${Date.now().toString().slice(-6)}-${randomBytes(2).toString("hex").toUpperCase()}`;
				const [createdOrder] = await tx
					.insert(purchaseOrders)
					.values({
						organizationId: orgId,
						supplierId: supplier.id,
						orderNumber,
						status: "draft",
						totalKopecks: totalKop,
						notes: args.notes ?? null,
						createdByUserId: context.userId ?? context.doctorId ?? null,
					})
					.returning({ id: purchaseOrders.id, orderNumber: purchaseOrders.orderNumber });
				if (!createdOrder) {
					return buildValidationOutcome("Не удалось создать заказ поставщику.");
				}
				await tx.insert(purchaseOrderItems).values(
					preparedItems.map((it) => ({
						organizationId: orgId,
						purchaseOrderId: createdOrder.id,
						inventoryItemId: it.inventoryItemId,
						itemTitle: it.itemTitle,
						orderedPacks: it.orderedPacks,
						packMultiplier: it.packMultiplier,
						orderedBaseUnits: it.orderedBaseUnits,
						unitCostKopecks: it.unitCostKopecks,
						lineTotalKopecks: it.lineTotalKopecks,
					})),
				);
				return {
					success: true,
					purchaseOrderId: createdOrder.id,
					orderNumber: createdOrder.orderNumber,
					supplierName: supplier.name,
					itemsCount: preparedItems.length,
					totalKopecks: totalKop.toString(),
					totalFormatted: formatMoney(totalKop).formatted,
					message: `Создан черновик заказа №${createdOrder.orderNumber} поставщику «${supplier.name}» (${preparedItems.length} поз., ${formatMoney(totalKop).formatted}).`,
				};
			});
		}

		case "storno":
			return executeInventoryStornoAction(args, context);

		case "pay_order": {
			if (!args.actId && !args.labOrderId) {
				return buildValidationOutcome("Укажите actId (акт сверки лаборатории) или labOrderId (наряд).");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				args.actId ? "оплата акта сверки лаборатории" : "оплата наряда лаборатории",
			);
			if (guard) return guard;
			const operatorId = context.userId ?? context.doctorId ?? null;
			return withTenantWriteCtx(orgId, async (tx) => {
				if (args.actId && args.bankStatementTxId) {
					const reconciled = await reconcileLabSettlementActPayment(
						tx,
						orgId,
						args.actId,
						operatorId,
						{
							bankStatementTxId: args.bankStatementTxId,
						},
					);
					return {
						success: true,
						actId: reconciled.id,
						status: reconciled.status,
						netPayableKopecks: reconciled.netPayableKopecks.toString(),
						netPayableFormatted: formatMoney(reconciled.netPayableKopecks).formatted,
						message: `Акт сверки лаборатории №${reconciled.actNumber} сопоставлен с выпиской и отмечен оплаченным.`,
					};
				}
				if (args.actId) {
					const now = new Date();
					const openPeriod = await assertAccountingPeriodOpen(tx, orgId, now);
					const [act] = await tx
						.select()
						.from(labSettlementActs)
						.where(and(eq(labSettlementActs.id, args.actId), eq(labSettlementActs.organizationId, orgId)))
						.orderBy(asc(labSettlementActs.id))
						.for("update")
						.limit(1);
					if (!act) {
						return buildNotFoundOutcome("Акт сверки лаборатории не найден.");
					}
					if (act.status === "paid") {
						return buildConflictOutcome("Акт сверки лаборатории уже оплачен.");
					}
					if (act.status !== "approved") {
						return buildConflictOutcome("Оплатить можно только утверждённый акт сверки.");
					}
					if (!args.cashBoxId) {
						return buildValidationOutcome(
							"Укажите bankStatementTxId (строка банковской выписки) или cashBoxId (счёт списания) для реальной проводки оплаты акта.",
						);
					}
					if (args.amountKopecks === undefined) {
						return buildValidationOutcome(
							"Укажите amountKopecks, точно совпадающий с суммой к оплате по акту сверки.",
						);
					}
					const netPayableKop = BigInt(
						requireSafeKopecksNumber(act.netPayableKopecks, "netPayableKopecks"),
					);
					const requestedKop = BigInt(
						requireSafeKopecksNumber(args.amountKopecks, "amountKopecks"),
					);
					if (requestedKop !== netPayableKop) {
						return buildConflictOutcome(
							`Сумма оплаты (${formatMoney(requestedKop).formatted}) не совпадает с суммой акта (${formatMoney(netPayableKop).formatted}).`,
						);
					}
					// Lock cash_boxes before cash_box_shifts (canonical lock order)
					const [box] = await tx
						.select()
						.from(cashBoxes)
						.where(and(eq(cashBoxes.id, args.cashBoxId), eq(cashBoxes.organizationId, orgId)))
						.orderBy(asc(cashBoxes.id))
						.for("update")
						.limit(1);
					if (!box) {
						return buildNotFoundOutcome("Указанный кассовый счёт списания не найден.");
					}
					if (box.balanceKopecks < netPayableKop) {
						return buildConflictOutcome(
							`Недостаточно средств на счёте «${box.name}»: доступно ${formatMoney(box.balanceKopecks).formatted}.`,
						);
					}
					const [activeShift] = await tx
						.select()
						.from(cashBoxShifts)
						.where(
							and(
								eq(cashBoxShifts.organizationId, orgId),
								eq(cashBoxShifts.cashBoxId, box.id),
								eq(cashBoxShifts.status, "open"),
							),
						)
						.orderBy(asc(cashBoxShifts.id))
						.for("update")
						.limit(1);
					const nextBalance = box.balanceKopecks - netPayableKop;
					await tx
						.update(cashBoxes)
						.set({ balanceKopecks: nextBalance, updatedAt: now })
						.where(and(eq(cashBoxes.id, box.id), eq(cashBoxes.organizationId, orgId)));
					if (activeShift) {
						await tx
							.update(cashBoxShifts)
							.set({
								expenseTotalKopecks: activeShift.expenseTotalKopecks + netPayableKop,
								updatedAt: now,
							})
							.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, orgId)));
					}
					const [cashOp] = await tx
						.insert(cashOperations)
						.values({
							organizationId: orgId,
							cashBoxId: box.id,
							shiftId: activeShift?.id ?? null,
							operationType: "expense",
							amountKopecks: netPayableKop,
							balanceBeforeKopecks: box.balanceKopecks,
							balanceAfterKopecks: nextBalance,
							reasonId: null,
							reasonCode: 10,
							reasonText: `Оплата акта лаборатории №${act.actNumber}${args.note ? `: ${args.note}` : ""}`,
							operatorId,
							metadata: {
								source: "assistant",
								labSettlementActId: act.id,
								actNumber: act.actNumber,
								...(args.note ? { note: args.note } : {}),
							},
						})
						.returning({ id: cashOperations.id });
					if (!cashOp) {
						return buildConflictOutcome("Не удалось провести расходную операцию по кассе.");
					}
					const [updated] = await tx
						.update(labSettlementActs)
						.set({
							status: "paid",
							postingPeriodYm: openPeriod.periodMonth,
							paidAt: now,
							notes: args.note ? `${act.notes ? `${act.notes}\n` : ""}${args.note}` : act.notes,
							updatedAt: now,
						})
						.where(and(eq(labSettlementActs.id, act.id), eq(labSettlementActs.organizationId, orgId)))
						.returning();
					await recordAuditEventInDb(
						orgId,
						{
							entityType: "lab_settlement_act",
							entityId: act.id,
							action: "pay_order",
							actorUserId: operatorId,
							reason: `cashOp=${cashOp.id}:cashBox=${box.id}:amount=${netPayableKop.toString()}`,
						},
						tx,
					);
					return {
						success: true,
						actId: updated?.id ?? act.id,
						cashOperationId: cashOp.id,
						cashBoxId: box.id,
						status: updated?.status ?? "paid",
						netPayableKopecks: netPayableKop.toString(),
						netPayableFormatted: formatMoney(netPayableKop).formatted,
						message: `Акт сверки №${act.actNumber} оплачен на сумму ${formatMoney(netPayableKop).formatted} со счёта «${box.name}».`,
					};
				}
				const orderId = args.labOrderId ?? "";
				const [order] = await tx
					.select()
					.from(labOrders)
					.where(and(eq(labOrders.id, orderId), eq(labOrders.organizationId, orgId)))
					.orderBy(asc(labOrders.id))
					.for("update")
					.limit(1);
				if (!order) {
					return buildNotFoundOutcome("Зуботехнический наряд не найден.");
				}
				// Validate safe integer kopecks bounds before returning domain conflict
				if (args.amountKopecks !== undefined) {
					requireSafeKopecksNumber(args.amountKopecks, "amountKopecks");
				} else {
					requireSafeKopecksNumber(order.labCostKopecks, "labCostKopecks");
				}
				if (order.status === "cancelled") {
					return buildConflictOutcome("Нельзя оплатить отменённый зуботехнический наряд.");
				}
				return buildConflictOutcome(
					"Прямая отметка оплаты наряда в комментарии отключена. Утвердите акт сверки лаборатории и оплатите его по actId с банковской выпиской (bankStatementTxId) или кассовым счётом (cashBoxId).",
				);
			});
		}
	}
}

export const manageInventoryLabTool: DentalToolEntry<typeof manageInventoryLabSchema> = {
	name: "manage_inventory_and_lab",
	description:
		"Склад, техкарты, лаборатория и стерилизация: остатки FEFO (отрицательный остаток допустим), приход партии, пакетное списание, наряды зуботехнической лаборатории, пакетные журналы автоклавирования.",
	titleRu: "Управление складом, лабораторией и стерилизацией",
	schema: manageInventoryLabSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_inventory_and_lab",
		"Остатки склада FEFO, приход, пакетное списание, наряды лаборатории, пакетные журналы автоклавирования.",
		manageInventoryLabSchema,
	),
	handler: handleManageInventoryLab,
};
