/**
 * apps/web/src/components/sanpin/journalModules/useSanPinBatchActions.ts
 * Обработчики пакетных действий автоклава и ПСО (СанПиН 3.3686-21).
 */

import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { useState, useRef } from "react";
import { showToast } from "../../GlobalToast";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { createSterilizationQuickNormApi } from "../../../services/sanpinApi";
import { generateUuidV7 } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { ClinicAutoclaveDeviceLike } from "../autoclaveMonthlyJournalPrint.js";
import type { SanPinCycleEntry, SanPinJournalPeriod } from "./sanpinJournalTypes";

export function buildShiftAutofillRequestBody(params: {
	readonly targetPeriod: "month" | "shift";
	readonly todayStr: string;
	readonly year: number;
	readonly month: number;
	readonly shiftAutoclave?: ClinicAutoclaveDeviceLike | undefined;
	readonly forceOverwrite?: boolean | undefined;
}) {
	if (params.targetPeriod === "month") {
		return { year: params.year, month: params.month };
	}
	const autoId = params.shiftAutoclave?.id?.trim() || "";
	const autoModel = params.shiftAutoclave?.brandModelRu?.trim() || "";
	return {
		shiftDate: params.todayStr,
		date: params.todayStr,
		...(autoId ? { autoclaveId: autoId } : {}),
		forceOverwrite: params.forceOverwrite === true,
		sterilizationRecords: [
			{
				...(autoModel ? { sterilizerBrandModel: autoModel } : {}),
				...(autoId ? { sterilizerId: autoId } : {}),
				cycleNumber: 1,
				temperatureC: 134,
				actualTemperatureCelsius: "134",
				pressureBar: 2.15,
				actualPressureBar: "2.15",
				exposureMinutes: 5,
				actualExposureMinutes: 5,
				packagingType: "kraft_pouch",
				itemsDescriptionRu: "Терапевтический инструментарий смены (134°C, 2.15 бар, 5 мин)",
				itemsDescription: "Терапевтический инструментарий смены (134°C, 2.15 бар, 5 мин)",
				chemicalIndicatorControlPassed: true,
			},
			{
				...(autoModel ? { sterilizerBrandModel: autoModel } : {}),
				...(autoId ? { sterilizerId: autoId } : {}),
				cycleNumber: 2,
				temperatureC: 134,
				actualTemperatureCelsius: "134",
				pressureBar: 2.15,
				actualPressureBar: "2.15",
				exposureMinutes: 5,
				actualExposureMinutes: 5,
				packagingType: "kraft_pouch",
				itemsDescriptionRu: "Хирургический инструментарий смены (134°C, 2.15 бар, 5 мин)",
				itemsDescription: "Хирургический инструментарий смены (134°C, 2.15 бар, 5 мин)",
				chemicalIndicatorControlPassed: true,
			},
		],
	};
}

export function useSanPinBatchActions(
	devices: readonly ClinicAutoclaveDeviceLike[],
	selectedAutoclave: string,
	period: SanPinJournalPeriod,
	fetchCyclesFromDb: (p?: SanPinJournalPeriod) => Promise<void>,
	_setCycles: React.Dispatch<React.SetStateAction<SanPinCycleEntry[]>>,
	clinicTimezone?: string | null,
) {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const [isAutofilling, setIsAutofilling] = useState(false);
	const inFlightRef = useRef(false);

	const handleAutofillNorms = async (targetPeriod: "month" | "shift" = "month") => {
		if (inFlightRef.current || isAutofilling) return;
		inFlightRef.current = true;
		try {
			setIsAutofilling(true);
			const isMonth = targetPeriod === "month";
			const primaryUrl = isMonth ? "/api/registers/autofill-month" : "/api/registers/autofill-shift";

			const now = new Date();
			const todayStr = getClinicTodayYmd(resolvedTz, now);
			const nowParts = getClinicWallClockParts(now, resolvedTz);
			const shiftAutoclave = devices.find((dv) => dv?.id && dv.id !== "all") ?? devices[0];
			const body = buildShiftAutofillRequestBody({
				targetPeriod,
				todayStr,
				year: nowParts.year,
				month: nowParts.month,
				shiftAutoclave,
				forceOverwrite: false,
			});

			const idempotencyKey = generateUuidV7();
			let res: Response | null = null;
			try {
				res = await fetch(primaryUrl, {
					method: "POST",
					headers: getDenteAuthHeaders({ "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }),
					body: JSON.stringify(body),
				});
			} catch (err) {
				clientLogger.warn("[useSanPinBatchActions] Autofill request error:", err);
				showToast("Ошибка сети при заполнении журнала", "error");
				res = null;
			}

			if (res && res.ok) {
				showToast("Журнал стерилизации заполнен по нормам: 134°C / 2.1 бар, индикатор 5 класса", "success");
				await fetchCyclesFromDb(period);
			} else {
				showToast("Не удалось сохранить смену в базе данных — журнал не изменён", "error");
			}
		} finally {
			inFlightRef.current = false;
			setIsAutofilling(false);
		}
	};

	const handleQuickBatchNorm = async (batchSize = 27, regime: "134" | "121" = "134", cycleName?: string) => {
		if (inFlightRef.current || isAutofilling) return;
		inFlightRef.current = true;
		try {
			setIsAutofilling(true);
			const isDelicate = regime === "121";
			const tempC = isDelicate ? 121.0 : 134.0;
			const pressBar = isDelicate ? 1.15 : 2.15;
			const targetBatch = isDelicate ? 15 : batchSize;
			const selectedDevice = devices.find((dv) => dv?.id === selectedAutoclave) ?? devices[0];
			const autoId = selectedDevice?.id?.trim() || "";
			const devName = selectedDevice?.brandModelRu?.trim() || "";
			if (!autoId) {
				showToast("Сначала добавьте автоклав в разделе «Оборудование стерилизации», затем запустите цикл.", "error");
				return;
			}
			const localHour = getClinicWallClockParts(new Date(), resolvedTz).hour;
			const cycleLabel = cycleName || (localHour < 12 ? "Утренний цикл" : localHour < 17 ? "Дневной цикл" : "Вечерний цикл");
			const itemsDesc = isDelicate
				? "Пакетная стерилизация щадящая: 15 наборов (оптика, наконечники)"
				: `${cycleLabel} автоклавирования: ${targetBatch} наборов`;

			const payload = {
				regime: isDelicate ? "delicate_121" : "standard_134", batchSize: targetBatch, cycleName: cycleLabel,
				temperatureCelsius: tempC, durationMin: isDelicate ? 20 : 5, pressureBar: pressBar, deviceName: devName,
				autoclaveId: autoId, itemsDescription: itemsDesc, packagingType: isDelicate ? "kraft_heat_sealed" : "kraft_self_adhesive",
			};

			const idempotencyKey = generateUuidV7();
			let ok = false;
			try {
				await createSterilizationQuickNormApi(payload, { idempotencyKey });
				ok = true;
			} catch (err) {
				clientLogger.warn("[useSanPinBatchActions] Quick batch error:", err);
				if (!isDemoShowcaseMode()) {
					showToast(err instanceof Error && err.message ? err.message : "Ошибка при проведении цикла автоклава", "error");
				}
			}

			if (ok) {
				showToast(`${cycleLabel} проведён (${autoId}): ${tempC}°C / ${pressBar} бар, списано`, "success");
				await fetchCyclesFromDb(period);
			}
		} finally {
			inFlightRef.current = false;
			setIsAutofilling(false);
		}
	};

	return { isAutofilling, handleAutofillNorms, handleQuickBatchNorm };
}
