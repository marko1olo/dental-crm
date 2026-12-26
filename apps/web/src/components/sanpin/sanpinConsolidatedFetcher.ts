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
	mapRawSterilizersAndCycles,
	type RawSterilizerEquipmentDto,
	type RawSterilizationCycleDto,
} from "./sanpinConsolidatedMappers.js";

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
}

function isRawSterilizationCycleDto(item: unknown): item is RawSterilizationCycleDto {
	return typeof item === "object" && item !== null;
}

function isRawSterilizerEquipmentDto(item: unknown): item is RawSterilizerEquipmentDto {
	return typeof item === "object" && item !== null && "id" in item && typeof item.id === "string";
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

export async function fetchLiveConsolidatedSanpinDataWithReport(
	ctx: FetchSanpinContext,
): Promise<ConsolidatedSanpinFetchResult> {
	const headers: Record<string, string> = ctx.auth
		? ctx.auth.denteClinicalReadHeaders()
		: { "Content-Type": "application/json" };

	const [sterilizationRes, sterilizersRes] = await Promise.allSettled([
		fetchSterilizationCyclesApi(undefined, { headers }),
		fetchSterilizerEquipmentsApi({ headers }),
	]);

	const failedSections: ConsolidatedSanpinSectionError[] = [];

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
			sectionTitleRu: "Оборудование стерилизации",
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

	const resolvedTz = resolveSanpinContextTimezone(ctx);
	const { sterilizerEquipments, form257Records } = mapRawSterilizersAndCycles(
		rawSterilizers,
		rawSterilization,
		ctx,
		resolvedTz,
	);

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
			form257Records,
			sterilizerEquipments,
		},
		failedSections,
	};
}

export async function fetchLiveConsolidatedSanpinData(
	ctx: FetchSanpinContext,
): Promise<ConsolidatedSanpinJournalData> {
	const { data } = await fetchLiveConsolidatedSanpinDataWithReport(ctx);
	return data;
}
