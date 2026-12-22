import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { batchUpdateLeadStageSchema } from "@dental/shared";
import {
	extractIdempotencyKey,
	isValidUuid,
} from "../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { crmLeads, crmLeadStageHistory, users } from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { serializeLeadRow } from "./types.js";
import { chunkBatchRows } from "../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";

export async function registerLeadBatchOperationsRoutes(app: FastifyInstance): Promise<void> {
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/leads/batch-stage",
		permission: { anyOf: ["patients.write", "schedule.write"] },
		authOptions: {
			allowClinicTokenWithoutStaff: false,
		},
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId, request: req, reply }) => {
			const idempotencyKey = extractIdempotencyKey(req);
			if (idempotencyKey && !isValidUuid(idempotencyKey)) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
				});
			}

			const parsed = batchUpdateLeadStageSchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message:
						parsed.error.issues[0]?.message ||
						"Проверьте параметры пакетного переноса лидов.",
				});
			}
			const { leadIds, toStage, reason, assignedDoctorId } = parsed.data;

			if (assignedDoctorId) {
				const [doctor] = await tx
					.select({ id: users.id })
					.from(users)
					.where(and(eq(users.id, assignedDoctorId), eq(users.organizationId, organizationId)))
					.limit(1);
				if (!doctor) {
					return reply.code(404).send({ error: "DoctorNotFound", message: "Врач не найден в текущей клинике." });
				}
			}

			const changedByUserId =
				principal.userId && z.string().uuid().safeParse(principal.userId).success
					? principal.userId
					: null;
			const now = new Date();

			const uniqueSortedLeadIds = Array.from(new Set(leadIds)).sort((a, b) =>
				a.localeCompare(b),
			);
			const leadsToUpdate: Array<typeof crmLeads.$inferSelect> = [];
			for (const chunkIds of chunkBatchRows(uniqueSortedLeadIds)) {
				const lockedChunk = await tx
					.select()
					.from(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, organizationId),
							inArray(crmLeads.id, chunkIds),
						),
					)
					.orderBy(asc(crmLeads.id))
					.for("update");
				leadsToUpdate.push(...lockedChunk);
			}

			if (leadsToUpdate.length === 0) {
				return {
					success: true,
					updatedCount: 0,
					leads: [],
				};
			}

			const historyToInsert: (typeof crmLeadStageHistory.$inferInsert)[] = [];
			for (const lead of leadsToUpdate) {
				const fromStage = lead.status;
				const stageStart = lead.stageEnteredAt || lead.createdAt;
				const durationSeconds = Math.max(
					0,
					Math.floor((now.getTime() - stageStart.getTime()) / 1000),
				);

				historyToInsert.push({
					organizationId,
					leadId: lead.id,
					fromStage,
					toStage,
					changedByUserId,
					durationSeconds,
					createdAt: now,
				});
			}

			if (historyToInsert.length > 0) {
				for (const chunk of chunkBatchRows(historyToInsert)) {
					await tx.insert(crmLeadStageHistory).values(chunk);
				}
			}

			// Пакетный set-based UPDATE всех лидов (N UPDATE -> 1 SQL на чанк <= 200 строк!)
			const lockedLeadIds = leadsToUpdate.map((l) => l.id);
			const updatedLeads: Array<typeof crmLeads.$inferSelect> = [];
			const reasonSuffix = reason ? `[Пакетный перенос]: ${reason}` : null;
			for (const chunkIds of chunkBatchRows(lockedLeadIds)) {
				const setPayload: Record<string, unknown> = {
					status: toStage,
					stageEnteredAt: now,
				};
				if (assignedDoctorId !== undefined) {
					setPayload.assignedDoctorId = assignedDoctorId;
				}
				if (reasonSuffix) {
					setPayload.notes = sql`CASE WHEN ${crmLeads.notes} IS NOT NULL AND ${crmLeads.notes} <> '' THEN ${crmLeads.notes} || E'\n' || ${reasonSuffix} ELSE ${reasonSuffix} END`;
				}

				const updatedChunk = await tx
					.update(crmLeads)
					.set(setPayload)
					.where(
						and(
							eq(crmLeads.organizationId, organizationId),
							inArray(crmLeads.id, chunkIds),
						),
					)
					.returning();
				updatedLeads.push(...updatedChunk);
			}
			updatedLeads.sort((a, b) => a.id.localeCompare(b.id));

			const serializedLeads = updatedLeads.map(serializeLeadRow);

			onTenantTxCommit(() => {
				for (const lead of serializedLeads) {
					wsBroker.broadcastToOrganization(organizationId, {
						type: "LEAD_UPDATED",
						payload: lead,
					});
				}

				wsBroker.broadcastToOrganization(organizationId, {
					type: "LEADS_BATCH_UPDATED",
					payload: {
						toStage,
						count: serializedLeads.length,
						leadIds: serializedLeads.map((l) => l.id),
					},
				});
			});

			return {
				success: true,
				updatedCount: serializedLeads.length,
				leads: serializedLeads,
			};
		},
	});
}
