/**
 * apps/api/src/routes/sanpin/wasteModules/emergencyBiohazardHandlers.ts
 * Обработчики журнала аварийных ситуаций («Анти-ВИЧ»).
 * Мандат 8b: строго <= 120 строк.
 */

import crypto from "node:crypto";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	SanPiNRegulatoryEngine,
	createEmergencyBiohazardLogDtoSchema,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import { onTenantTxCommit, type TenantDb } from "../../../db/rls.js";
import { emergencyBiohazardLogs, patients, users } from "../../../db/schema.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

export async function handleGetEmergencyBiohazard({
	tx,
	organizationId,
}: {
	tx: TenantDb;
	organizationId: string;
}) {
	return tx
		.select()
		.from(emergencyBiohazardLogs)
		.where(eq(emergencyBiohazardLogs.organizationId, organizationId))
		.orderBy(desc(emergencyBiohazardLogs.incidentDateTime));
}

export async function handlePostEmergencyBiohazard({
	tx,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = createEmergencyBiohazardLogDtoSchema.safeParse(req.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры аварийной ситуации.",
		});
	}
	const data = parsed.data;

	if (data.victimStaffId) {
		const [victim] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, data.victimStaffId), eq(users.organizationId, organizationId)))
			.limit(1);
		if (!victim) {
			return reply.code(400).send({ error: "ValidationError", message: "Указанный пострадавший сотрудник не найден в организации." });
		}
	}
	if (data.responsibleDoctorId) {
		const [doctor] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, data.responsibleDoctorId), eq(users.organizationId, organizationId)))
			.limit(1);
		if (!doctor) {
			return reply.code(400).send({ error: "ValidationError", message: "Указанный ответственный врач не найден в организации." });
		}
	}
	if (data.patientId) {
		const [patient] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, data.patientId), eq(patients.organizationId, organizationId)))
			.limit(1);
		if (!patient) {
			return reply.code(400).send({ error: "ValidationError", message: "Указанный пациент не найден в организации." });
		}
	}

	const protocolEval = SanPiNRegulatoryEngine.evaluateBiohazardEmergencyProtocol({
		antiHivKitUsed: data.antiHivKitUsed,
		bloodSampled: data.bloodSampledForTesting,
		arvRecommended: data.arvProphylaxisRecommended,
		arvStartedWithin72h: data.arvProphylaxisStartedWithin72h,
		chiefPhysicianNotified: data.chiefPhysicianNotified,
	});

	const tz = resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx));
	const year = getClinicWallClockParts(new Date(), tz).year;
	const actNumber = data.actSanPiNNumber || `АКТ-ВБИ-${year}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

	const [log] = await tx
		.insert(emergencyBiohazardLogs)
		.values({
			organizationId,
			incidentDateTime: new Date(data.incidentDateTime),
			victimStaffId: data.victimStaffId ?? null,
			victimFullName: data.victimFullName,
			victimRole: data.victimRole,
			patientId: data.patientId ?? null,
			patientFullName: data.patientFullName ?? null,
			patientCardNumber: data.patientCardNumber ?? null,
			patientInfectiousStatus: data.patientInfectiousStatus ?? null,
			injuryType: data.injuryType,
			circumstances: data.circumstances,
			firstAidMeasures: data.firstAidMeasures,
			antiHivKitUsed: data.antiHivKitUsed,
			bloodSampledForTesting: data.bloodSampledForTesting,
			arvProphylaxisRecommended: data.arvProphylaxisRecommended,
			arvProphylaxisStartedWithin72h: data.arvProphylaxisStartedWithin72h,
			arvDrugsPrescribed: data.arvDrugsPrescribed ?? null,
			chiefPhysicianNotified: data.chiefPhysicianNotified,
			actSanPiNNumber: actNumber,
			responsibleDoctorId: data.responsibleDoctorId ?? null,
			notes: data.notes ?? null,
		})
		.returning();

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_BIOHAZARD_LOG_ADDED",
			payload: { log, protocolEval },
		});
	});

	return reply.code(201).send({ success: true, log, protocolEval });
}
