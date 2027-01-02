/**
 * apps/api/src/routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.ts
 * Сохранение циклов автоклавирования при закрытии смены.
 * Мандат 8b: строго <= 120 строк.
 */

import crypto from "node:crypto";
import {
	computePackagingExpirationDate,
	parseStrictFiniteNumber,
	STERILIZATION_PACKAGING_TYPES,
	type SterilizationPackagingType,
} from "@dental/shared";
import type { TenantDb } from "../../../db/rls.js";
import { sterilizationLogs } from "../../../db/schema.js";
import { isPlainRecord, toPlainRecordOrNull } from "../../../lib/safeHttpJson.js";
import {
	AutoclaveNotFoundError,
	evaluateAutoclaveCycle,
	isAutoclaveOwnedByOrganization,
} from "../sterilizationModules/sterilizationCycleEngine.js";
import { executeSterilizationConsumablesDeduction } from "../sterilizationModules/sterilizationStockDeduction.js";

function isValidPackagingTypeKey(raw: string): raw is SterilizationPackagingType {
	return Object.hasOwn(STERILIZATION_PACKAGING_TYPES, raw);
}

function resolvePackagingType(raw?: string): SterilizationPackagingType | null {
	if (!raw) return null;
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed) return null;
	if (isValidPackagingTypeKey(trimmed)) return trimmed;
	if (trimmed.includes("laminat") || trimmed.includes("kombin")) return "laminated_heat_sealed";
	if (trimmed.includes("adhesive") || trimmed.includes("samokley")) return "kraft_self_adhesive";
	if (trimmed.includes("cassette") || trimmed.includes("kasset")) return "metal_cassette";
	if (trimmed === "kraft_pouch" || trimmed === "kraft_bag") return "kraft_heat_sealed";
	return null;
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

	const now = new Date();
	const dateCompact = dateStr.replace(/-/g, "");
	const prepared = autoclaveRecords.map((f, idx: number) => {
		const sensors = toPlainRecordOrNull(f.sensors);
		const rawTemp = f.targetTemperatureC ?? f.actualTemperatureCelsius ?? sensors?.actualTemperatureCelsius;
		const rawPressure = f.targetPressureBar ?? f.actualPressureBar ?? sensors?.actualPressureBar;
		const rawDuration = f.exposureTimeMinutes ?? f.actualExposureMinutes ?? sensors?.actualExposureMinutes;
		const tempNum = parseStrictFiniteNumber(rawTemp);
		const pressNum = parseStrictFiniteNumber(rawPressure);
		const durNum = parseStrictFiniteNumber(rawDuration);
		const hasExplicitIndicator =
			typeof f.chemicalIndicator5Verified === "boolean" || typeof f.passedIndicator === "boolean";
		const passedIndicator = hasExplicitIndicator
			? f.chemicalIndicator5Verified !== false && f.passedIndicator !== false
			: false;
		const bioTestResult = typeof f.biologicalTestResult === "string" ? f.biologicalTestResult : undefined;
		const hasCompleteTelemetry =
			tempNum !== null && pressNum !== null && durNum !== null && hasExplicitIndicator;
		const cycleStatus: "draft" | "passed" | "failed" = hasCompleteTelemetry
			? evaluateAutoclaveCycle({
					temperatureCelsius: tempNum,
					pressureBar: pressNum,
					durationMin: durNum,
					passedIndicator,
					...(bioTestResult !== undefined ? { biologicalTestResult: bioTestResult } : {}),
				}).status
			: hasExplicitIndicator && !passedIndicator
				? "failed"
				: "draft";
		const cycleNum = Number.isFinite(Number(f.cycleNumber)) && Number(f.cycleNumber) > 0 ? Number(f.cycleNumber) : idx + 1;
		const barcode =
			typeof f.pouchBatchNumber === "string" && f.pouchBatchNumber.trim().length > 0
				? f.pouchBatchNumber.trim()
				: `DNT-STER-${dateCompact}-${cycleNum}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
		const rawPackaging = typeof f.packagingType === "string" && f.packagingType.trim().length > 0 ? f.packagingType.trim() : undefined;
		const packagingType = rawPackaging ? resolvePackagingType(rawPackaging) : null;
		const rawCount = f.packagedItemsCount ?? f.count ?? body.packagedItemsCount;
		const parsedCount = parseStrictFiniteNumber(rawCount);
		const packsCount = parsedCount !== null && Number.isInteger(parsedCount) && parsedCount > 0 ? parsedCount : 0;
		const explicitAutoclaveId =
			String(f.sterilizerEquipmentId || f.sterilizerId || f.autoclaveId || "").trim() || null;
		const expiresAt =
			cycleStatus === "passed" && packagingType
				? computePackagingExpirationDate(packagingType, now)
				: null;

		return {
			cycleNum,
			barcode,
			packagingType,
			packsCount,
			explicitAutoclaveId,
			insertRow: {
				organizationId,
				deviceName: String(f.sterilizerBrandModel || f.deviceName || "Паровой автоклав"),
				autoclaveId: explicitAutoclaveId,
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
				temperatureCelsius: tempNum !== null ? String(tempNum) : null,
				pressureBar: pressNum !== null ? String(pressNum) : null,
				durationMin: durNum !== null ? Math.round(durNum) : null,
				indicatorType: "class5_integrating",
				passedIndicator,
				status: cycleStatus,
				barcode,
				expiresAt,
				operatorId,
				timestamp: now,
			},
		};
	});

	const uniqueAutoclaveIds = Array.from(
		new Set(prepared.map((p) => p.explicitAutoclaveId).filter((id): id is string => id !== null)),
	);
	for (const aid of uniqueAutoclaveIds) {
		const isOwned = await isAutoclaveOwnedByOrganization(tx, organizationId, aid);
		if (!isOwned) {
			throw new AutoclaveNotFoundError(aid);
		}
	}

	await tx.insert(sterilizationLogs).values(prepared.map((p) => p.insertRow));

	for (const p of prepared) {
		if (p.packsCount <= 0 || !p.packagingType) {
			continue;
		}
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
