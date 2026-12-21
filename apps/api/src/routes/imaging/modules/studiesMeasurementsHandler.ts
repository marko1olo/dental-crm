import { z } from "zod";
import { getImagingAnnotationsForStudy, saveImagingMeasurementsForStudy } from "../../../db/imagingMeasurementsQuery.js";
import { getImagingStudyById } from "../../../db/imagingQuery.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { extractRouteIdParam, sendImagingStudyNotFound, type StudiesMutationContext, type StudiesQueryContext } from "../imagingHelpers.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";

const measurementItemSchema = z
	.object({
		id: z.string().optional(),
		toothCode: z.string().nullable().optional(),
		toothNumber: z.string().nullable().optional(),
		annotationType: z.string().optional(),
		coordinates: z.record(z.string(), z.unknown()),
		measurements: z.record(z.string(), z.unknown()).nullable().optional(),
		notes: z.string().nullable().optional(),
	})
	.strict();

const saveMeasurementsBodySchema = z.union([
	z
		.object({
			measurements: z.array(measurementItemSchema),
		})
		.strict(),
	z.array(measurementItemSchema),
]);

export async function getMeasurementsHandler({ tx, principal, organizationId: orgId, request, reply }: StudiesQueryContext) {
	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied", permission: "clinical.imaging.read", role: staffRole,
			message: `Отказ в доступе к измерениям снимков: ${evalAccess.reason}`,
		});
	}

	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}

	const study = await getImagingStudyById(orgId, id, tx);
	if (!study) return sendImagingStudyNotFound(reply);

	const measurements = await getImagingAnnotationsForStudy(orgId, id, tx);
	return reply.code(200).send(measurements);
}

export async function saveMeasurementsHandler({ tx, principal, organizationId: orgId, request, reply }: StudiesMutationContext) {
	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied", permission: "clinical.imaging.write", role: staffRole,
			message: `Отказ в сохранении измерений снимка: ${evalAccess.reason}`,
		});
	}

	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({ error: "ValidationError", message: "Некорректный идентификатор снимка (ожидается UUID)." });
	}

	const parsed = saveMeasurementsBodySchema.safeParse(request.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError", message: "Некорректный формат измерений линейки / разметки.", issues: parsed.error.issues,
		});
	}

	const study = await getImagingStudyById(orgId, id, tx);
	if (!study) return sendImagingStudyNotFound(reply);
	if (!study.patientId) {
		return reply.code(400).send({
			error: "ValidationError", message: "Для сохранения измерений снимок должен быть привязан к пациенту",
		});
	}

	const rawItems = Array.isArray(parsed.data) ? parsed.data : parsed.data.measurements;
	const normalizedItems = rawItems.map((item) => ({
		id: item.id,
		toothCode: item.toothCode ?? item.toothNumber ?? study.toothCode ?? null,
		annotationType: item.annotationType ?? "distance",
		coordinates: item.coordinates,
		measurements: item.measurements ?? null,
		notes: item.notes ?? null,
	}));

	const saved = await saveImagingMeasurementsForStudy(orgId, id, study.patientId, normalizedItems, tx);
	return reply.code(200).send(saved);
}
