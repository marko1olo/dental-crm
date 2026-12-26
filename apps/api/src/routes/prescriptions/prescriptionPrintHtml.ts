/**
 * prescriptionPrintHtml.ts — Fastify handler for rendering printable prescription HTML
 * Conforms to Mandate 8b (<= 120 lines).
 */

import { renderPrescriptionUniversalHtml } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { TenantQueryContext } from "../../core/routeFactories.js";
import {
	clinics,
	electronicPrescriptionItems,
	electronicPrescriptions,
	organizations,
	patients,
} from "../../db/schema.js";
import { auditMedicalAccessFromRequest } from "../../security/medicalAuditTrail.js";
import { evaluateClinicalAccess } from "../../security/medicalSecrecyWarden.js";
import { buildPrescriptionPrintPayload } from "./prescriptionPrintPayloadBuilder.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractPatientAddress(raw: unknown): string {
	if (typeof raw !== "object" || raw === null) return "—";
	for (const key of ["residentialAddress", "passportAddress", "address"] as const) {
		const value = Reflect.get(raw, key);
		if (typeof value === "string" && value.length > 0) return value;
	}
	return "—";
}

export async function handlePrescriptionPrintHtml({
	tx,
	organizationId: orgId,
	principal,
	request,
	reply,
	afterRead,
}: TenantQueryContext) {
	const staffRole = principal.role ?? null;
	const evalAccess = evaluateClinicalAccess(staffRole, {
		clinicalRole: principal.clinicalRole ?? null,
		canSignMedicalRecords: principal.canSignMedicalRecords ?? false,
		isMedicalWorker: principal.isMedicalWorker,
	});
	if (!evalAccess.hasClinicalAccess) {
		return reply.code(403).send({
			error: "PermissionDenied",
			permission: "clinical.prescription.print_html",
			role: staffRole,
			message:
				"Печать официального рецептурного бланка ограничена 152-ФЗ и 323-ФЗ ст. 13: требуются права клинического персонала.",
		});
	}

	const rawParams = request.params;
	const id =
		typeof rawParams === "object" && rawParams !== null && "id" in rawParams && typeof rawParams.id === "string"
			? rawParams.id
			: "";
	if (!UUID_PATTERN.test(id)) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор рецепта (ожидается формат UUID).",
		});
	}

	const [presc] = await tx
		.select()
		.from(electronicPrescriptions)
		.where(
			and(
				eq(electronicPrescriptions.id, id),
				eq(electronicPrescriptions.organizationId, orgId),
			),
		)
		.limit(1);

	if (!presc) {
		return reply.code(404).send({
			error: "PrescriptionNotFound",
			message: "Рецепт не найден.",
		});
	}

	// Sequential awaits keep all queries serialized on the single PG18 transaction connection (pg v9 safe).
	const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
	const [clinic] = await tx.select({ phone: clinics.phone }).from(clinics).where(eq(clinics.organizationId, orgId)).limit(1);
	const [patient] = await tx
		.select({ administrativeProfile: patients.administrativeProfile })
		.from(patients)
		.where(and(eq(patients.id, presc.patientId), eq(patients.organizationId, orgId)))
		.limit(1);
	const items = await tx
		.select()
		.from(electronicPrescriptionItems)
		.where(
			and(
				eq(electronicPrescriptionItems.prescriptionId, presc.id),
				eq(electronicPrescriptionItems.organizationId, orgId),
			),
		)
		.orderBy(electronicPrescriptionItems.itemIndex);

	afterRead(async () => {
		await auditMedicalAccessFromRequest(request, {
			organizationId: orgId,
			patientId: presc.patientId,
			action: "PRINT_PRESCRIPTION",
			diagnosis: presc.clinicalDiagnosisMkb10 ?? "Печать рецептурного бланка",
			metadata: { prescriptionId: presc.id },
		});
	});

	const resolvedPatientAddress = extractPatientAddress(patient?.administrativeProfile);
	const rawQuery = request.query;
	const qWithStamp =
		typeof rawQuery === "object" && rawQuery !== null && "withStamp" in rawQuery
			? rawQuery.withStamp
			: undefined;
	const qAutoprint =
		typeof rawQuery === "object" && rawQuery !== null && "autoprint" in rawQuery
			? rawQuery.autoprint
			: undefined;
	const withStampAndSignature = qWithStamp !== "false";

	const payload = buildPrescriptionPrintPayload({
		presc,
		org,
		clinicPhone: clinic?.phone || null,
		resolvedPatientAddress,
		items,
		withStampAndSignature,
	});

	let html = renderPrescriptionUniversalHtml(payload);
	if (qAutoprint === "true" || qAutoprint === "1") {
		html = html.replace("</body>", "<script>window.addEventListener('DOMContentLoaded', function() { setTimeout(function() { window.print(); }, 300); });</script></body>");
	}
	reply.type("text/html; charset=utf-8");
	return reply.send(html);
}
