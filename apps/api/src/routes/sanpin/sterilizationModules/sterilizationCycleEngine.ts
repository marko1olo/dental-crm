import crypto from "node:crypto";
import {
	computePackagingExpirationDate,
	isValidUuid,
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
	type SterilizationPackagingType,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../../../db/rls.js";
import { sterilizerEquipments } from "../../../db/schema.js";

export class AutoclaveNotFoundError extends Error {
	readonly statusCode = 404;
	readonly code = "AutoclaveNotFound";
	constructor(autoclaveId: string) {
		super(`Автоклав ${autoclaveId} не найден в вашей клинике.`);
		this.name = "AutoclaveNotFoundError";
	}
}

export async function isAutoclaveOwnedByOrganization(
	tx: TenantDb,
	organizationId: string,
	autoclaveId: string,
): Promise<boolean> {
	const trimmed = autoclaveId.trim();
	if (!trimmed) return false;
	const predicate = isValidUuid(trimmed)
		? and(
				eq(sterilizerEquipments.id, trimmed),
				eq(sterilizerEquipments.organizationId, organizationId),
			)
		: and(
				eq(sterilizerEquipments.serialNumber, trimmed),
				eq(sterilizerEquipments.organizationId, organizationId),
			);
	const [found] = await tx
		.select({ id: sterilizerEquipments.id })
		.from(sterilizerEquipments)
		.where(predicate)
		.limit(1);
	return Boolean(found);
}

export interface AutoclaveCycleValidationResult {
	readonly isCompliant: boolean;
	readonly status: "passed" | "failed";
	readonly deviationNotes: string[];
	readonly recommendedPackaging: SterilizationPackagingType;
}

/**
 * Валидация параметров цикла автоклава в соответствии с СанПиН 3.3686-21,
 * ГОСТ ISO 17665-1 и ГОСТ Р ЕН 13060 (Паровые стерилизаторы Класса B).
 * Канонические режимы:
 * - 134°C, 2.10–2.15 бар, экспозиция >= 5 мин (базовый инструмент)
 * - 134°C, 2.10–2.15 бар, экспозиция >= 18–20 мин (прионный режим)
 * - 121°C, 1.10–1.15 бар, экспозиция >= 20 мин (термолабильные изделия, резина, пластик)
 */
export function evaluateAutoclaveCycle(params: {
	temperatureCelsius: number | string;
	pressureBar?: number | string | null;
	durationMin: number;
	passedIndicator?: boolean | undefined;
	biologicalTestResult?: string | null | undefined;
}): AutoclaveCycleValidationResult {
	const temp = parseStrictFiniteNumber(params.temperatureCelsius);
	const hasPressure = params.pressureBar !== null && params.pressureBar !== undefined;
	const pressure = hasPressure ? parseStrictFiniteNumber(params.pressureBar) : null;
	const duration = parseStrictFiniteNumber(params.durationMin);
	const passedIndicator = params.passedIndicator === true;
	const rawBioResult = typeof params.biologicalTestResult === "string"
		? params.biologicalTestResult.trim()
		: params.biologicalTestResult;
	const bioPassed =
		rawBioResult === undefined ||
		rawBioResult === null ||
		rawBioResult === "" ||
		rawBioResult === "not_conducted" ||
		rawBioResult === "passed";

	const deviationNotes: string[] = [];

	if (temp === null) {
		deviationNotes.push("Некорректная или отсутствующая температура стерилизации");
	} else if (temp < 120) {
		deviationNotes.push(`Недопустимо низкая температура стерилизации: ${temp}°C (ниже 120°C при норме режима 121°C)`);
	}

	if (hasPressure && pressure === null) {
		deviationNotes.push("Некорректное давление пара в камере стерилизации");
	} else if (temp !== null && pressure !== null && temp >= 132 && pressure < 2.0) {
		deviationNotes.push(`Давление ${pressure} бар ниже допустимого минимума 2.0 бар (норма 2.1 бар для режима 134°C)`);
	}

	if (duration === null) {
		deviationNotes.push("Некорректное или отсутствующее время выдержки цикла");
	} else if (duration < 5) {
		deviationNotes.push(`Время выдержки ${duration} мин меньше допустимого технологического минимума (5 мин)`);
	}

	if (!passedIndicator) {
		deviationNotes.push("Химический термоиндикатор не изменил цвет до эталона (неудовлетворительный тест)");
	}

	if (rawBioResult === "failed") {
		deviationNotes.push("Биологический тест (споровый контроль) показал рост микроорганизмов");
	} else if (!bioPassed) {
		deviationNotes.push("Некорректный или неподтверждённый результат биологического контроля");
	}

	const isCompliant = deviationNotes.length === 0;
	const status: "passed" | "failed" = isCompliant && passedIndicator && bioPassed ? "passed" : "failed";

	return {
		isCompliant,
		status,
		deviationNotes,
		recommendedPackaging: "kraft_heat_sealed",
	};
}

/**
 * Генерация уникального штрихкода серии крафт-пакета по СанПиН:
 * Формат: DNT-STER-C{cycleNumber}-{YYYYMMDD}-{HEX}
 */
export function generateSterilizationBarcode(
	cycleNumber: number,
	date: Date = new Date(),
	timeZone?: string | null,
): string {
	const cleanCycle = String(cycleNumber).padStart(3, "0");
	const resolvedTz = resolveValidIanaTimeZone(timeZone, DEFAULT_CLINIC_TIMEZONE);
	const ymdCompact = getClinicTodayYmd(resolvedTz, date).replace(/-/g, "");
	const randomHex = crypto.randomBytes(2).toString("hex").toUpperCase();

	return `DNT-STER-C${cleanCycle}-${ymdCompact}-${randomHex}`;
}

/**
 * Расчет срока годности стерильного упакованного инструмента
 * в соответствии с СанПиН 3.3686-21 и типом упаковочного материала.
 */
export function computeSterilizationExpiration(
	packagingType: string,
	sterilizationDate: Date = new Date(),
	status: "passed" | "failed" = "passed",
): Date | null {
	if (status !== "passed") {
		return null;
	}

	return computePackagingExpirationDate(
		packagingType as SterilizationPackagingType,
		sterilizationDate,
	);
}
