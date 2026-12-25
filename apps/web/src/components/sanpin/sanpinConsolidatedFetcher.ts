import type { ConsolidatedSanpinJournalData } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { fetchSterilizationCyclesApi } from "../../services/sanpinApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { fetchSterilizerEquipmentsApi } from "./sterilizerEquipment/sterilizerEquipmentFormApi.js";
import {
	mapRawPsoRecords,
	mapRawSterilizersAndCycles,
	type RawPsoRecordDto,
	type RawSterilizerEquipmentDto,
	type RawSterilizationCycleDto,
} from "./sanpinConsolidatedMappers.js";
import {
	mapRawBactericidalData,
	mapRawCleaningAndTemp,
	type RawBactericidalEquipmentDto,
	type RawBactericidalLogDto,
	type RawGeneralCleaningDto,
	type RawTemperatureLogDto,
} from "./sanpinConsolidatedSecondaryMappers.js";

export interface SanpinAppLogicDoctorContext {
	readonly fullName?: string | null | undefined;
	readonly name?: string | null | undefined;
}

export interface SanpinAppLogicClinicContext {
	readonly clinicName?: string | null | undefined;
	readonly legalEntityName?: string | null | undefined;
	readonly ogrn?: string | null | undefined;
	readonly inn?: string | null | undefined;
	readonly address?: string | null | undefined;
	readonly licenseNumber?: string | null | undefined;
	readonly chiefDoctor?: string | null | undefined;
	readonly headNurse?: string | null | undefined;
	readonly timezone?: string | null | undefined;
}

export interface SanpinAppLogicContext {
	readonly activeDoctor?: SanpinAppLogicDoctorContext | null | undefined;
	readonly clinicName?: string | null | undefined;
	readonly clinic?: SanpinAppLogicClinicContext | null | undefined;
	readonly clinicInfo?: {
		readonly name?: string | null | undefined;
		readonly address?: string | null | undefined;
	} | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly dashboard?: {
		readonly clinicSettings?: {
			readonly profile?: {
				readonly timezone?: string | null | undefined;
			} | null | undefined;
		} | null | undefined;
	} | null | undefined;
}

export interface SanpinAuthContext {
	denteClinicalReadHeaders: (extra?: Record<string, string>) => Record<string, string>;
	denteClinicalMutationHeaders?: (extra?: Record<string, string>) => Record<string, string>;
}

export interface FetchSanpinContext {
	readonly auth?: SanpinAuthContext | null | undefined;
	readonly appLogic?: SanpinAppLogicContext | null | undefined;
}

export interface SanpinRegisterSummary {
	readonly date?: string | undefined;
	readonly pso?: {
		readonly totalToday: number;
		readonly approvedToday: number;
	} | undefined;
	readonly sterilization?: {
		readonly totalCyclesToday: number;
		readonly passedToday: number;
		readonly activeDevices?: number | undefined;
		readonly fleet?: {
			readonly totalEquipments: number;
			readonly activeEquipments: number;
			readonly inMaintenance: number;
			readonly decommissioned: number;
			readonly verificationExpired: number;
		} | undefined;
	} | undefined;
	readonly bactericidal?: {
		readonly totalEquipments: number;
		readonly warningLamps: number;
		readonly expiredLamps: number;
	} | undefined;
	readonly wasteMonth?: readonly {
		readonly wasteClass: string;
		readonly totalKg: number;
		readonly totalPackages: number;
	}[] | undefined;
	readonly waste?: {
		readonly totalKgToday?: number | string | undefined;
	} | undefined;
	readonly temperature?: {
		readonly totalChecksToday: number;
		readonly deviationsToday: number;
	} | undefined;
	readonly biohazard?: {
		readonly totalIncidents: number;
		readonly criticalArvPending: number;
	} | undefined;
}

function isRawPsoRecordDto(item: unknown): item is RawPsoRecordDto {
	return typeof item === "object" && item !== null;
}

function isRawSterilizationCycleDto(item: unknown): item is RawSterilizationCycleDto {
	return typeof item === "object" && item !== null;
}

function isRawSterilizerEquipmentDto(item: unknown): item is RawSterilizerEquipmentDto {
	return typeof item === "object" && item !== null && "id" in item && typeof item.id === "string";
}

function isRawBactericidalLogDto(item: unknown): item is RawBactericidalLogDto {
	return typeof item === "object" && item !== null;
}

function isRawBactericidalEquipmentDto(item: unknown): item is RawBactericidalEquipmentDto {
	return typeof item === "object" && item !== null && "id" in item && typeof item.id === "string";
}

function isRawGeneralCleaningDto(item: unknown): item is RawGeneralCleaningDto {
	return typeof item === "object" && item !== null;
}

function isRawTemperatureLogDto(item: unknown): item is RawTemperatureLogDto {
	return typeof item === "object" && item !== null;
}

export function resolveSanpinContextTimezone(ctx: FetchSanpinContext): string {
	const candidate = (
		ctx.appLogic?.clinicTimezone ||
		ctx.appLogic?.clinic?.timezone ||
		ctx.appLogic?.dashboard?.clinicSettings?.profile?.timezone ||
		""
	).trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

async function extractJsonList<T>(
	res: PromiseSettledResult<Response>,
	guard: (item: unknown) => item is T,
	endpoint: string,
): Promise<T[]> {
	if (res.status === "rejected") {
		clientLogger.warn("Сбой сети при загрузке журнала СанПиН", res.reason, {
			module: "sanpinConsolidatedFetcher",
			endpoint,
		});
		return [];
	}
	if (!res.value.ok) {
		clientLogger.warn("Сервер вернул ошибку при загрузке журнала СанПиН", {
			module: "sanpinConsolidatedFetcher",
			endpoint,
			status: res.value.status,
		});
		return [];
	}
	try {
		const data: unknown = await res.value.json();
		if (Array.isArray(data)) {
			return data.filter(guard);
		}
		clientLogger.warn("Неожиданный формат списка СанПиН (ожидался массив)", {
			module: "sanpinConsolidatedFetcher",
			endpoint,
		});
		return [];
	} catch (err) {
		clientLogger.warn("Ошибка разбора JSON списка СанПиН", err, {
			module: "sanpinConsolidatedFetcher",
			endpoint,
		});
		return [];
	}
}

export async function fetchLiveConsolidatedSanpinData(ctx: FetchSanpinContext): Promise<ConsolidatedSanpinJournalData> {
	const headers: Record<string, string> = ctx.auth
		? ctx.auth.denteClinicalReadHeaders()
		: { "Content-Type": "application/json" };

	const [
		psoRes,
		sterilizationRes,
		sterilizersRes,
		bacLogsRes,
		bacEquipRes,
		cleaningRes,
		tempLogsRes,
	] = await Promise.allSettled([
		fetch("/api/registers/pso", { headers }),
		fetchSterilizationCyclesApi(undefined, { headers }),
		fetchSterilizerEquipmentsApi({ headers }),
		fetch("/api/registers/bactericidal/logs", { headers }),
		fetch("/api/registers/bactericidal/equipments", { headers }),
		fetch("/api/registers/cleaning", { headers }),
		fetch("/api/registers/temperature-humidity/logs", { headers }),
	]);

	const rawPso = await extractJsonList(psoRes, isRawPsoRecordDto, "/api/registers/pso");
	if (sterilizationRes.status === "rejected") {
		clientLogger.warn("Сбой загрузки циклов стерилизации для сводного отчёта", sterilizationRes.reason, {
			module: "sanpinConsolidatedFetcher",
			endpoint: "/api/sanpin/sterilization",
		});
	}
	const rawSterilization: RawSterilizationCycleDto[] =
		sterilizationRes.status === "fulfilled"
			? sterilizationRes.value.filter(isRawSterilizationCycleDto)
			: [];
	if (sterilizersRes.status === "rejected") {
		clientLogger.warn("Сбой загрузки парка автоклавов для сводного отчёта", sterilizersRes.reason, {
			module: "sanpinConsolidatedFetcher",
			endpoint: "/api/sanpin/sterilization/equipments",
		});
	}
	const rawSterilizers: RawSterilizerEquipmentDto[] =
		sterilizersRes.status === "fulfilled"
			? sterilizersRes.value.filter(isRawSterilizerEquipmentDto)
			: [];
	const rawBacLogs = await extractJsonList(bacLogsRes, isRawBactericidalLogDto, "/api/registers/bactericidal/logs");
	const rawBacEquip = await extractJsonList(bacEquipRes, isRawBactericidalEquipmentDto, "/api/registers/bactericidal/equipments");
	const rawCleaning = await extractJsonList(cleaningRes, isRawGeneralCleaningDto, "/api/registers/cleaning");
	const rawTempLogs = await extractJsonList(tempLogsRes, isRawTemperatureLogDto, "/api/registers/temperature-humidity/logs");

	const resolvedTz = resolveSanpinContextTimezone(ctx);
	const psoRecords = mapRawPsoRecords(rawPso, ctx);
	const { sterilizerEquipments, form257Records } = mapRawSterilizersAndCycles(rawSterilizers, rawSterilization, ctx, resolvedTz);
	const { bactericidalEquipments, bactericidalSessions } = mapRawBactericidalData(rawBacEquip, rawBacLogs, ctx);
	const { generalCleanings, temperatureLogs } = mapRawCleaningAndTemp(rawCleaning, rawTempLogs);

	const now = new Date();
	const wall = getClinicWallClockParts(now, resolvedTz);
	const monthStart = `01.${String(wall.month).padStart(2, "0")}.${wall.year}`;
	const todayRu = formatInClinicTz(now, resolvedTz, "DD.MM.YYYY");
	const periodLabelRu = `за период с ${monthStart} по ${todayRu}`;

	return {
		clinicInfo: {
			name: ctx.appLogic?.clinicName || ctx.appLogic?.clinic?.clinicName || ctx.appLogic?.clinicInfo?.name || "",
			ogrn: ctx.appLogic?.clinic?.ogrn || "",
			inn: ctx.appLogic?.clinic?.inn || "",
			address: ctx.appLogic?.clinic?.address || ctx.appLogic?.clinicInfo?.address || "",
			chiefDoctor: ctx.appLogic?.clinic?.chiefDoctor?.trim() || "",
			headNurse: ctx.appLogic?.clinic?.headNurse?.trim() || "",
			licenseNumber: ctx.appLogic?.clinic?.licenseNumber || "",
			volumeNumber: 1,
		},
		periodLabelRu,
		psoRecords,
		form257Records,
		sterilizerEquipments,
		bactericidalSessions,
		bactericidalEquipments,
		generalCleanings,
		temperatureLogs,
	};
}
