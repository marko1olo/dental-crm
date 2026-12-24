/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.ts
 * Сохранение циклов автоклавирования при закрытии смены.
 * Мандат 8b: строго <= 120 строк.
 */

import crypto from "node:crypto";
import { parseStrictFiniteNumber } from "@dental/shared";
import type { TenantDb } from "../../../db/rls.js";
import { sterilizationLogs } from "../../../db/schema.js";
import { isPlainRecord, toPlainRecordOrNull } from "../../../lib/safeHttpJson.js";
import { evaluateAutoclaveCycle } from "../sterilizationModules/sterilizationCycleEngine.js";
import { executeSterilizationConsumablesDeduction } from "../sterilizationModules/sterilizationStockDeduction.js";

function resolvePackagingType(raw?: string): string {
	const valid = ["kraft_heat_sealed", "kraft_self_adhesive", "laminated_heat_sealed", "metal_cassette", "other"];
	if (raw && valid.includes(raw)) return raw;
	if (raw && (raw.includes("laminat") || raw.includes("пакет"))) return "laminated_heat_sealed";
	if (raw && (raw.includes("adhesive") || raw.includes("samokley"))) return "kraft_self_adhesive";
	if (raw && (raw.includes("cassette") || raw.includes("kasseta"))) return "metal_cassette";
	if (raw && raw.includes("kraft")) return "kraft_heat_sealed";
	return "laminated_heat_sealed";
}

function resolveCycleMode(raw?: string): string {
	const valid = ["B", "S", "N", "dry_heat_180", "dry_heat_160", "plasma_vh2o2", "ethylene_oxide"];
	if (raw && valid.includes(raw)) return raw;
	if (raw && (raw.includes("134") || raw.includes("B"))) return "B";
	if (raw && raw.includes("S")) return "S";
	if (raw && raw.includes("N")) return "N";
	return "B";
}

export async function saveShiftAutoclaveRecords(
	tx: TenantDb,
	organizationId: string,
	body: Record<string, unknown>,
	operatorId: string | null,
	dateStr: string,
	onDeductionWarning?: (msg: string) => void,
): Promise<number> {
	const rawAutoclaveRecords =
		body.autoclaveCycles ??
		body.sterilizationRecords ??
		body.form257Records ??
		body.form257 ??
		[];
	const autoclaveRecords = Array.isArray(rawAutoclaveRecords)
		? rawAutoclaveRecords.filter(isPlainRecord)
		: [];
	if (autoclaveRecords.length === 0) return 0;

	const dateCompact = dateStr.replace(/-/g, "");
	const prepared = autoclaveRecords.map((f, idx: number) => {
		const sensors = toPlainRecordOrNull(f.sensors);
		const rawTemp = f.targetTemperatureC ?? f.actualTemperatureCelsius ?? sensors?.actualTemperatureCelsius ?? "134.4";
		const rawPressure = f.targetPressureBar ?? f.actualPressureBar ?? sensors?.actualPressureBar ?? "2.15";
		const rawDuration = f.exposureTimeMinutes ?? f.actualExposureMinutes ?? sensors?.actualExposureMinutes ?? 5;
		const tempNum = parseStrictFiniteNumber(rawTemp);
		const pressNum = parseStrictFiniteNumber(rawPressure);
		const durNum = parseStrictFiniteNumber(rawDuration);
		const safeDuration = durNum ?? 5;
		const passedIndicator = f.chemicalIndicator5Verified != null ? Boolean(f.chemicalIndicator5Verified) : true;
		const bioTestResult = typeof f.biologicalTestResult === "string" ? f.biologicalTestResult : undefined;
		const evaluation = evaluateAutoclaveCycle({
			temperatureCelsius: tempNum ?? 0,
			pressureBar: pressNum,
			durationMin: safeDuration,
			passedIndicator,
			...(bioTestResult !== undefined ? { biologicalTestResult: bioTestResult } : {}),
		});
		const cycleNum = Number.isFinite(Number(f.cycleNumber)) && Number(f.cycleNumber) > 0 ? Number(f.cycleNumber) : idx + 1;
		const barcode =
			typeof f.pouchBatchNumber === "string" && f.pouchBatchNumber.trim().length > 0
				? f.pouchBatchNumber.trim()
				: `DNT-STER-${dateCompact}-${cycleNum}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
		const packagingType = resolvePackagingType(typeof f.packagingType === "string" ? f.packagingType : undefined);
		const rawCount = f.packagedItemsCount ?? f.count ?? body.packagedItemsCount;
		const numericCount = Number(rawCount);
		const packsCount = Number.isFinite(numericCount) && numericCount > 0 ? numericCount : 1;

		return {
			cycleNum,
			barcode,
			packagingType,
			packsCount,
			insertRow: {
				organizationId,
				deviceName: String(f.sterilizerBrandModel || f.deviceName || "Автоклав класс B"),
				autoclaveId: String(f.sterilizerEquipmentId || f.sterilizerId || f.autoclaveId || "АК-01"),
				cycleNumber: cycleNum,
				itemsDescription: String(
					f.itemsDescriptionRu ||
					f.itemsDescription ||
					(f.packagedItemsCount
						? `Стоматологический инструментарий (${f.packagedItemsCount} упак.)`
						: "Стоматологический инструментарий смены"),
				),
				packagingType,
				cycleMode: resolveCycleMode(typeof (f.sterilizationProgram || f.cycleMode) === "string" ? String(f.sterilizationProgram || f.cycleMode) : undefined),
				temperatureCelsius: tempNum !== null ? String(tempNum) : "0",
				pressureBar: pressNum !== null ? String(pressNum) : null,
				durationMin: safeDuration,
				indicatorType: "class5_integrating",
				passedIndicator,
				status: evaluation.status,
				barcode,
				operatorId,
			},
		};
	});

	await tx.insert(sterilizationLogs).values(prepared.map((p) => p.insertRow));

	for (const p of prepared) {
		const deduction = await executeSterilizationConsumablesDeduction({
			organizationId,
			userId: operatorId,
			count: p.packsCount,
			packagingType: p.packagingType,
			indicatorType: "class5_integrating",
			cycleNumber: p.cycleNum,
			barcode: p.barcode,
		}, tx);
		if (!deduction.success) {
			onDeductionWarning?.(`Не удалось списать расходники автоклава для цикла №${p.cycleNum} (${p.barcode})`);
		}
	}

	return prepared.length;
}
