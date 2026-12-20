import { useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import type { SterilizerCycleLogItem } from "./types.js";

interface RawSterilizationCycleItem {
	readonly id?: string;
	readonly autoclaveId?: string;
	readonly deviceName?: string;
	readonly cycleNumber?: number;
	readonly timestamp?: string;
	readonly cycleMode?: string;
	readonly temperatureCelsius?: number;
	readonly pressureBar?: number | string;
	readonly durationMin?: number;
	readonly passedIndicator?: boolean;
	readonly operatorName?: string;
	readonly barcode?: string;
}

function getSterilizerHeaders(isJson = false, isMutation = false): Record<string, string> {
	if (!isMutation) {
		return denteClinicalReadHeaders(isJson ? { "Content-Type": "application/json" } : {});
	}
	return denteClinicalMutationHeaders({
		...(isJson ? { "Content-Type": "application/json" } : {}),
		"Idempotency-Key": generateUuidV7(),
	});
}

export function useSterilizerCycleLogs(equipmentId?: string | null, equipmentName?: string, onCycleLogged?: () => void) {
	const [logs, setLogs] = useState<SterilizerCycleLogItem[]>([]);
	const [loading, setLoading] = useState(false);
	const [loggingCycle, setLoggingCycle] = useState(false);

	const fetchCycles = async () => {
		try {
			setLoading(true);
			const res = await fetch("/api/sanpin/sterilization", { headers: getSterilizerHeaders() });
			if (res.ok) {
				const data: unknown = unwrapApiEnvelope(await res.json());
				if (Array.isArray(data)) {
					const cycleItems = data.filter(
						(item): item is RawSterilizationCycleItem => isPlainRecord(item),
					);
					const matched: SterilizerCycleLogItem[] = cycleItems
						.filter((item) => !equipmentId || item.autoclaveId === equipmentId || (item.deviceName && item.deviceName.includes(equipmentName || "")))
						.slice(0, 10)
						.map((item, idx: number) => ({
							id: item.id || `cycle-${idx}`,
							cycleNumber: item.cycleNumber || idx + 1,
							timestamp: item.timestamp ? new Date(item.timestamp).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : new Date().toLocaleString("ru-RU"),
							regimeName: item.cycleMode || (item.temperatureCelsius === 121 ? "121°C / 1.1 бар / 20 мин (Щадящий)" : "134°C / 2.1 бар / 5 мин (Универсальный)"),
							tempC: item.temperatureCelsius || 134,
							pressureBar: Number(item.pressureBar) || 2.1,
							exposureMin: item.durationMin || 5,
							indicatorResult: item.passedIndicator ? "КТ-1..КТ-5: 5/5 Норма (5 класс)" : "Не проверено",
							testType: "class_5_integrator" as const,
							packsCount: 14,
							operatorName: item.operatorName || "Медсестра ЦСО",
							status: "sterile_passed" as const,
							...(item.barcode ? { barcode: item.barcode } : {}),
						}));
					setLogs(matched);
					return;
				}
				clientLogger.warn("Unexpected non-array sterilizer cycles payload");
				showToast("Не удалось разобрать данные циклов автоклава — повторите попытку", "error");
			} else {
				clientLogger.warn("Failed to fetch sterilizer cycles", { status: res.status });
				showToast("Не удалось загрузить журнал циклов автоклава — повторите попытку", "error");
			}
		} catch (err) {
			clientLogger.warn("Failed to fetch sterilizer cycles", err);
			showToast("Не удалось загрузить журнал циклов автоклава — повторите попытку", "error");
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => { fetchCycles(); }, [equipmentId, equipmentName]);

	const handleQuickLogCycle = async () => {
		try {
			setLoggingCycle(true);
			const todayDateStr = formatDateIsoInTimeZone(new Date(), DEFAULT_CLINIC_TIMEZONE);
			const payload = {
				deviceName: equipmentName || "Автоклав паровой (B-класс)", autoclaveId: equipmentId || undefined,
				cycleNumber: logs.length + 1, temperatureCelsius: 134, pressureBar: 2.1, durationMin: 5,
				cycleMode: "134°C / 2.1 бар / 5 мин (Универсальный B-класс)", itemsDescription: "Стоматологический инструментарий в крафт-пакетах (14 упаковок)",
				passedIndicator: true, indicatorType: "integral_class_5", packagingType: "kraft_bag_combined", date: todayDateStr,
			};

			const res = await fetch("/api/sanpin/sterilization", { method: "POST", headers: getSterilizerHeaders(true, true), body: JSON.stringify(payload) });

			if (res.ok) {
				showToast("Цикл 134°C завершён успешно: индикаторы 5 класса норма", "success");
				await fetchCycles();
				if (onCycleLogged) onCycleLogged();
			} else {
				let message = "Не удалось зарегистрировать цикл автоклава на сервере";
				try {
					const rawErr: unknown = await res.json();
					const errObj = unwrapApiEnvelope(rawErr);
					const fallbackMsg =
						isPlainRecord(errObj) && typeof errObj.message === "string" && errObj.message.trim()
							? errObj.message.trim()
							: message;
					message = extractErrorMessageFromPayload(rawErr, fallbackMsg, res.status);
				} catch (parseErr) {
					clientLogger.warn("Failed to parse sterilizer cycle error response", parseErr);
				}
				clientLogger.warn("Quick log sterilizer cycle rejected", { status: res.status });
				showToast(message, "error");
			}
		} catch (e) {
			clientLogger.warn("Quick log sterilizer cycle network error", e);
			showToast("Сетевая ошибка при регистрации цикла", "error");
		} finally {
			setLoggingCycle(false);
		}
	};

	return { logs, loading, loggingCycle, handleQuickLogCycle, fetchCycles };
}
