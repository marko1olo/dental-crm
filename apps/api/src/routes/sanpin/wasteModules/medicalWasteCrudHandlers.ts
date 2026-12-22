/**
 * apps/api/src/routes/sanpin/wasteModules/medicalWasteCrudHandlers.ts
 * CRUD обработчики журнала медицинских отходов.
 * Мандат 8b: строго <= 120 строк.
 */

import { createMedicalWasteLogDtoSchema } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import { onTenantTxCommit, type TenantDb } from "../../../db/rls.js";
import { medicalWasteLogs, users } from "../../../db/schema.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

export async function handleGetMedicalWaste({
	tx,
	organizationId,
}: {
	tx: TenantDb;
	organizationId: string;
}) {
	const logs = await tx
		.select({
			id: medicalWasteLogs.id,
			organizationId: medicalWasteLogs.organizationId,
			operationType: medicalWasteLogs.operationType,
			logDate: medicalWasteLogs.logDate,
			wasteClass: medicalWasteLogs.wasteClass,
			wasteDescription: medicalWasteLogs.wasteDescription,
			packageType: medicalWasteLogs.packageType,
			packageCount: medicalWasteLogs.packageCount,
			weightKg: medicalWasteLogs.weightKg,
			volumeLiters: medicalWasteLogs.volumeLiters,
			disinfectionMethod: medicalWasteLogs.disinfectionMethod,
			disinfectantUsed: medicalWasteLogs.disinfectantUsed,
			disposalCompany: medicalWasteLogs.disposalCompany,
			contractNumber: medicalWasteLogs.contractNumber,
			transferActNumber: medicalWasteLogs.transferActNumber,
			responsibleStaffId: medicalWasteLogs.responsibleStaffId,
			responsibleStaffName: users.fullName,
			notes: medicalWasteLogs.notes,
			createdAt: medicalWasteLogs.createdAt,
		})
		.from(medicalWasteLogs)
		.leftJoin(users, and(eq(users.id, medicalWasteLogs.responsibleStaffId), eq(users.organizationId, organizationId)))
		.where(eq(medicalWasteLogs.organizationId, organizationId))
		.orderBy(desc(medicalWasteLogs.logDate));

	return logs.map((l) => ({
		...l,
		weightKg: Number(l.weightKg),
		volumeLiters: l.volumeLiters != null ? Number(l.volumeLiters) : null,
	}));
}

export async function handlePostMedicalWaste({
	tx,
	organizationId,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = createMedicalWasteLogDtoSchema.safeParse(req.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры учета отходов.",
		});
	}
	const data = parsed.data;

	if (data.responsibleStaffId) {
		const [staff] = await tx
			.select({ id: users.id })
			.from(users)
			.where(and(eq(users.id, data.responsibleStaffId), eq(users.organizationId, organizationId)))
			.limit(1);
		if (!staff) {
			return reply.code(400).send({ error: "ValidationError", message: "Указанный ответственный сотрудник не найден в организации." });
		}
	}

	const [log] = await tx
		.insert(medicalWasteLogs)
		.values({
			organizationId,
			operationType: data.operationType,
			logDate: new Date(data.logDate),
			wasteClass: data.wasteClass,
			wasteDescription: data.wasteDescription,
			packageType: data.packageType,
			packageCount: data.packageCount,
			weightKg: String(data.weightKg),
			volumeLiters: data.volumeLiters != null ? String(data.volumeLiters) : null,
			disinfectionMethod: data.disinfectionMethod,
			disinfectantUsed: data.disinfectantUsed ?? null,
			disposalCompany: data.disposalCompany ?? null,
			contractNumber: data.contractNumber ?? null,
			transferActNumber: data.transferActNumber ?? null,
			responsibleStaffId: data.responsibleStaffId ?? null,
			notes: data.notes ?? null,
		})
		.returning();

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "SANPIN_WASTE_LOG_ADDED",
			payload: log,
		});
	});

	return reply.code(201).send(log);
}
