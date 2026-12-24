import { and, asc, eq, sql } from "drizzle-orm";
import {
	bactericidalEquipments,
	bactericidalIrradiatorLogs,
	medicalWasteLogs,
	preSterilizationCleaningLogs,
	sterilizationLogs,
	temperatureHumidityEquipments,
	temperatureHumidityLogs,
} from "../../../../db/schema.js";
import {
	calculateMonthWorkingDates,
	generateMonthBatchRows,
	getDefaultBactericidalEquipments,
	getDefaultTemperatureHumidityEquipments,
} from "../shiftAutofillCalculators.js";
import type { DatabaseTransaction, MonthAutofillParams } from "./executeShiftAutofillTransaction.js";
import { chunkBatchRows } from "../../../../routes/treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";
import { clinicTimeZone } from "../../../../services/reports/managerReports/timezone.js";

export async function executeMonthAutofillTransaction(
	tx: DatabaseTransaction,
	params: MonthAutofillParams,
): Promise<{
	insertedSterilCount: number;
	insertedPsoCount: number;
	workingDaysCount: number;
	monthLabelRu: string;
}> {
	const { organizationId, body, operatorId } = params;
	const tz = await clinicTimeZone(organizationId, tx);
	const { workingDates, monthLabelRu } = calculateMonthWorkingDates(
		body.year,
		body.month,
		tz,
	);

	let activeEquips = await tx
		.select()
		.from(bactericidalEquipments)
		.where(
			and(
				eq(bactericidalEquipments.organizationId, organizationId),
				eq(bactericidalEquipments.isCommissioned, true),
			),
		)
		.orderBy(asc(bactericidalEquipments.id))
		.for("update");

	if (activeEquips.length === 0) {
		activeEquips = await tx
			.insert(bactericidalEquipments)
			.values(getDefaultBactericidalEquipments(organizationId))
			.returning();
	}

	let tempEquips = await tx
		.select()
		.from(temperatureHumidityEquipments)
		.where(eq(temperatureHumidityEquipments.organizationId, organizationId));

	if (tempEquips.length === 0) {
		tempEquips = await tx
			.insert(temperatureHumidityEquipments)
			.values(getDefaultTemperatureHumidityEquipments(organizationId))
			.returning();
	}

	const batchRows = generateMonthBatchRows({
		workingDates,
		organizationId,
		activeEquips,
		tempEquips,
		operatorId,
	});

	const insertedSteril: Array<typeof sterilizationLogs.$inferSelect> = [];
	for (const chunk of chunkBatchRows(batchRows.allSterilRows)) {
		const rows = await tx.insert(sterilizationLogs).values(chunk).returning();
		insertedSteril.push(...rows);
	}
	const insertedPso: Array<typeof preSterilizationCleaningLogs.$inferSelect> = [];
	for (const chunk of chunkBatchRows(batchRows.allPsoRows)) {
		const rows = await tx.insert(preSterilizationCleaningLogs).values(chunk).returning();
		insertedPso.push(...rows);
	}

	if (batchRows.allBactLogs.length > 0) {
		for (const chunk of chunkBatchRows(batchRows.allBactLogs)) {
			await tx.insert(bactericidalIrradiatorLogs).values(chunk);
		}

		// Пакетное обновление суммарной наработки ламп за сгенерированный месяц (N UPDATE -> 1 UPDATE ... FROM VALUES)
		const equipmentAddedMinutesMap = new Map<string, number>();
		for (const log of batchRows.allBactLogs) {
			const current = equipmentAddedMinutesMap.get(log.equipmentId) ?? 0;
			equipmentAddedMinutesMap.set(log.equipmentId, current + (log.durationMinutes ?? 0));
		}

		const equipById = new Map(activeEquips.map((e) => [e.id, e]));
		const equipUpdates: Array<{ id: string; totalOperatingHours: string; lampStatus: string }> = [];
		for (const [eqId, addedMins] of equipmentAddedMinutesMap.entries()) {
			const eqItem = equipById.get(eqId);
			if (eqItem) {
				const prevHours = Number(eqItem.totalOperatingHours || 0);
				const addedHours = Number((addedMins / 60).toFixed(2));
				const newTotalHours = Number((prevHours + addedHours).toFixed(2));
				const maxHours = Number(eqItem.maxLampHours || 8000);
				const status = newTotalHours >= maxHours ? "replace_required" : newTotalHours >= maxHours * 0.9 ? "warning" : "normal";
				equipUpdates.push({
					id: eqId,
					totalOperatingHours: String(newTotalHours),
					lampStatus: status,
				});
			}
		}

		const updateNow = new Date();
		if (equipUpdates.length === 1 && equipUpdates[0]) {
			const upd = equipUpdates[0];
			await tx
				.update(bactericidalEquipments)
				.set({
					totalOperatingHours: upd.totalOperatingHours,
					lampStatus: upd.lampStatus,
					updatedAt: updateNow,
				})
				.where(and(eq(bactericidalEquipments.id, upd.id), eq(bactericidalEquipments.organizationId, organizationId)));
		} else if (equipUpdates.length > 1) {
			equipUpdates.sort((a, b) => a.id.localeCompare(b.id));
			for (const chunk of chunkBatchRows(equipUpdates)) {
				const valuesSql = sql.join(
					chunk.map(
						(u) => sql`(${u.id}::uuid, ${u.totalOperatingHours}::numeric(8,2), ${u.lampStatus}::text)`,
					),
					sql`, `,
				);
				await tx.execute(sql`
					UPDATE bactericidal_equipments AS be
					SET
						total_operating_hours = v.total_operating_hours,
						lamp_status = v.lamp_status,
						updated_at = ${updateNow}
					FROM (VALUES ${valuesSql}) AS v(id, total_operating_hours, lamp_status)
					WHERE be.id = v.id
						AND be.organization_id = ${organizationId}::uuid
				`);
			}
		}
	}
	if (batchRows.allTempLogs.length > 0) {
		for (const chunk of chunkBatchRows(batchRows.allTempLogs)) {
			await tx.insert(temperatureHumidityLogs).values(chunk);
		}
	}
	if (batchRows.allWasteLogs.length > 0) {
		for (const chunk of chunkBatchRows(batchRows.allWasteLogs)) {
			await tx.insert(medicalWasteLogs).values(chunk);
		}
	}

	return {
		insertedSterilCount: insertedSteril.length,
		insertedPsoCount: insertedPso.length,
		workingDaysCount: workingDates.length,
		monthLabelRu,
	};
}
