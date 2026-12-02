import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { sterilizerEquipments } from "../../../../db/schema.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";
import type { SanpinStreamContext } from "../../sanpinHandlerContext.js";

export async function handleDeleteSterilizerEquipment({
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
	await runWriteTx(async (tx) => {
		const today = todayDateKeyInTimeZone(
			resolveValidIanaTimeZone(await clinicTimeZone(organizationId, tx)),
		);
		await tx
			.update(sterilizerEquipments)
			.set({
				status: "decommissioned",
				isCommissioned: false,
				decommissioningDate: today,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(sterilizerEquipments.id, id),
					eq(sterilizerEquipments.organizationId, organizationId),
				),
			);
	});
	return { success: true, id, status: "decommissioned" };
}
