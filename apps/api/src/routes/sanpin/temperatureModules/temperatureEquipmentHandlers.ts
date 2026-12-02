/**
 * apps/api/src/routes/sanpin/temperatureModules/temperatureEquipmentHandlers.ts
 * Обработчики оборудования контроля температуры и влажности.
 * Мандат 8b: строго <= 120 строк.
 */

import { createTemperatureHumidityEquipmentDtoSchema } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { temperatureHumidityEquipments } from "../../../db/schema.js";
import type { SanpinStreamContext } from "../sanpinHandlerContext.js";

export async function handleGetTemperatureEquipments({
	tx,
	organizationId,
}: {
	tx: TenantDb;
	organizationId: string;
}) {
	const list = await tx
		.select()
		.from(temperatureHumidityEquipments)
		.where(eq(temperatureHumidityEquipments.organizationId, organizationId))
		.orderBy(temperatureHumidityEquipments.name);

	return list.map((e) => ({
		...e,
		targetTempMinCelsius: Number(e.targetTempMinCelsius),
		targetTempMaxCelsius: Number(e.targetTempMaxCelsius),
		targetHumidityMinPercent: e.targetHumidityMinPercent ? Number(e.targetHumidityMinPercent) : null,
		targetHumidityMaxPercent: e.targetHumidityMaxPercent ? Number(e.targetHumidityMaxPercent) : null,
	}));
}

export async function handlePostTemperatureEquipment({
	organizationId,
	runWriteTx,
	request: req,
	reply,
}: SanpinStreamContext) {
	const parsed = createTemperatureHumidityEquipmentDtoSchema.safeParse(req.body);
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: parsed.error.issues[0]?.message ?? "Некорректные параметры объекта контроля.",
		});
	}
	const data = parsed.data;

	const [created] = await runWriteTx(async (tx) => {
		return tx
			.insert(temperatureHumidityEquipments)
			.values({
				organizationId,
				equipmentType: data.equipmentType,
				name: data.name,
				location: data.location,
				meterDeviceName: data.meterDeviceName,
				meterSerialNumber: data.meterSerialNumber ?? null,
				verificationExpiryDate: data.verificationExpiryDate ?? null,
				targetTempMinCelsius: String(data.targetTempMinCelsius),
				targetTempMaxCelsius: String(data.targetTempMaxCelsius),
				targetHumidityMinPercent: data.targetHumidityMinPercent ? String(data.targetHumidityMinPercent) : null,
				targetHumidityMaxPercent: data.targetHumidityMaxPercent ? String(data.targetHumidityMaxPercent) : null,
				isActive: data.isActive ?? true,
			})
			.returning();
	});

	return reply.code(201).send(created);
}
