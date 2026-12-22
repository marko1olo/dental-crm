/**
 * @dental/api/routes/anesthesia/logsDeleteRoute.ts
 * Anesthesia Protocol Deletion & Annulment with Warehouse Storno and Estimate Rollback (Mandate 8b, <= 120 lines)
 */

import { and, asc, eq, ilike, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { anesthesiaLogs, inventoryItems, inventoryTransactions, treatmentItems } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { escapeLikePattern } from "../../services/treatmentConsumables/unifiedItemResolver.js";

const deleteAnesthesiaLogParamsSchema = z
	.object({
		logId: z.string().uuid(),
	})
	.strict();

export function registerLogsDeleteRoute(app: FastifyInstance): void {
	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/anesthesia/logs/:logId",
		permission: "clinical.write",
		authOptions: { allowClinicTokenWithoutStaff: false },
		idempotency: "optional_header",
		handler: async ({ organizationId: orgId, principal, tx, request, reply }) => {
			const staffRole = principal.role ?? null;
			const evalAccess = evaluateClinicalAccess(staffRole, {
				clinicalRole: principal.clinicalRole ?? null,
				canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
				isMedicalWorker: principal.isMedicalWorker,
			});
			if (!evalAccess.hasClinicalAccess) {
				return reply.code(403).send({
					error: "PermissionDenied",
					permission: "clinical.anesthesia.delete",
					role: staffRole,
					message: `Отказ в удалении протокола анестезии: ${evalAccess.reason}`,
				});
			}

			const parsedParams = deleteAnesthesiaLogParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор записи анестезии (ожидается UUID).",
				});
			}
			const { logId } = parsedParams.data;

			const [log] = await tx
				.select()
				.from(anesthesiaLogs)
				.where(and(eq(anesthesiaLogs.organizationId, orgId), eq(anesthesiaLogs.id, logId)))
				.orderBy(asc(anesthesiaLogs.id))
				.for("update");

			if (!log) {
				return reply.status(404).send({ message: "Запись анестезии не найдена" });
			}

			const anesthesiaTagPattern = `%${escapeLikePattern(`[anesthesiaLogId:${logId}]`)}%`;
			const deductionTxs = await tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, orgId),
						inArray(inventoryTransactions.transactionType, [
							"treatment_consumable",
							"carpule_disposal",
						]),
						ilike(inventoryTransactions.notes, anesthesiaTagPattern),
					),
				);

			let carpulesReturned = 0;
			const drugName = log.drugBrandName || log.drug || "Ультракаин Д-С";
			if (deductionTxs.length > 0) {
				const itemQtyToReturn = new Map<string, number>();
				for (const dtx of deductionTxs) {
					const targetItemId = dtx.inventoryItemId ?? dtx.itemId;
					const rawChanged = Math.abs(Number(dtx.quantityChanged ?? dtx.qty ?? 0));
					if (!targetItemId || !Number.isFinite(rawChanged) || rawChanged <= 0) continue;
					itemQtyToReturn.set(
						targetItemId,
						(itemQtyToReturn.get(targetItemId) ?? 0) + rawChanged,
					);
				}
				const sortedItemIds = Array.from(itemQtyToReturn.keys()).sort();
				for (const invItemId of sortedItemIds) {
					const returnQty = itemQtyToReturn.get(invItemId) ?? 0;
					if (returnQty <= 0) continue;
					const [inv] = await tx
						.select()
						.from(inventoryItems)
						.where(
							and(
								eq(inventoryItems.organizationId, orgId),
								eq(inventoryItems.id, invItemId),
							),
						)
						.orderBy(asc(inventoryItems.id))
						.for("update")
						.limit(1);
					if (!inv) continue;
					const currentStock = Number(inv.stockQuantity ?? inv.currentQty ?? 0);
					const newStock = Number((currentStock + returnQty).toFixed(4));
					await tx
						.update(inventoryItems)
						.set({ stockQuantity: String(newStock), currentQty: String(newStock), updatedAt: new Date() })
						.where(and(eq(inventoryItems.id, inv.id), eq(inventoryItems.organizationId, orgId)));

					const stornoUnitCostKopecks = BigInt(
						inv.unitCostKopecks ?? inv.pricePerUnitKopecks ?? 0,
					);
					await tx.insert(inventoryTransactions).values({
						organizationId: orgId,
						visitId: log.visitId ?? null,
						itemId: inv.id,
						inventoryItemId: inv.id,
						quantityChanged: String(returnQty),
						qty: String(returnQty),
						unitCostKopecks: stornoUnitCostKopecks,
						transactionType: "storno",
						isOverdraft: false,
						userId: principal.userId ?? log.doctorId ?? null,
						notes: `Сторно списания анестезии (${drugName}) при аннулировании протокола #${log.id.slice(0, 8)} [anesthesiaLogId:${logId}]`,
					});
					if (inv.name.toLowerCase().includes(drugName.toLowerCase())) {
						carpulesReturned = Number((carpulesReturned + returnQty).toFixed(4));
					}
				}
				if (carpulesReturned === 0 && sortedItemIds.length > 0) {
					const declaredCarpules = Number(log.carpulesAdministered || 0);
					carpulesReturned = Number.isFinite(declaredCarpules) && declaredCarpules > 0 ? declaredCarpules : 0;
				}
			}

			if (log.visitId) {
				await tx
					.delete(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							eq(treatmentItems.patientId, log.patientId),
							eq(treatmentItems.visitId, log.visitId),
							ilike(treatmentItems.notes, anesthesiaTagPattern),
						),
					);
			}

			await tx
				.delete(anesthesiaLogs)
				.where(and(eq(anesthesiaLogs.organizationId, orgId), eq(anesthesiaLogs.id, logId)));

			const responsePayload: unknown = JSON.parse(
				JSON.stringify(
					{ success: true, deletedId: logId, storno: { carpulesReturned } },
					(_, v) => (typeof v === "bigint" ? v.toString() : v),
				),
			);

			await auditMedicalAccessFromRequest(request, {
				organizationId: orgId,
				patientId: log.patientId,
				action: "DELETE_ANESTHESIA_LOG",
				diagnosis: "Аннулирование записи анестезиологического протокола",
				metadata: { logId },
				tx,
			});

			return reply.send(responsePayload);
		},
	});
}
