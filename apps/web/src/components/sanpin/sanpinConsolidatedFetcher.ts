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

export interface ConsolidatedSanpinSectionError {
	readonly sectionKey: string;
	readonly sectionTitleRu: string;
	readonly endpoint: string;
	readonly reason: string;
}

export interface ConsolidatedSanpinFetchResult {
	readonly data: ConsolidatedSanpinJournalData;
	readonly failedSections: readonly ConsolidatedSanpinSectionError[];
}

interface ExtractedJsonListResult<T> {
	readonly items: T[];
	readonly error?: ConsolidatedSanpinSectionError | undefined;
}

async function extractJsonList<T>(
	res: PromiseSettledResult<Response>,
	guard: (item: unknown) => item is T,
	sectionKey: string,
	sectionTitleRu: string,
	endpoint: string,
): Promise<ExtractedJsonListResult<T>> {
	if (res.status === "rejected") {
		clientLogger.warn("Сбой сети при загрузке журнала СанПиН", res.reason, {
			module: "sanpinConsolidatedFetcher",
			endpoint,
		});
		return {
			items: [],
			error: {
				sectionKey,
				sectionTitleRu,
				endpoint,
				reason: res.reason instanceof Error ? res.reason.message : "network_error",
			},
		};
	}
	if (!res.value.ok) {
		clientLogger.warn("Сервер вернул ошибку при загрузке журнала СанПиН", {
			module: "sanpinConsolidatedFetcher",
			endpoint,
			status: res.value.status,
		});
		return {
			items: [],
			error: {
				sectionKey,
				sectionTitleRu,
				endpoint,
				reason: `http_${res.value.status}`,
			},
		};
	}
	try {
		const data: unknown = await res.value.json();
		if (Array.isArray(data)) {
			return { items: data.filter(guard) };
		}
		clientLogger.warn("Неожиданный формат списка СанПиН (ожидался массив)", {
			module: "sanpinConsolidatedFetcher",
			endpoint,
		});
		return {
			items: [],
			error: {
				sectionKey,
				sectionTitleRu,
				endpoint,
				reason: "invalid_payload_format",
			},
		};
	} catch (err) {
		clientLogger.warn("Ошибка разбора JSON списка СанПиН", err, {
			module: "sanpinConsolidatedFetcher",
			endpoint,
		});
		return {
			items: [],
			error: {
				sectionKey,
				sectionTitleRu,
				endpoint,
				reason: "invalid_json",
			},
		};
	}
}

export async function fetchLiveConsolidatedSanpinDataWithReport(
	ctx: FetchSanpinContext,
): Promise<ConsolidatedSanpinFetchResult> {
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

	const failedSections: ConsolidatedSanpinSectionError[] = [];

	const psoExtracted = await extractJsonList(
		psoRes,
		isRawPsoRecordDto,
		"pso",
		"Журнал предстерилизационной очистки",
		"/api/registers/pso",
	);
	if (psoExtracted.error) failedSections.push(psoExtracted.error);
	const rawPso = psoExtracted.items;

	if (sterilizationRes.status === "rejected") {
		clientLogger.warn("Сбой загрузки циклов стерилизации для сводного отчёта", sterilizationRes.reason, {
			module: "sanpinConsolidatedFetcher",
			endpoint: "/api/sanpin/sterilization",
		});
		failedSections.push({
			sectionKey: "sterilization_cycles",
			sectionTitleRu: "Журнал автоклавирования",
			endpoint: "/api/sanpin/sterilization",
			reason:
				sterilizationRes.reason instanceof Error
					? sterilizationRes.reason.message
					: "fetch_failed",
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
		failedSections.push({
			sectionKey: "sterilizer_equipments",
			sectionTitleRu: "Реестр стерилизаторов",
			endpoint: "/api/sanpin/sterilization/equipments",
			reason:
				sterilizersRes.reason instanceof Error
					? sterilizersRes.reason.message
					: "fetch_failed",
		});
	}
	const rawSterilizers: RawSterilizerEquipmentDto[] =
		sterilizersRes.status === "fulfilled"
			? sterilizersRes.value.filter(isRawSterilizerEquipmentDto)
			: [];

	const bacLogsExtracted = await extractJsonList(
		bacLogsRes,
		isRawBactericidalLogDto,
		"bactericidal_logs",
		"Журнал обеззараживания воздуха",
		"/api/registers/bactericidal/logs",
	);
	if (bacLogsExtracted.error) failedSections.push(bacLogsExtracted.error);
	const rawBacLogs = bacLogsExtracted.items;

	const bacEquipExtracted = await extractJsonList(
		bacEquipRes,
		isRawBactericidalEquipmentDto,
		"bactericidal_equipments",
		"Реестр облучателей",
		"/api/registers/bactericidal/equipments",
	);
	if (bacEquipExtracted.error) failedSections.push(bacEquipExtracted.error);
	const rawBacEquip = bacEquipExtracted.items;

	const cleaningExtracted = await extractJsonList(
		cleaningRes,
		isRawGeneralCleaningDto,
		"cleaning",
		"Журнал генеральных уборок",
		"/api/registers/cleaning",
	);
	if (cleaningExtracted.error) failedSections.push(cleaningExtracted.error);
	const rawCleaning = cleaningExtracted.items;

	const tempLogsExtracted = await extractJsonList(
		tempLogsRes,
		isRawTemperatureLogDto,
		"temperature_humidity",
		"Журнал микроклимата",
		"/api/registers/temperature-humidity/logs",
	);
	if (tempLogsExtracted.error) failedSections.push(tempLogsExtracted.error);
	const rawTempLogs = tempLogsExtracted.items;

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
		data: {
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
		},
		failedSections,
	};
}

export async function fetchLiveConsolidatedSanpinData(ctx: FetchSanpinContext): Promise<ConsolidatedSanpinJournalData> {
	const { data } = await fetchLiveConsolidatedSanpinDataWithReport(ctx);
	return data;
}
