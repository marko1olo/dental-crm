import { and, desc, eq } from "drizzle-orm";
import type { StreamRouteContext } from "../../core/routeFactories.js";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../db/keysetPagination.js";
import { outpatientVerifications, patients, users, visits } from "../../db/schema.js";
import { getVerifyQueueQuerySchema } from "./outpatientTypes.js";

export async function getVerifyQueueHandler({
	organizationId: orgId,
	request,
	reply,
	runReadTx,
}: StreamRouteContext) {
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
	const cursorCond = buildDescTimestampIdKeysetCondition(
		outpatientVerifications.editableDeadline,
		outpatientVerifications.id,
		decodeTimestampIdCursor(parsed.data.cursor),
	);
	if (cursorCond) conditions.push(cursorCond);

	const queue = await runReadTx(async (tx) =>
		tx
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
			.innerJoin(patients, eq(outpatientVerifications.patientId, patients.id))
			.innerJoin(users, eq(outpatientVerifications.doctorId, users.id))
			.innerJoin(visits, eq(outpatientVerifications.visitId, visits.id))
			.where(and(...conditions))
			.orderBy(desc(outpatientVerifications.editableDeadline), desc(outpatientVerifications.id))
			.limit(parsed.data.limit),
	);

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
		advisoryNotice:
			"Экспертный аудит качества главного врача носит рекомендательно-наставнический характер. Дневники врачей доступны для редактирования лечащим врачом.",
	});
}
