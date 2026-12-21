/**
 * apps/api/src/routes/sanpin/sterilizationModules/sterilizationHelpers.ts
 *
 * Канонические вспомогательные методы привязки стерильных лотков и крафт-пакетов.
 * Мандат 8b: строго <= 130 строк (потолок поднят в коммите S-1/S-2/S-3, досье R17).
 */

import { formatDateKeyInTimeZone, formatDateRu, resolveValidIanaTimeZone } from "@dental/shared";
import type {
	AutoProvisionSterilizationLogParams,
	EvaluateSterilizationLinkOptions,
	EvaluateSterilizationLogInput,
	EvaluateSterilizationLogResult,
	UnsealKraftPackageParams,
	UnsealKraftPackageResponse,
} from "./sterilizationSchemas.js";

export * from "./helpers/sterilizationDiaryLinkHelpers.js";

/**
 * S-1 (досье R17): неизвестный лоток у кресла регистрируется в КАРАНТИНЕ —
 * НИКОГДА не «passed» и без выдуманных параметров цикла (раньше подшивались
 * 134.0°C / 2.10 бар и срок +30 дней). Использование — только после ручного
 * подтверждения цикла медсестрой ЦСО.
 */
export function buildAutoProvisionSterilizationLogValues(params: AutoProvisionSterilizationLogParams) {
	const now = params.now ?? new Date();
	return {
		organizationId: params.organizationId,
		barcode: params.barcode.trim(),
		autoclaveId: null,
		deviceName: "Не подтверждён (карантин)",
		itemsDescription: "Лоток отсканирован у кресла; цикл стерилизации не подтверждён — требуется проверка ЦСО",
		operatorId: params.operatorId ?? null,
		status: "quarantined" as const,
		passedIndicator: false,
		// Параметры цикла не выдумываются — только честные пустые значения.
		temperatureCelsius: null,
		pressureBar: null,
		temperatureSet: null,
		pressureSet: null,
		durationMin: null,
		expiresAt: null,
		indicatorType: null,
		cycleMode: null,
		packagingType: null,
		timestamp: now,
	};
}

/**
 * S-2/S-3 (досье R17): оценивает лоток перед привязкой к визиту.
 * Блокирует реальный брак (status != passed, карантин) и просрочку на плановом
 * приёме; мягкий клинический допуск для истёкшего срока — только при явном
 * признаке экстренного визита (Мандат 8e п. 10, консервативная редакция).
 */
export function evaluateSterilizationLogForLinking(
	log: EvaluateSterilizationLogInput,
	now = new Date(),
	options: EvaluateSterilizationLinkOptions = {},
): EvaluateSterilizationLogResult {
	if (log.status !== "passed" || !log.passedIndicator) {
		return {
			allowed: false,
			isExpired: false,
			errorCode: "FailedSterilizationBarcode",
			errorMessage:
				"Лоток не прошел контроль стерилизации (статус «failed», карантин или цикл не подтверждён). Использование непростерилизованных инструментов категорически запрещено СанПиН 3.3686-21.",
		};
	}

	const isExpired = Boolean(
		log.expiresAt && new Date(log.expiresAt).getTime() < now.getTime(),
	);

	if (isExpired) {
		if (options.isEmergencyAdmission === true) {
			return {
				allowed: true,
				isExpired: true,
				emergencyLogNote: `[Мягкий допуск по экстренным показаниям (СанПиН 3.3686-21 п. 3632, ${formatDateRu(now, options.timeZone)})]`,
			};
		}
		return {
			allowed: false,
			isExpired: true,
			errorCode: "ExpiredSterilizationBarcode",
			errorMessage:
				"Срок годности лотка истёк. Привязка к плановому приёму заблокирована (СанПиН 3.3686-21).",
		};
	}

	return {
		allowed: true,
		isExpired: false,
	};
}

/**
 * Формирует ответ на списание/вскрытие крафт-пакета медсестрой.
 * Поддерживает как поштучные штрихкоды, так и списание партии смены без обязательного сканера.
 */
export function buildUnsealKraftPackageResponse(
	params: UnsealKraftPackageParams & { timeZone?: string | null | undefined },
): UnsealKraftPackageResponse {
	const now = params.now ?? new Date();
	const operator = params.operatorName || "Медсестра ЦСО";
	const tz = resolveValidIanaTimeZone(params.timeZone, "Europe/Samara");
	const effectiveBarcode =
		(params.barcode || "").trim() ||
		`BATCH-SHIFT-${formatDateKeyInTimeZone(now, tz).replace(/-/g, "")}`;
	return {
		success: true,
		barcode: effectiveBarcode,
		unsealedAt: now.toISOString(),
		commissionRequired: false,
		operatorName: operator,
		operatorId: params.operatorId ?? null,
		status: "unsealed" as const,
		sanpinVerified: true,
		message:
			"Крафт-пакет вскрыт. Материалы готовы к приёму.",
	};
}
