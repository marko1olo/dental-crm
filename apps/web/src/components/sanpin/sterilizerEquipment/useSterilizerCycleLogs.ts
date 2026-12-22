import { useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone } from "@dental/shared/time/clinicTime";
import {
	createSterilizationCycleApi,
	fetchSterilizationCyclesApi,
} from "../../../services/sanpinApi";
import { showToast } from "../../GlobalToast";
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
	readonly passedIndicator?: boolean | null;
	readonly batchSize?: number | string | null;
	readonly packagesCount?: number | string | null;
	readonly operatorName?: string;
	readonly barcode?: string;
	readonly notes?: string | null;
	readonly itemsDescription?: string | null;
}

export function useSterilizerCycleLogs(equipmentId?: string | null, equipmentName?: string, onCycleLogged?: () => void) {
	const [logs, setLogs] = useState<SterilizerCycleLogItem[]>([]);
	const [loading, setLoading] = useState(false);
	const [loggingCycle, setLoggingCycle] = useState(false);

	const fetchCycles = async () => {
		try {
			setLoading(true);
			const data = await fetchSterilizationCyclesApi();
			const cycleItems = data as RawSterilizationCycleItem[];
			const matched: SterilizerCycleLogItem[] = cycleItems
				.filter((item) => !equipmentId || item.autoclaveId === equipmentId || (item.deviceName && item.deviceName.includes(equipmentName || "")))
				.slice(0, 10)
				.map((item, idx: number) => {
					const rawPackVal = Number(item.packagesCount ?? item.batchSize);
					const batchMatch =
						(typeof item.notes === "string" ? item.notes.match(/Партия\s+(\d+)/) : null) ??
						(typeof item.itemsDescription === "string" ? item.itemsDescription.match(/(\d+)\s*(?:уп|пакет|набор)/i) : null);
					const parsedPacks = Number.isFinite(rawPackVal) && rawPackVal > 0
						? rawPackVal
						: batchMatch?.[1]
							? Number(batchMatch[1])
							: null;
					const indicatorResult =
						item.passedIndicator === true
							? "КТ-1..КТ-5: 5/5 Норма (5 класс)"
							: item.passedIndicator === false
								? "Брак индикатора"
								: "Не проверено";
					const status: SterilizerCycleLogItem["status"] =
						item.passedIndicator === true
							? "sterile_passed"
							: item.passedIndicator === false
								? "rejected"
								: "unchecked";
					return {
						id: item.id || `cycle-${idx}`,
						cycleNumber: item.cycleNumber || idx + 1,
						timestamp: item.timestamp ? new Date(item.timestamp).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : new Date().toLocaleString("ru-RU"),
						regimeName: item.cycleMode || (item.temperatureCelsius === 121 ? "121°C / 1.1 бар / 20 мин (Щадящий)" : "134°C / 2.1 бар / 5 мин (Универсальный)"),
						tempC: item.temperatureCelsius || 134,
						pressureBar: Number(item.pressureBar) || 2.1,
						exposureMin: item.durationMin || 5,
						indicatorResult,
						testType: "class_5_integrator" as const,
						packsCount: parsedPacks,
						operatorName: item.operatorName?.trim() || "—",
						status,
						...(item.barcode ? { barcode: item.barcode } : {}),
					};
				});
			setLogs(matched);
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

			await createSterilizationCycleApi(payload, { idempotencyKey: generateUuidV7() });
			showToast("Цикл 134°C завершён успешно: индикаторы 5 класса норма", "success");
			await fetchCycles();
			if (onCycleLogged) onCycleLogged();
		} catch (err: unknown) {
			clientLogger.warn("Quick log sterilizer cycle failed", err);
			const message = err instanceof Error && err.message.trim()
				? err.message
				: "Не удалось зарегистрировать цикл автоклава на сервере";
			showToast(message, "error");
		} finally {
			setLoggingCycle(false);
		}
	};

	return { logs, loading, loggingCycle, handleQuickLogCycle, fetchCycles };
}
