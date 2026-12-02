import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { sterilizerEquipments } from "../../../../db/schema.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";
import { updateSterilizerEquipmentDtoSchema } from "../sterilizationSchemas.js";
import { executeEquipmentLifecycleAction } from "./updateSterilizerEquipmentActions.js";

export async function handleUpdateSterilizerEquipment({
	organizationId,
	runWriteTx,
	request: req,
	reply,
}: SanpinStreamContext) {
	const rawId =
		typeof req.params === "object" && req.params !== null && "id" in req.params
			? req.params.id
			: undefined;
	const idParsed = z.string().uuid().safeParse(rawId);
	if (!idParsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный идентификатор оборудования (ожидается UUID).",
		});
	}
	const id = idParsed.data;
	const parsed = updateSterilizerEquipmentDtoSchema.safeParse(req.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры обновления.",
		});
	}
	const body = parsed.data;

	if (body.action) {
		const updated = await executeEquipmentLifecycleAction(id, organizationId, {
			action: body.action,
			...(body.notes !== undefined ? { notes: body.notes } : {}),
			...(body.decommissionReason !== undefined ? { decommissionReason: body.decommissionReason } : {}),
			...(body.decommissioningDate !== undefined ? { decommissioningDate: body.decommissioningDate } : {}),
		});
		if (!updated) {
			return reply.code(404).send({ error: "NotFound", message: "Аппарат не найден" });
		}
		return { ...updated, chamberVolumeLiters: Number(updated.chamberVolumeLiters) };
	}

	const [updated] = await runWriteTx(async (tx) => {
		return tx
			.update(sterilizerEquipments)
			.set({
				...(body.name ? { name: body.name } : {}),
				...(body.brandModel ? { brandModel: body.brandModel } : {}),
				...(body.serialNumber ? { serialNumber: body.serialNumber } : {}),
				...(body.inventoryNumber !== undefined ? { inventoryNumber: body.inventoryNumber } : {}),
				...(body.deviceType ? { deviceType: body.deviceType } : {}),
				...(body.deviceClass ? { deviceClass: body.deviceClass } : {}),
				...(body.chamberVolumeLiters ? { chamberVolumeLiters: String(body.chamberVolumeLiters) } : {}),
				...(body.locationRoom ? { locationRoom: body.locationRoom } : {}),
				...(body.verificationExpiryDate !== undefined ? { verificationExpiryDate: body.verificationExpiryDate } : {}),
				...(body.lastMaintenanceDate !== undefined ? { lastMaintenanceDate: body.lastMaintenanceDate } : {}),
				...(body.nextMaintenanceDate !== undefined ? { nextMaintenanceDate: body.nextMaintenanceDate } : {}),
				...(body.commissioningDate !== undefined ? { commissioningDate: body.commissioningDate } : {}),
				...(body.status ? { status: body.status, isCommissioned: body.status !== "decommissioned" } : {}),
				...(body.notes !== undefined ? { notes: body.notes } : {}),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(sterilizerEquipments.id, id),
					eq(sterilizerEquipments.organizationId, organizationId),
				),
			)
			.returning();
	});

	if (!updated) {
		return reply.code(404).send({ error: "NotFound", message: "Аппарат не найден" });
	}

	return { ...updated, chamberVolumeLiters: Number(updated.chamberVolumeLiters) };
}
