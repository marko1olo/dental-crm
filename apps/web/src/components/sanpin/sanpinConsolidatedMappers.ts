import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import type {
	ChamberPointEvaluation,
	Form257Record,
	PsoChemicalTestId,
	PsoJournalRecord,
	SterilizerEquipmentRecord,
} from "@dental/shared";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
import type { FetchSanpinContext } from "./sanpinConsolidatedFetcher.js";

export interface RawPsoRecordDto {
	readonly id?: string | null | undefined;
	readonly timestamp?: string | null | undefined;
	readonly createdAt?: string | null | undefined;
	readonly instrumentName?: string | null | undefined;
	readonly batchItemCount?: number | string | null | undefined;
	readonly testedSampleCount?: number | string | null | undefined;
	readonly testType?: string | null | undefined;
	readonly isAzopyramNegative?: boolean | null | undefined;
	readonly isPhenolphthaleinNegative?: boolean | null | undefined;
	readonly isBatchApproved?: boolean | null | undefined;
	readonly detergentBrand?: string | null | undefined;
	readonly rejectionReason?: string | null | undefined;
	readonly operatorName?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

export interface RawSterilizerEquipmentDto {
	readonly id: string;
	readonly name?: string | null | undefined;
	readonly brandModel?: string | null | undefined;
	readonly serialNumber?: string | null | undefined;
	readonly inventoryNumber?: string | null | undefined;
	readonly deviceType?: string | null | undefined;
	readonly deviceClass?: string | null | undefined;
	readonly chamberVolumeLiters?: number | string | null | undefined;
	readonly locationRoom?: string | null | undefined;
	readonly verificationExpiryDate?: string | null | undefined;
	readonly lastMaintenanceDate?: string | null | undefined;
	readonly nextMaintenanceDate?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly notes?: string | null | undefined;
}

export interface RawSterilizationCycleDto {
	readonly id?: string | null | undefined;
	readonly timestamp?: string | null | undefined;
	readonly createdAt?: string | null | undefined;
	readonly cycleNumber?: number | string | null | undefined;
	readonly autoclaveId?: string | null | undefined;
	readonly deviceName?: string | null | undefined;
	readonly cycleMode?: string | null | undefined;
	readonly temperatureCelsius?: number | string | null | undefined;
	readonly pressureBar?: number | string | null | undefined;
	readonly durationMin?: number | string | null | undefined;
	readonly itemsDescription?: string | null | undefined;
	readonly packagingType?: string | null | undefined;
	readonly indicatorType?: string | null | undefined;
	readonly passedIndicator?: boolean | null | undefined;
	readonly status?: string | null | undefined;
	readonly rejectionReason?: string | null | undefined;
	readonly operatorName?: string | null | undefined;
	readonly barcode?: string | null | undefined;
}

function normalizePsoTestType(val: string | null | undefined): PsoChemicalTestId {
	if (val === "azopyram" || val === "phenolphthalein" || val === "sudan_iii") {
		return val;
	}
	return "both_standard";
}

function resolveMapperTimezone(
	ctx: FetchSanpinContext,
	explicitTimezone?: string | null,
): string {
	const candidate = (
		explicitTimezone ||
		ctx.appLogic?.clinicTimezone ||
		ctx.appLogic?.clinic?.timezone ||
		ctx.appLogic?.dashboard?.clinicSettings?.profile?.timezone ||
		""
	).trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

function parsePositiveNumberOrNull(raw: number | string | null | undefined): number | null {
	const parsed = parseStrictFiniteNumber(raw);
	return parsed !== null && parsed > 0 ? parsed : null;
}

function parseNonNegativeNumberOrNull(raw: number | string | null | undefined): number | null {
	const parsed = parseStrictFiniteNumber(raw);
	return parsed !== null && parsed >= 0 ? parsed : null;
}

export function mapRawPsoRecords(
	rawPso: readonly RawPsoRecordDto[],
	ctx: FetchSanpinContext,
): PsoJournalRecord[] {
	return rawPso.map((item: RawPsoRecordDto, idx: number) => {
		const isAzopyramNegative = item.isAzopyramNegative === true;
		const isPhenolphthaleinNegative = item.isPhenolphthaleinNegative === true;
		const isBatchApproved = item.isBatchApproved === true;
		const batchCount = parsePositiveNumberOrNull(item.batchItemCount);
		const sampleCount = parsePositiveNumberOrNull(item.testedSampleCount);
		return {
			id: item.id || `PSO-${idx + 1}`,
			timestamp: item.timestamp || item.createdAt || "",
			instrumentName: item.instrumentName?.trim() || item.notes?.trim() || "",
			categoryId: "therapeutic_kit",
			batchItemCount: batchCount ?? 0,
			testedSampleCount: sampleCount ?? 0,
			testType: normalizePsoTestType(item.testType),
			isAzopyramNegative,
			isPhenolphthaleinNegative,
			isSudanNegative: false,
			detergentBrand: item.detergentBrand?.trim() || "",
			isBatchApproved,
			...(item.rejectionReason?.trim() ? { rejectionReason: item.rejectionReason.trim() } : {}),
			operatorStaffFullName:
				item.operatorName?.trim() ||
				ctx.appLogic?.activeDoctor?.fullName?.trim() ||
				ctx.appLogic?.activeDoctor?.name?.trim() ||
				"",
			operatorStaffPosition: "",
			electronicStampVerified: false,
			...(item.notes?.trim() ? { notes: item.notes.trim() } : {}),
		};
	});
}

export function mapRawSterilizersAndCycles(
	rawSterilizers: readonly RawSterilizerEquipmentDto[],
	rawSterilization: readonly RawSterilizationCycleDto[],
	ctx: FetchSanpinContext,
	explicitTimezone?: string | null,
): { sterilizerEquipments: SterilizerEquipmentRecord[]; form257Records: Form257Record[] } {
	const resolvedTz = resolveMapperTimezone(ctx, explicitTimezone);
	const sterilizerEquipments: SterilizerEquipmentRecord[] = rawSterilizers.map((eq: RawSterilizerEquipmentDto) => {
		const chamberVolumeLiters = parsePositiveNumberOrNull(eq.chamberVolumeLiters);
		return {
			id: eq.id,
			name: eq.name?.trim() || eq.brandModel?.trim() || "",
			brandModel: eq.brandModel?.trim() || "",
			serialNumber: eq.serialNumber?.trim() || "",
			inventoryNumber: eq.inventoryNumber ?? null,
			deviceType: eq.deviceType?.trim() || "",
			deviceClass: eq.deviceClass ?? null,
			...(chamberVolumeLiters !== null ? { chamberVolumeLiters } : {}),
			locationRoom: eq.locationRoom ?? null,
			verificationExpiryDate: eq.verificationExpiryDate ?? null,
			lastMaintenanceDate: eq.lastMaintenanceDate ?? null,
			nextMaintenanceDate: eq.nextMaintenanceDate ?? null,
			status: eq.status ?? null,
			notes: eq.notes ?? null,
		};
	});

	const form257Records: Form257Record[] = rawSterilization.map((item: RawSterilizationCycleDto, idx: number) => {
		const eq = sterilizerEquipments.find((e) => e.id === item.autoclaveId);
		const isPassed =
			item.passedIndicator === true ||
			(item.passedIndicator !== false &&
				(item.status === "completed" || item.status === "passed" || item.status === "sterile_passed"));
		const isFailed =
			item.passedIndicator === false ||
			item.status === "failed" ||
			item.status === "rejected_defect" ||
			item.status === "rejected";
		const pointStatus: ChamberPointEvaluation["status"] = isPassed ? "passed" : isFailed ? "failed" : "untested";
		const indicatorTradeName = item.indicatorType?.trim() || "";
		const chamberPoints: ChamberPointEvaluation[] = [
			{ pointIndex: 1, code: "KT-1", nameRu: "Верхний левый угол", indicatorId: "", indicatorTradeNameRu: indicatorTradeName, status: pointStatus, initialColorRu: "", actualColorRu: "" },
			{ pointIndex: 2, code: "KT-2", nameRu: "Верхний правый угол", indicatorId: "", indicatorTradeNameRu: indicatorTradeName, status: pointStatus, initialColorRu: "", actualColorRu: "" },
			{ pointIndex: 3, code: "KT-3", nameRu: "Центр камеры", indicatorId: "", indicatorTradeNameRu: indicatorTradeName, status: pointStatus, initialColorRu: "", actualColorRu: "" },
			{ pointIndex: 4, code: "KT-4", nameRu: "Нижний левый угол", indicatorId: "", indicatorTradeNameRu: indicatorTradeName, status: pointStatus, initialColorRu: "", actualColorRu: "" },
			{ pointIndex: 5, code: "KT-5", nameRu: "Точка стока конденсата", indicatorId: "", indicatorTradeNameRu: indicatorTradeName, status: pointStatus, initialColorRu: "", actualColorRu: "" },
		];
		const cycleNum = parsePositiveNumberOrNull(item.cycleNumber);
		const actualTemp = parseNonNegativeNumberOrNull(item.temperatureCelsius);
		const actualPressure = parseNonNegativeNumberOrNull(item.pressureBar);
		const actualDuration = parseNonNegativeNumberOrNull(item.durationMin);
		const cycleDate = item.timestamp ? getClinicTodayYmd(resolvedTz, item.timestamp) : "";
		const headNurseSignature = ctx.appLogic?.clinic?.headNurse?.trim() || undefined;

		const rejectionReason = !isPassed ? (item.rejectionReason?.trim() || undefined) : undefined;
		return {
			id: item.id || `F257-${idx + 1}`,
			date: cycleDate,
			cycleNumber: cycleNum ?? (idx + 1),
			sterilizerId: item.autoclaveId || eq?.id || "",
			sterilizerCode: item.deviceName?.trim() || eq?.brandModel || "",
			sterilizerBrandModel: eq?.brandModel || item.deviceName?.trim() || "",
			sterilizerSerialNumber: eq?.serialNumber || "",
			regimeId: item.cycleMode === "prion" ? "steam_134_20min" : "steam_134_5min",
			regimeNameRu: item.cycleMode === "prion" ? "134°C Прион (20 мин)" : "134°C Универсальный (5 мин)",
			targetTemperatureCelsius: 134,
			targetPressureBar: 2.1,
			targetExposureMinutes: item.cycleMode === "prion" ? 20 : 5,
			actualTemperatureCelsius: actualTemp ?? 0,
			actualPressureBar: actualPressure ?? 0,
			actualExposureMinutes: actualDuration ?? 0,
			itemsDescriptionRu: item.itemsDescription?.trim() || "",
			packsCount: 0,
			packagingType: item.packagingType?.trim() || "",
			packagingNameRu: item.packagingType?.trim() || "",
			shelfLifeDays: 0,
			chamberPoints,
			areAllPointsPassed: isPassed,
			chemicalIndicatorNameRu: indicatorTradeName,
			isCyclePassed: isPassed,
			...(rejectionReason ? { rejectionReason } : {}),
			status: isPassed ? "sterile_passed" : isFailed ? "rejected_defect" : "quarantine",
			operatorStaffFullName: item.operatorName?.trim() || ctx.appLogic?.activeDoctor?.fullName?.trim() || "",
			operatorStaffPosition: "",
			...(headNurseSignature ? { headNurseSignatureFullName: headNurseSignature } : {}),
			isHeadNurseVerified: Boolean(headNurseSignature),
			...(item.createdAt ? { verificationTimestamp: item.createdAt } : {}),
			digitalStampHash: item.barcode || item.id ? `STAMP-${item.barcode || item.id?.slice(0, 8)}` : "",
			createdAt: item.createdAt || "",
		};
	});

	return { sterilizerEquipments, form257Records };
}
