import type { FastifyReply } from "fastify";
import { and, desc, eq } from "drizzle-orm";
import {
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	verifyPrescriptionStatutoryValidity,
} from "@dental/shared";
import type { TenantQueryContext } from "../../core/routeFactories.js";
import { electronicPrescriptionItems, electronicPrescriptions } from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readStringField(obj: unknown, key: string): string | undefined {
	if (typeof obj !== "object" || obj === null) return undefined;
	const val = Reflect.get(obj, key);
	return typeof val === "string" ? val : undefined;
}

function checkClinicalReadAccess(
	principal: TenantQueryContext["principal"],
	reply: FastifyReply,
): boolean {
	const staffRole = principal.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal.clinicalRole ?? null,
		canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
		isMedicalWorker: principal.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.prescription.read",
			role: staffRole,
			message: "Доступ к электронным рецептам ограничен: требуются права клинического персонала.",
		});
		return false;
	}
	return true;
}

/** 4. GET /api/prescriptions — List prescriptions for organization with filters */
export async function handleListPrescriptions({
	tx,
	organizationId: orgId,
	principal,
	request,
	reply,
	afterRead,
}: TenantQueryContext) {
	if (!checkClinicalReadAccess(principal, reply)) return;

	const patientId = readStringField(request.query, "patientId");
	const visitId = readStringField(request.query, "visitId");
	const formType = readStringField(request.query, "formType");
	const status = readStringField(request.query, "status");
	if (
		(patientId && !UUID_PATTERN.test(patientId)) ||
		(visitId && !UUID_PATTERN.test(visitId))
	) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор в параметрах фильтрации рецептов (ожидается UUID).",
		});
	}

	const conditions = [eq(electronicPrescriptions.organizationId, orgId)];
	if (patientId) conditions.push(eq(electronicPrescriptions.patientId, patientId));
	if (visitId) conditions.push(eq(electronicPrescriptions.visitId, visitId));
	if (formType) conditions.push(eq(electronicPrescriptions.formType, formType));
	if (status) conditions.push(eq(electronicPrescriptions.status, status));

	const prescriptions = await tx
		.select()
		.from(electronicPrescriptions)
		.where(and(...conditions))
		.orderBy(desc(electronicPrescriptions.createdAt))
		.limit(100);

	afterRead(async () => {
		await auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			action: "VIEW_PRESCRIPTIONS",
			diagnosis: "Реестр электронных рецептов",
		});
	});

	return reply.send({ success: true, prescriptions });
}

/** 5. GET /api/prescriptions/:id — Get single prescription with drug items */
export async function handleGetPrescriptionById({
	tx,
	organizationId: orgId,
	principal,
	request,
	reply,
	afterRead,
}: TenantQueryContext) {
	if (!checkClinicalReadAccess(principal, reply)) return;

	const id = readStringField(request.params, "id") ?? "";
	if (!UUID_PATTERN.test(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор рецепта (ожидается формат UUID).",
		});
	}

	const [prescription] = await tx
		.select()
		.from(electronicPrescriptions)
		.where(and(eq(electronicPrescriptions.id, id), eq(electronicPrescriptions.organizationId, orgId)))
		.limit(1);

	if (!prescription) {
		return reply.code(404).send({ error: "PrescriptionNotFound", message: "Рецепт не найден." });
	}

	// Sequential awaits keep queries serialized on the single PG18 transaction connection (pg v9 safe).
	const items = await tx
		.select()
		.from(electronicPrescriptionItems)
		.where(and(eq(electronicPrescriptionItems.prescriptionId, prescription.id), eq(electronicPrescriptionItems.organizationId, orgId)))
		.orderBy(electronicPrescriptionItems.itemIndex);
	const rawClinicTz = await clinicTimeZone(orgId, tx);
	const resolvedTimeZone = resolveValidIanaTimeZone(rawClinicTz);

	afterRead(async () => {
		await auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			patientId: prescription.patientId,
			action: "VIEW_PRESCRIPTION_DETAILS",
			diagnosis: prescription.clinicalDiagnosisMkb10 ?? "Электронный рецепт",
			metadata: { prescriptionId: prescription.id },
		});
	});

	const validityDaysNum =
		prescription.validityPeriod === "days_15"
			? 15
			: prescription.validityPeriod === "days_30"
				? 30
				: prescription.validityPeriod === "year_1"
					? 365
					: 60;

	const validityCheck = verifyPrescriptionStatutoryValidity({
		formType: prescription.formType,
		prescriptionDate: formatDateKeyInTimeZone(
			prescription.issuedAt ?? prescription.createdAt,
			resolvedTimeZone,
		),
		validityDays: validityDaysNum,
		isChronicSpecialCare: prescription.isSpecialChronicIndication,
		chronicPeriodicity: prescription.chronicDispenseFrequencyNotes,
		items: items.map((i) => ({ latinName: i.innLatin })),
	});

	return reply.send({ success: true, prescription, items, validityCheck });
}
