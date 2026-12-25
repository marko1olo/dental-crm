import { and, desc, eq } from "drizzle-orm";
import type { TenantQueryContext } from "../../core/routeFactories.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
	encodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { outpatientVerifications, patients, users, visits } from "../../db/schema.js";
import { getVerifyQueueQuerySchema } from "./outpatientTypes.js";

export async function getVerifyQueueHandler({
	tx,
	organizationId: orgId,
	request,
	reply,
}: TenantQueryContext) {
	const parsed = getVerifyQueueQuerySchema.safeParse(request.query);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры экспертного аудита качества ЭМК главного врача",
			details: parsed.error.issues,
		});
	}

	const conditions = [eq(outpatientVerifications.organizationId, orgId)];
	if (parsed.data.status) conditions.push(eq(outpatientVerifications.status, parsed.data.status));
	if (parsed.data.doctorId) conditions.push(eq(outpatientVerifications.doctorId, parsed.data.doctorId));
	if (parsed.data.patientId) conditions.push(eq(outpatientVerifications.patientId, parsed.data.patientId));
	const decodedCursor = parsed.data.cursor ? decodeTimestampIdCursor(parsed.data.cursor) : null;
	if (parsed.data.cursor && !decodedCursor) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный курсор пагинации очереди аудита ЭМК",
		});
	}
	const cursorCond = buildDescTimestampIdKeysetCondition(
		outpatientVerifications.editableDeadline,
		outpatientVerifications.id,
		decodedCursor,
	);
	if (cursorCond) conditions.push(cursorCond);

	const queueRaw = await tx
		.select({
			id: outpatientVerifications.id,
			visitId: outpatientVerifications.visitId,
			patientId: outpatientVerifications.patientId,
			patientFullName: patients.fullName,
			doctorId: outpatientVerifications.doctorId,
			doctorFullName: users.fullName,
			cmoUserId: outpatientVerifications.cmoUserId,
			status: outpatientVerifications.status,
			rejectionReason: outpatientVerifications.rejectionReason,
			submittedAt: outpatientVerifications.submittedAt,
			verifiedAt: outpatientVerifications.verifiedAt,
			editableDeadline: outpatientVerifications.editableDeadline,
			visitComplaint: visits.complaint,
			visitDiagnosis: visits.diagnosis,
			visitStatus: visits.status,
		})
		.from(outpatientVerifications)
		.innerJoin(
			patients,
			and(eq(outpatientVerifications.patientId, patients.id), eq(patients.organizationId, orgId)),
		)
		.innerJoin(
			users,
			and(eq(outpatientVerifications.doctorId, users.id), eq(users.organizationId, orgId)),
		)
		.innerJoin(
			visits,
			and(eq(outpatientVerifications.visitId, visits.id), eq(visits.organizationId, orgId)),
		)
		.where(and(...conditions))
		.orderBy(desc(outpatientVerifications.editableDeadline), desc(outpatientVerifications.id))
		.limit(parsed.data.limit + 1);

	const hasMore = queueRaw.length > parsed.data.limit;
	const queue = hasMore ? queueRaw.slice(0, parsed.data.limit) : queueRaw;
	const lastItem = queue.at(-1);
	const nextCursor =
		hasMore && lastItem
			? encodeTimestampIdCursor(new Date(lastItem.editableDeadline), lastItem.id)
			: null;

	const now = Date.now();
	const itemsWithLockStatus = queue.map((item) => ({
		...item,
		isEditableDeadlineExpired: now > new Date(item.editableDeadline).getTime(),
		doctorAccess: "unrestricted",
		canDoctorEdit: true,
	}));

	return reply.send({
		count: itemsWithLockStatus.length,
		queue: itemsWithLockStatus,
		nextCursor,
		hasMore,
		advisoryNotice:
			"Экспертный аудит качества главного врача носит рекомендательно-наставнический характер. Дневники врачей доступны для редактирования лечащим врачом.",
	});
}
