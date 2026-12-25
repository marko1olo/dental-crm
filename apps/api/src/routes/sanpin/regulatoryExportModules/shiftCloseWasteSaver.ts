/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftCloseWasteSaver.ts
 * Сохранение отходов при закрытии смены СанПиН.
 * Мандат 8b: строго <= 120 строк.
 */

import crypto from "node:crypto";
import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import {
	resolveValidIanaTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, eq, gte, lt } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { medicalWasteLogs } from "../../../db/schema.js";
import { isPlainRecord, toPlainRecordOrNull } from "../../../lib/safeHttpJson.js";
import { buildCanonicalShiftWasteRecords } from "../wasteModules/canonicalShiftWasteRecords.js";

function finiteNumberOrUndefined(value: unknown): number | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : undefined;
}

export async function saveShiftWasteRecords(
	tx: TenantDb,
	organizationId: string,
	body: Record<string, unknown>,
	operatorId: string | null,
	dateStr: string,
	defaultOperatorName: string,
	clinicTz?: string | null,
): Promise<number> {
	const tz = resolveValidIanaTimeZone(clinicTz);
	const dayBounds = getClinicDayBoundsUtc(dateStr, tz);
	const localLogDate =
		wallClockToUtcInTimeZone(dateStr, 18, 0, tz) ?? dayBounds.startUtc;

	const [existingDayWaste] = await tx
		.select({ id: medicalWasteLogs.id })
		.from(medicalWasteLogs)
		.where(
			and(
				eq(medicalWasteLogs.organizationId, organizationId),
				gte(medicalWasteLogs.logDate, dayBounds.startUtc),
				lt(medicalWasteLogs.logDate, dayBounds.endUtc),
			),
		)
		.limit(1);
	if (existingDayWaste) {
		return 0;
	}

	const wasteRecords = Array.isArray(body.wasteRecords)
		? body.wasteRecords.filter(isPlainRecord)
		: [];

	if (wasteRecords.length > 0) {
		const wasteInserts = wasteRecords.map((w, idx) => {
			const wasteClass: "class_B" | "class_A" =
				w.wasteClass === "B" || w.wasteClass === "class_B" ? "class_B" : "class_A";
			const responsibleStaffName =
				typeof w.responsibleStaffName === "string" && w.responsibleStaffName
					? w.responsibleStaffName
					: defaultOperatorName;
			const netGrams = finiteNumberOrUndefined(w.netWeightGrams);
			const rawKg = finiteNumberOrUndefined(w.weightKg);
			const weightKgStr =
				netGrams !== undefined && netGrams >= 0
					? (netGrams / 1000).toFixed(3)
					: rawKg !== undefined && rawKg >= 0
						? rawKg.toFixed(3)
						: "0.000";
			const pkgCountRaw = finiteNumberOrUndefined(w.packagesCount);
			const actSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
			return {
				organizationId,
				operationType: "accumulation" as const,
				logDate: localLogDate,
				wasteClass,
				wasteDescription: String(w.wasteDescription || "Медицинские отходы смены"),
				packageType: String(w.packageType || (wasteClass === "class_B" ? "yellow_container_sharps" : "white_bag")),
				packageCount: pkgCountRaw !== undefined && pkgCountRaw > 0 ? Math.floor(pkgCountRaw) : 1,
				weightKg: weightKgStr,
				disinfectionMethod: String(w.disinfectionMethod === "chemical" ? "chemical_soaking" : w.disinfectionMethod || "chemical_soaking"),
				disinfectantUsed: w.disinfectantUsed ? String(w.disinfectantUsed) : "Аламинол 5%",
				transferActNumber:
					typeof w.barcode === "string" && w.barcode.trim().length > 0
						? w.barcode.trim()
						: `ACT-W-${dateStr}-${idx + 1}-${actSuffix}`,
				responsibleStaffId: operatorId,
				notes: responsibleStaffName.trim()
					? `Санитарные нормы. Ответственный: ${responsibleStaffName.trim()}`
					: "Санитарные нормы.",
			};
		});
		await tx.insert(medicalWasteLogs).values(wasteInserts);
		return wasteInserts.length;
	}

	const w = toPlainRecordOrNull(body.waste);
	const canonicalRecords = buildCanonicalShiftWasteRecords({
		organizationId,
		logDate: localLogDate,
		operatorId,
		dateStr,
		defaultOperatorName,
		barcode: w?.barcode ? String(w.barcode) : undefined,
		sealNumber: w?.sealNumber ? String(w.sealNumber) : undefined,
		classAWeightKg: finiteNumberOrUndefined(w?.classAWeightKg),
		classBSoftWeightKg: finiteNumberOrUndefined(w?.classBSoftWeightKg),
		classBSharpsWeightKg: finiteNumberOrUndefined(w?.classBWeightKg),
		carpulesCount: typeof w?.carpulesCount === "number" ? w.carpulesCount : undefined,
		needlesCount: typeof w?.needlesCount === "number" ? w.needlesCount : undefined,
	});

	await tx.insert(medicalWasteLogs).values(canonicalRecords);
	return canonicalRecords.length;
}
