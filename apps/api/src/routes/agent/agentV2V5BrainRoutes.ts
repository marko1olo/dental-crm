import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	aiUndoRequestSchema,
	ambientEvidenceCreateBatchSchema,
	updateDoctorClinicalStyleProfileSchema,
} from "@dental/shared";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import {
	executeBatchUndo,
	executeSingleItemUndo,
	listUndoItemsForBatch,
	UndoConflictError,
	UndoNotFoundError,
} from "../../ai/harness/aiUndoLedgerService.js";
import {
	getDoctorClinicalStyleProfile,
	recomputeDoctorClinicalStyleFromHistory,
	upsertDoctorClinicalStyleProfile,
} from "../../ai/memory/doctorClinicalStyleService.js";
import {
	listVisitAmbientEvidence,
	recordVisitAmbientEvidenceBatch,
} from "../../ai/memory/visitAmbientEvidenceService.js";

const AGENT_BRAIN_AUTH_OPTIONS = {
	requireStaffToken: true,
	allowClinicTokenWithoutStaff: false,
} as const;

const undoBatchParamsSchema = z
	.object({
		undoBatchId: z.string().uuid(),
	})
	.strict();

const undoItemParamsSchema = z
	.object({
		undoBatchId: z.string().uuid(),
		ledgerItemId: z.string().uuid(),
	})
	.strict();

const ambientEvidenceQuerySchema = z
	.object({
		visitId: z.string().uuid(),
	})
	.strict();

export async function registerAgentV2V5BrainRoutes(
	server: FastifyInstance,
): Promise<void> {
	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/undo/:undoBatchId",
		permission: "agent.read",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		paramsSchema: undoBatchParamsSchema,
		handler: async ({ tx, organizationId, params }) => {
			const items = await listUndoItemsForBatch(
				tx,
				organizationId,
				params.undoBatchId,
			);
			return {
				undoBatchId: params.undoBatchId,
				items,
			};
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/undo/:undoBatchId",
		permission: "agent.write",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: undoBatchParamsSchema,
		bodySchema: aiUndoRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof UndoConflictError) {
				await reply.code(409).send({
					error: err.code,
					message: err.message,
					...(err.details !== undefined ? { details: err.details } : {}),
				});
				return true;
			}
			if (err instanceof UndoNotFoundError) {
				await reply.code(404).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		execute: async ({ tx, principal, organizationId, params, body, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffIdentityRequired",
					message: "Требуется личная авторизация сотрудника.",
				});
			}
			return executeBatchUndo(
				tx,
				organizationId,
				principal.userId,
				params.undoBatchId,
				body.mode ?? "batch_safe",
			);
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/undo/:undoBatchId/items/:ledgerItemId",
		permission: "agent.write",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		paramsSchema: undoItemParamsSchema,
		bodySchema: aiUndoRequestSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof UndoConflictError) {
				await reply.code(409).send({
					error: err.code,
					message: err.message,
					...(err.details !== undefined ? { details: err.details } : {}),
				});
				return true;
			}
			if (err instanceof UndoNotFoundError) {
				await reply.code(404).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		execute: async ({ tx, principal, organizationId, params, body, reply }) => {
			if (!principal.userId) {
				return reply.code(401).send({
					error: "StaffIdentityRequired",
					message: "Требуется личная авторизация сотрудника.",
				});
			}
			return executeSingleItemUndo(
				tx,
				organizationId,
				principal.userId,
				params.undoBatchId,
				params.ledgerItemId,
				body.mode ?? "batch_strict",
			);
		},
	});

	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/style-profile",
		permission: "agent.read",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		handler: async ({ tx, principal, organizationId, reply }) => {
			if (!principal.userId) {
				return reply.code(400).send({
					error: "DoctorIdentityRequired",
					message: "Для профиля клинического стиля требуется авторизованный профиль врача.",
				});
			}
			return getDoctorClinicalStyleProfile(tx, organizationId, principal.userId);
		},
	});

	defineTenantMutation(server, {
		method: "PUT",
		path: "/api/agent/style-profile",
		permission: "agent.write",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		idempotency: "exempt_idempotent_put_or_delete",
		bodySchema: updateDoctorClinicalStyleProfileSchema,
		execute: async ({ tx, principal, organizationId, body, reply }) => {
			if (!principal.userId) {
				return reply.code(400).send({
					error: "DoctorIdentityRequired",
					message: "Для обновления профиля стиля требуется авторизованный профиль врача.",
				});
			}
			return upsertDoctorClinicalStyleProfile(
				tx,
				organizationId,
				principal.userId,
				body,
			);
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/style-profile/recompute",
		permission: "agent.write",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		execute: async ({ tx, principal, organizationId, reply }) => {
			if (!principal.userId) {
				return reply.code(400).send({
					error: "DoctorIdentityRequired",
					message: "Для пересчёта профиля стиля требуется авторизованный профиль врача.",
				});
			}
			return recomputeDoctorClinicalStyleFromHistory(
				tx,
				organizationId,
				principal.userId,
			);
		},
	});

	defineTenantQuery(server, {
		method: "GET",
		path: "/api/agent/ambient-evidence",
		permission: "agent.read",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		querySchema: ambientEvidenceQuerySchema,
		handler: async ({ tx, organizationId, query }) => {
			const items = await listVisitAmbientEvidence(
				tx,
				organizationId,
				query.visitId,
			);
			return {
				visitId: query.visitId,
				items,
			};
		},
	});

	defineTenantMutation(server, {
		method: "POST",
		path: "/api/agent/ambient-evidence",
		permission: "agent.write",
		authOptions: AGENT_BRAIN_AUTH_OPTIONS,
		idempotency: "optional_header",
		bodySchema: ambientEvidenceCreateBatchSchema,
		onHandlerError: async (err, reply) => {
			if (err instanceof Error && err.message === "VISIT_NOT_FOUND") {
				await reply.code(404).send({
					error: "VisitNotFound",
					message: "Приём (визит) не найден в текущей клинике.",
				});
				return true;
			}
			return false;
		},
		execute: async ({ tx, organizationId, body }) => {
			const items = await recordVisitAmbientEvidenceBatch(
				tx,
				organizationId,
				body,
			);
			return {
				visitId: body.visitId,
				items,
			};
		},
	});
}
