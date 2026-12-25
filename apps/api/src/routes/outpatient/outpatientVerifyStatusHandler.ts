import { and, asc, eq } from "drizzle-orm";
import type { TenantMutationContext } from "../../core/routeFactories.js";
import { outpatientVerifications, visits } from "../../db/schema.js";
import {
	updateOutpatientVerificationStatusSchema,
	updateVerificationParamsSchema,
} from "./outpatientTypes.js";

export async function updateVerificationStatusHandler({
	tx,
	organizationId: orgId,
	principal,
	request,
	reply,
}: TenantMutationContext) {
	const paramsParsed = updateVerificationParamsSchema.safeParse(request.params);
	if (!paramsParsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный ID записи аудита качества",
			details: paramsParsed.error.issues,
		});
	}

	const bodyParsed = updateOutpatientVerificationStatusSchema.safeParse(request.body);
	if (!bodyParsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный статус аудита качества",
			details: bodyParsed.error.issues,
		});
	}

	if (bodyParsed.data.status === "rejected" && !bodyParsed.data.rejectionReason?.trim()) {
		return reply.code(400).send({
			error: "RejectionReasonRequired",
			message: "При внесении замечания по качеству карты главный врач обязан указать рекомендацию или причину замечания",
		});
	}

	const isFinished = bodyParsed.data.status === "approved" || bodyParsed.data.status === "rejected";

	const [existing] = await tx
		.select()
		.from(outpatientVerifications)
		.where(and(eq(outpatientVerifications.id, paramsParsed.data.id), eq(outpatientVerifications.organizationId, orgId)))
		.orderBy(asc(outpatientVerifications.id))
		.limit(1)
		.for("update");

	if (!existing) {
		return reply.code(404).send({ error: "VerificationNotFound", message: "Запись верификации не найдена" });
	}

	const nextRejectionReason =
		bodyParsed.data.status === "approved"
			? null
			: bodyParsed.data.rejectionReason?.trim() || null;

	const [updated] = await tx
		.update(outpatientVerifications)
		.set({
			status: bodyParsed.data.status,
			rejectionReason: nextRejectionReason,
			cmoUserId: principal.userId || null,
			verifiedAt: isFinished ? new Date() : null,
		})
		.where(and(eq(outpatientVerifications.id, existing.id), eq(outpatientVerifications.organizationId, orgId)))
		.returning();

	await tx
		.update(visits)
		.set({ qualityControlStatus: bodyParsed.data.status })
		.where(and(eq(visits.id, existing.visitId), eq(visits.organizationId, orgId)));

	return reply.send({ success: true, verification: updated });
}
