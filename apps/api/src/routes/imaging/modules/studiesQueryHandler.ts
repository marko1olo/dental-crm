import { imagingStudySchema } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getImagingStudiesWithFilters } from "../../../db/imagingQuery.js";
import { mapImagingStudy, mapXrayScanToImagingStudy } from "../../../db/imaging/imagingMappers.js";
import { imagingStudies, patients, xrayScans } from "../../../db/schema.js";
import { evaluateClinicalAccess } from "../../../security/medicalSecrecyWarden.js";
import { isValidUuid } from "../../../utils/httpIdempotency.js";
import { extractRouteIdParam, type StudiesQueryContext } from "../imagingHelpers.js";

const querySchema = z
	.object({
		patientId: z.string().uuid().optional(),
		patient_id: z.string().uuid().optional(),
		modality: z.string().optional(),
		bindingStatus: z.enum(["auto_bound", "manual_bound", "pending_review", "unassigned"]).optional(),
		binding_status: z.enum(["auto_bound", "manual_bound", "pending_review", "unassigned"]).optional(),
		search: z.string().optional(),
		limit: z.coerce.number().int().positive().max(500).optional(),
		offset: z.coerce.number().int().nonnegative().max(100_000).optional(),
		cursor: z.string().trim().max(120).optional(),
	})
	.strict();

export async function getStudiesHandler({ tx, principal, organizationId: orgId, request, reply }: StudiesQueryContext) {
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

	const routePatientId = extractRouteIdParam(request.params, "patientId") || undefined;

	if (routePatientId && !isValidUuid(routePatientId)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор пациента (ожидается UUID).",
		});
	}

	const parsedQuery = querySchema.safeParse(request.query);
	if (!parsedQuery.success) {
		return reply.code(400).send({
			error: "ValidationError", message: "Некорректные параметры фильтрации исследований.", details: parsedQuery.error.issues,
		});
	}

	const effectivePatientId = routePatientId ?? parsedQuery.data.patientId ?? parsedQuery.data.patient_id;
	const effectiveBindingStatus = parsedQuery.data.bindingStatus ?? parsedQuery.data.binding_status;

	const studies = await getImagingStudiesWithFilters(
		orgId,
		{
			patientId: effectivePatientId,
			modality: parsedQuery.data.modality,
			bindingStatus: effectiveBindingStatus,
			search: parsedQuery.data.search,
			limit: parsedQuery.data.limit,
			offset: parsedQuery.data.offset,
			cursor: parsedQuery.data.cursor,
		},
		tx,
	);
	return studies.map((study) => imagingStudySchema.parse(study));
}

export async function getStudyByIdHandler({ tx, principal, organizationId: orgId, request, reply }: StudiesQueryContext) {
	const staffRole = principal?.role ?? request.user?.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal?.clinicalRole ?? null,
		canSignMedicalRecords: principal?.canSignMedicalRecords ?? false,
		isMedicalWorker: principal?.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.imaging.read",
			role: staffRole,
			message: `Отказ в доступе к КТ / DICOM исследованию: ${evalAccess.reason}`,
		});
	}

	const id = extractRouteIdParam(request.params, "id");
	if (!isValidUuid(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор снимка (ожидается UUID).",
		});
	}

	const [study] = await tx
		.select({
			study: imagingStudies,
			patientFullName: patients.fullName,
		})
		.from(imagingStudies)
		.leftJoin(
			patients,
			and(eq(patients.organizationId, orgId), eq(patients.id, imagingStudies.patientId)),
		)
		.where(and(eq(imagingStudies.id, id), eq(imagingStudies.organizationId, orgId)))
		.limit(1);

	let resolvedStudy = study ? mapImagingStudy(study.study, study.patientFullName) : null;
	if (!resolvedStudy) {
		const [xray] = await tx
			.select({
				scan: xrayScans,
				patientFullName: patients.fullName,
			})
			.from(xrayScans)
			.leftJoin(
				patients,
				and(eq(patients.organizationId, orgId), eq(patients.id, xrayScans.patientId)),
			)
			.where(and(eq(xrayScans.id, id), eq(xrayScans.organizationId, orgId)))
			.limit(1);

		resolvedStudy = xray ? mapXrayScanToImagingStudy(xray.scan, xray.patientFullName) : null;
	}

	if (!resolvedStudy) {
		return reply.code(404).send({ error: "ImagingStudyNotFound", message: "Исследование не найдено." });
	}

	return reply.send(imagingStudySchema.parse(resolvedStudy));
}
