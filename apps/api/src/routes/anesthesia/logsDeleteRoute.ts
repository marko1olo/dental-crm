/**
 * @dental/api/routes/anesthesia/logsDeleteRoute.ts
 * Anesthesia Protocol Deletion & Annulment with Warehouse Storno and Estimate Rollback (Mandate 8b, <= 120 lines)
 */

import { and, asc, eq, ilike } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { anesthesiaLogs, inventoryItems, inventoryTransactions, treatmentItems } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";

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
		authOptions: { allowClinicTokenWithoutStaff: true, allowAdminSecretBypass: true },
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

			const carpulesCount = Number(log.carpulesAdministered || 0);
			if (carpulesCount > 0) {
				const drugName = log.drugBrandName || log.drug || "Ультракаин Д-С";
				const invItems = await tx
					.select()
					.from(inventoryItems)
					.where(and(eq(inventoryItems.organizationId, orgId), ilike(inventoryItems.name, `%${drugName}%`)))
					.limit(1);
				const inv = invItems[0];
				if (inv) {
					const currentStock = Number(inv.stockQuantity ?? inv.currentQty ?? 0);
					const newStock = Number((currentStock + carpulesCount).toFixed(4));
					await tx
						.update(inventoryItems)
						.set({ stockQuantity: String(newStock), currentQty: String(newStock), updatedAt: new Date() })
						.where(and(eq(inventoryItems.id, inv.id), eq(inventoryItems.organizationId, orgId)));

					const stornoUnitCostKopecks = Number(
						inv.unitCostKopecks ??
							inv.pricePerUnitKopecks ??
							0,
					);

					await tx.insert(inventoryTransactions).values({
						organizationId: orgId,
						visitId: log.visitId ?? null,
						itemId: inv.id,
						inventoryItemId: inv.id,
						quantityChanged: String(carpulesCount),
						qty: String(carpulesCount),
						unitCostKopecks: BigInt(stornoUnitCostKopecks),
						transactionType: "storno",
						isOverdraft: false,
						userId: principal.userId ?? log.doctorId ?? null,
						notes: `Сторно списания анестезии (${drugName}) при аннулировании протокола #${log.id.slice(0, 8)}`,
					});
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
							ilike(treatmentItems.title, "%Анестезия%"),
						),
					);
			}

			await tx
				.delete(anesthesiaLogs)
				.where(and(eq(anesthesiaLogs.organizationId, orgId), eq(anesthesiaLogs.id, logId)));

			const responsePayload: unknown = JSON.parse(
				JSON.stringify(
					{ success: true, deletedId: logId, storno: { carpulesReturned: carpulesCount } },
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
