import {
	imagingViewerSessionResponseSchema,
	saveImagingViewerSessionRequestSchema,
} from "@dental/shared";
import { saveImagingMeasurementsForStudy } from "../../../db/imagingMeasurementsQuery.js";
import {
	getImagingStudyById,
	getImagingViewerSessionOrDefault,
	saveImagingViewerSession,
} from "../../../db/imagingQuery.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import {
	extractRouteIdParam,
	parseImagingPayload,
	sendImagingStudyNotFound,
	type StudiesMutationContext,
	type StudiesQueryContext,
} from "../imagingHelpers.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";

export async function getViewerSessionHandler({ tx, principal, organizationId: orgId, request, reply }: StudiesQueryContext) {
	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied", permission: "clinical.imaging.read", role: staffRole,
			message: `Отказ в доступе к КТ / DICOM исследованиям: ${evalAccess.reason}`,
		});
	}

	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}

	const study = await getImagingStudyById(orgId, id, tx);
	if (!study) return sendImagingStudyNotFound(reply);
	const session = await getImagingViewerSessionOrDefault(orgId, study, tx);
	return imagingViewerSessionResponseSchema.parse({ session, warnings: session.warnings });
}

export async function putViewerSessionHandler({ tx, principal, organizationId: orgId, request, reply }: StudiesMutationContext) {
	const parsed = parseImagingPayload(
		saveImagingViewerSessionRequestSchema,
		request.body,
		"Сеанс просмотра снимка не сохранен: передайте состояние просмотра и разметку.",
	);
	if (!parsed.ok) return reply.code(400).send(parsed.response);

	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied", permission: "clinical.imaging.write", role: staffRole,
			message: `Отказ в сохранении сеанса просмотра снимка: ${evalAccess.reason}`,
		});
	}

	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}

	const input = parsed.data;
	const study = await getImagingStudyById(orgId, id, tx);
	if (!study) return sendImagingStudyNotFound(reply);

	const session = await saveImagingViewerSession(orgId, id, input, tx);

	if (Array.isArray(input.annotations) && input.annotations.length > 0 && study.patientId) {
		const measurementAnnotations = input.annotations.map((a) => {
			const measRecord: Record<string, unknown> = {};
			if (a.measurementValue != null) {
				measRecord.value = a.measurementValue;
				measRecord.unit = a.unit;
			}
			if (a.isVisible !== undefined) {
				measRecord.isVisible = a.isVisible;
			}
			return {
				id: a.id,
				toothCode: a.toothCode ?? study.toothCode ?? null,
				annotationType: a.type ?? "distance",
				coordinates: { points: a.points },
				measurements: Object.keys(measRecord).length > 0 ? measRecord : null,
				notes: a.note ?? a.label ?? null,
			};
		});
		await saveImagingMeasurementsForStudy(orgId, id, study.patientId, measurementAnnotations, tx);
	}

	return reply.code(200).send(imagingViewerSessionResponseSchema.parse({ session, warnings: session.warnings }));
}
