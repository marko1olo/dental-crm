import { and, eq } from "drizzle-orm";
import type { StreamRouteContext } from "../../core/routeFactories.js";
import { outpatientVerifications } from "../../db/schema.js";
import { checkLockParamsSchema } from "./outpatientTypes.js";

export async function checkLockStatusHandler({
	organizationId: orgId,
	principal,
	request,
	reply,
	runReadTx,
}: StreamRouteContext) {
	const paramsParsed = checkLockParamsSchema.safeParse(request.params);
	if (!paramsParsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный UUID визита",
			details: paramsParsed.error.issues,
		});
	}

	const [verif] = await runReadTx(async (tx) =>
		tx
			.select()
			.from(outpatientVerifications)
			.where(
				and(
					eq(outpatientVerifications.visitId, paramsParsed.data.visitId),
					eq(outpatientVerifications.organizationId, orgId),
				),
			)
			.limit(1),
	);

	const isDirectorOrCmo =
		principal.role === "owner" ||
		principal.role === "admin" ||
		principal.role === "cmo" ||
		principal.role === "head_doctor" ||
		principal.role === "chief_doctor";

	if (!verif) {
		return reply.send({
			visitId: paramsParsed.data.visitId,
			hasVerificationRecord: false,
			isLocked: false,
			canEdit: true,
			editableDeadline: null,
			status: "draft",
		});
	}

	const now = Date.now();
	const isDeadlineExpired = now > new Date(verif.editableDeadline).getTime();
	const isApproved = verif.status === "approved";

	// Мандат 8e (п. 4): автономия врача — запрет 24-часовых замков намертво для лечащего врача
	const isAttendingDoctor =
		Boolean(principal.userId && verif.doctorId && principal.userId === verif.doctorId) ||
		principal.role === "doctor" ||
		!principal.role;

	const isDoctorOrPrivileged = isAttendingDoctor || isDirectorOrCmo;
	const isLocked = isDoctorOrPrivileged ? false : (isDeadlineExpired || isApproved);

	return reply.send({
		visitId: verif.visitId,
		hasVerificationRecord: true,
		isLocked,
		isDeadlineExpired,
		status: verif.status,
		editableDeadline: verif.editableDeadline,
		canEdit: !isLocked,
		rejectionReason: verif.rejectionReason,
	});
}
