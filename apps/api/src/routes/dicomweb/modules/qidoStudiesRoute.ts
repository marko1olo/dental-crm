import { formatDateKeyInTimeZone, resolveValidIanaTimeZone } from "@dental/shared";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
	buildDescTimestampIdKeysetCondition,
	decodeTimestampIdCursor,
} from "../../../db/keysetPagination.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { requireOrganizationId } from "../../../security/identity.js";
import { auditMedicalAccessFromRequest } from "../../../security/medicalAuditTrail.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { enforceClinicalDicomAccess, normalizeUid, organizationExists, UUID_SHAPE, verifyDicomOrganization } from "../../dicomwebHelpers.js";

export async function handleQidoStudies(
	request: FastifyRequest<{
		Querystring: { StudyInstanceUID?: string; PatientID?: string; PatientName?: string; limit?: string | number; cursor?: string };
	}>,
	reply: FastifyReply,
) {
	const organizationId = requireOrganizationId(request, reply);
	if (!organizationId) return reply;

	if (!enforceClinicalDicomAccess(request, reply, "реестру КТ / DICOM исследований")) return reply;

	await auditMedicalAccessFromRequest(request, {
		organizationId, action: "VIEW_DICOM_STUDIES", diagnosis: "Поиск КТ / DICOM исследований (QIDO-RS)",
	});

	if (!(await verifyDicomOrganization(organizationId, reply))) return reply;

	const queryStudyUid = normalizeUid(request.query.StudyInstanceUID);
	const queryPatientId = request.query.PatientID?.trim();
	const limit = Math.min(Math.max(1, Number(request.query.limit) || 25), 100);
	const cursor = decodeTimestampIdCursor(request.query.cursor);

	const queryResult = await withTenantReadCtx(organizationId, async (tx) => {
		const orgKnown = await organizationExists(organizationId, tx);
		if (!orgKnown) return null;
		const resolvedTimeZone = resolveValidIanaTimeZone(
			await clinicTimeZone(organizationId, tx),
		);

		const conditions = [eq(schema.imagingStudies.organizationId, organizationId), isNotNull(schema.imagingStudies.dicomStudyUid)];
		if (queryStudyUid) conditions.push(eq(schema.imagingStudies.dicomStudyUid, queryStudyUid));
		if (queryPatientId && UUID_SHAPE.test(queryPatientId)) conditions.push(eq(schema.imagingStudies.patientId, queryPatientId));
		const cursorCond = buildDescTimestampIdKeysetCondition(
			schema.imagingStudies.capturedAt,
			schema.imagingStudies.id,
			cursor,
		);
		if (cursorCond) conditions.push(cursorCond);

		const rows = await tx
			.select({
				studyId: schema.imagingStudies.id, dicomStudyUid: schema.imagingStudies.dicomStudyUid,
				patientId: schema.imagingStudies.patientId, capturedAt: schema.imagingStudies.capturedAt,
				title: schema.imagingStudies.title, kind: schema.imagingStudies.kind,
			})
			.from(schema.imagingStudies).where(and(...conditions)).orderBy(desc(schema.imagingStudies.capturedAt), desc(schema.imagingStudies.id)).limit(limit);

		return { rows, resolvedTimeZone };
	});

	if (queryResult === null) {
		return reply.code(403).send({ error: "OrganizationUnknown", message: "Организация из токена не существует." });
	}

	const timeFmt = new Intl.DateTimeFormat("en-GB", {
		timeZone: queryResult.resolvedTimeZone,
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hour12: false,
	});
	const dicomJson = queryResult.rows.map((row) => {
		const dateObj = new Date(row.capturedAt);
		const studyDate = formatDateKeyInTimeZone(dateObj, queryResult.resolvedTimeZone).replace(/-/g, "");
		const studyTime = timeFmt.format(dateObj).replace(/:/g, "").replace(/^24/, "00");
		return {
			"0020000D": { vr: "UI", Value: [row.dicomStudyUid] },
			"00100020": { vr: "LO", Value: [row.patientId] },
			"00080020": { vr: "DA", Value: [studyDate] },
			"00080030": { vr: "TM", Value: [studyTime] },
			"00080060": { vr: "CS", Value: [row.kind?.toUpperCase() ?? "OT"] },
			"00081030": { vr: "LO", Value: [row.title] },
		};
	});

	reply.header("Content-Type", "application/dicom+json");
	return reply.code(200).send(dicomJson);
}
