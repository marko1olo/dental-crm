import { and, asc, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { normalizePhone, parseKopecks } from "@dental/shared";
import { defineTenantMutation } from "../../core/routeFactories.js";
import type { TenantDb } from "../../db/client.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { crmLeads, crmLeadStageHistory, patients, users } from "../../db/schema.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { patchLeadSchema, serializeLeadRow } from "./types.js";

function buildLeadUpdatePayload(
	data: z.infer<typeof patchLeadSchema>,
): Partial<typeof crmLeads.$inferInsert> {
	const updatePayload: Partial<typeof crmLeads.$inferInsert> = {};
	if (data.name !== undefined) updatePayload.name = data.name;
	if (data.patientName !== undefined) updatePayload.patientName = data.patientName;
	if (data.patientId !== undefined) updatePayload.patientId = data.patientId;
	if (data.phone !== undefined) {
		updatePayload.phone = data.phone
			? normalizePhone(data.phone) ?? data.phone.trim()
			: null;
	}
	if (data.source !== undefined) updatePayload.source = data.source;
	if (data.expectedRevenue !== undefined) {
		updatePayload.expectedRevenue = data.expectedRevenue;
		updatePayload.expectedRevenueKopecks = data.expectedRevenue
			? BigInt(parseKopecks(data.expectedRevenue))
			: null;
	}
	if (data.status !== undefined) updatePayload.status = data.status;
	if (data.notes !== undefined) updatePayload.notes = data.notes;
	if (data.dropReason !== undefined || data.reason !== undefined) {
		updatePayload.dropReason = data.dropReason ?? data.reason ?? null;
	}
	if (data.assignedDoctorId !== undefined) updatePayload.assignedDoctorId = data.assignedDoctorId;
	if (data.priority !== undefined) updatePayload.priority = data.priority;
	if (data.clinicalTags !== undefined) updatePayload.clinicalTags = data.clinicalTags;
	if (data.audioRecordUrl !== undefined) updatePayload.audioRecordUrl = data.audioRecordUrl;
	if (data.transcriptionSnippet !== undefined) {
		updatePayload.transcriptionSnippet = data.transcriptionSnippet;
	}
	if (data.metadata !== undefined) updatePayload.metadata = data.metadata;
	return updatePayload;
}

const leadIdParamsSchema = z.object({ id: z.string().uuid() }).strict();

class LeadRouteError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(typeof payload.message === "string" ? payload.message : typeof payload.error === "string" ? payload.error : "Lead mutation rejected");
		this.name = "LeadRouteError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleLeadRouteError(err: unknown, reply: FastifyReply): Promise<boolean> {
	if (err instanceof LeadRouteError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

async function applyLeadUpdate(params: {
	tx: TenantDb;
	principal: VerifiedPrincipal;
	reply: FastifyReply;
	organizationId: string;
	id: string;
	idempotencyKey: string | null | undefined;
	data: z.infer<typeof patchLeadSchema>;
}) {
	const { tx, principal, reply, organizationId, id, idempotencyKey, data } = params;
	const [current] = await tx
		.select()
		.from(crmLeads)
		.where(and(eq(crmLeads.id, id), eq(crmLeads.organizationId, organizationId)))
		.orderBy(asc(crmLeads.id))
		.for("update")
		.limit(1);

	if (!current) {
		return reply.code(404).send({ error: "LeadNotFound" });
	}

	if (data.patientId) {
		const [patient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, data.patientId), eq(patients.organizationId, organizationId)))
			.limit(1);
		if (!patient) {
			return reply.code(404).send({ error: "PatientNotFound", message: "Пациент не найден в текущей клинике." });
		}
	}
	if (data.assignedDoctorId) {
		const [doctor] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, data.assignedDoctorId), eq(users.organizationId, organizationId)))
			.limit(1);
		if (!doctor) {
			return reply.code(404).send({ error: "DoctorNotFound", message: "Врач не найден в текущей клинике." });
		}
	}

	const now = new Date();
	const updatePayload = buildLeadUpdatePayload(data);

	if (data.status && data.status !== current.status) {
		const fromStage = current.status;
		const stageStart = current.stageEnteredAt || current.createdAt;
		const durationSeconds = Math.max(
			0,
			Math.floor((now.getTime() - stageStart.getTime()) / 1000),
		);

		const changedByUserId =
			principal.userId && z.string().uuid().safeParse(principal.userId).success
				? principal.userId
				: null;

		await tx.insert(crmLeadStageHistory).values({
			organizationId,
			leadId: current.id,
			fromStage,
			toStage: data.status,
			changedByUserId,
			durationSeconds,
			createdAt: now,
		});

		updatePayload.stageEnteredAt = now;
	}

	const [lead] = await tx
		.update(crmLeads)
		.set(updatePayload)
		.where(and(eq(crmLeads.id, id), eq(crmLeads.organizationId, organizationId)))
		.returning();

	if (!lead) throw new LeadRouteError(404, { error: "LeadNotFound" });
	const serializedLead = serializeLeadRow(lead);
	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "LEAD_UPDATED",
			payload: serializedLead,
		});
	});
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}
	return serializedLead;
}

function rejectMalformedIdempotencyHeader(
	request: FastifyRequest,
	reply: FastifyReply,
	idempotencyKey: string | null | undefined,
): boolean {
	const raw =
		request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const hasNonEmpty =
		typeof raw === "string"
			? raw.trim().length > 0
			: Array.isArray(raw) && raw.length > 0;
	if (hasNonEmpty && !idempotencyKey) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
		});
		return true;
	}
	return false;
}

export function registerLeadCrudRoutes(app: FastifyInstance): void {
	const leadMutationPermission = {
		anyOf: ["patients.write", "schedule.write"],
	} as const;
	const leadAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	};

	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/leads/:id",
		permission: leadMutationPermission,
		authOptions: leadAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleLeadRouteError,
		execute: async ({
			tx,
			principal,
			organizationId,
			idempotencyKey,
			request: req,
			reply,
		}) => {
			if (rejectMalformedIdempotencyHeader(req, reply, idempotencyKey)) {
				return;
			}
			const paramsParsed = leadIdParamsSchema.safeParse(req.params ?? {});
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор лида.",
				});
			}
			const { id } = paramsParsed.data;
			const parsed = patchLeadSchema.safeParse(req.body);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Проверьте поля лида: переданы некорректные данные.",
				});
			}
			if (Object.keys(parsed.data).length === 0) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Нет данных для обновления лида.",
				});
			}

			return applyLeadUpdate({
				tx,
				principal,
				reply,
				organizationId,
				id,
				idempotencyKey,
				data: parsed.data,
			});
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/leads/:id",
		permission: leadMutationPermission,
		authOptions: leadAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleLeadRouteError,
		execute: async ({
			tx,
			organizationId,
			idempotencyKey,
			request: req,
			reply,
		}) => {
			if (rejectMalformedIdempotencyHeader(req, reply, idempotencyKey)) {
				return;
			}
			const paramsParsed = leadIdParamsSchema.safeParse(req.params ?? {});
			if (!paramsParsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректный идентификатор лида.",
				});
			}
			const { id } = paramsParsed.data;

			await tx
				.delete(crmLeadStageHistory)
				.where(
					and(
						eq(crmLeadStageHistory.organizationId, organizationId),
						eq(crmLeadStageHistory.leadId, id),
					),
				);

			const [lead] = await tx
				.delete(crmLeads)
				.where(
					and(eq(crmLeads.id, id), eq(crmLeads.organizationId, organizationId)),
				)
				.returning();

			if (!lead) throw new LeadRouteError(404, { error: "LeadNotFound" });
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(organizationId, {
					type: "LEAD_DELETED",
					payload: { id },
				});
			});
			if (idempotencyKey) {
				reply.header("Idempotency-Key", idempotencyKey);
			}
			return { success: true };
		},
	});
}
