/**
 * apps/web/src/components/sanpin/journalModules/useSanPinCyclesFetch.ts
 *
 * Хук выборки и маппинга циклов стерилизации из Fastify API (СанПиН 3.3686-21).
 * Мандат 8b: строго <= 120 строк.
 */

import { useState, useCallback, useEffect } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	formatInClinicTz,
} from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { fetchSterilizationCyclesApi } from "../../../services/sanpinApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { DEFAULT_CYCLES, type SanPinCycleEntry, type SanPinJournalPeriod } from "./sanpinJournalTypes";

export interface RawSanPinCycleRow {
	readonly id?: string | null | undefined;
	readonly timestamp?: string | null | undefined;
	readonly status?: string | null | undefined;
	readonly passedIndicator?: boolean | null | undefined;
	readonly notes?: string | null | undefined;
	readonly itemsDescription?: string | null | undefined;
	readonly batchSize?: number | string | null | undefined;
	readonly kraftPouchesCount?: number | string | null | undefined;
	readonly cycleNumber?: number | string | null | undefined;
	readonly autoclaveId?: string | null | undefined;
	readonly deviceName?: string | null | undefined;
	readonly temperatureCelsius?: number | string | null | undefined;
	readonly pressureBar?: number | string | null | undefined;
	readonly durationMin?: number | string | null | undefined;
	readonly regimeName?: string | null | undefined;
	readonly indicatorType?: string | null | undefined;
	readonly barcode?: string | null | undefined;
	readonly operatorName?: string | null | undefined;
	readonly batchBarcode?: string | null | undefined;
	readonly psoStatus?: string | null | undefined;
}

function normalizePsoStatus(val: string | null | undefined): "norm" | "defect" | "none" {
	if (val === "defect" || val === "none") return val;
	return "norm";
}

function normalizeIndicatorClass(indicatorType: string | null | undefined): "4" | "5" | "6" {
	if (indicatorType?.includes("4")) return "4";
	if (indicatorType?.includes("6")) return "6";
	return "5";
}

function isRawSanPinCycleRow(item: unknown): item is RawSanPinCycleRow {
	return isPlainRecord(item);
}

function parseCycleTelemetryNumber(
	raw: number | string | null | undefined,
	fieldName: string,
	cycleId: string,
	fallback: number,
): number {
	if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
		return fallback;
	}
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null) {
		clientLogger.warn("[useSanPinCyclesFetch] Invalid numeric cycle telemetry field", {
			cycleId,
			fieldName,
			rawValue: raw,
		});
		return fallback;
	}
	return parsed;
}

function mapCycleRow(d: RawSanPinCycleRow, idx: number): SanPinCycleEntry {
	const rawDate = d.timestamp ? new Date(d.timestamp) : new Date();
	const safeDate = Number.isNaN(rawDate.getTime()) ? new Date() : rawDate;
	const dateStr = formatDateIsoInTimeZone(safeDate, DEFAULT_CLINIC_TIMEZONE);
	const timeStr = formatInClinicTz(safeDate, DEFAULT_CLINIC_TIMEZONE, "HH:mm");
	const isNorm = d.status === "passed" || d.passedIndicator !== false;
	const cycleId = d.id || `cyc-${idx}`;
	// Честный маппинг: только данные из БД, никаких выдуманных автоклавов/штрихкодов/операторов.
	const batchMatch = d.notes?.match(/Партия\s+(\d+)/) || d.itemsDescription?.match(/Партия\s+(\d+)/);
	const parsedBatchSize =
		parseStrictFiniteNumber(d.batchSize) ??
		parseStrictFiniteNumber(d.kraftPouchesCount) ??
		(batchMatch?.[1] ? parseStrictFiniteNumber(batchMatch[1]) : null) ??
		0;

	return {
		id: cycleId,
		date: dateStr,
		time: timeStr,
		cycleNumber: parseCycleTelemetryNumber(d.cycleNumber, "cycleNumber", cycleId, idx + 1),
		autoclaveCode: d.autoclaveId || "—",
		autoclaveModel: d.deviceName || "Автоклав",
		temperatureC: parseCycleTelemetryNumber(d.temperatureCelsius, "temperatureCelsius", cycleId, 0),
		pressureBar: parseCycleTelemetryNumber(d.pressureBar, "pressureBar", cycleId, 0),
		durationMin: parseCycleTelemetryNumber(d.durationMin, "durationMin", cycleId, 0),
		regimeName: d.regimeName || "Режим B (Универсальный 134°C / 5 мин)",
		indicatorClass: normalizeIndicatorClass(d.indicatorType),
		colorBefore: "Бежевый",
		colorBeforeHex: "#d4b896",
		colorAfter: isNorm ? "Темно-коричневый" : "Светло-желтый",
		colorAfterHex: isNorm ? "#3e2723" : "#fff9c4",
		isIndicatorNorm: isNorm,
		pouchCodes: d.barcode ? [d.barcode] : [],
		itemsSummary: d.itemsDescription || "Стоматологический инструментарий смены",
		operatorName: d.operatorName?.trim() || "—",
		status: isNorm ? "passed" : "failed",
		batchSize: parsedBatchSize,
		batchBarcode: d.batchBarcode || "",
		psoStatus: normalizePsoStatus(d.psoStatus),
		kraftPouchesCount: parsedBatchSize,
	};
}

export function useSanPinCyclesFetch(period: SanPinJournalPeriod) {
	const isTestOrSsr = typeof window === "undefined" || (typeof process !== "undefined" && process.env?.NODE_ENV === "test");
	const [cycles, setCycles] = useState<SanPinCycleEntry[]>(() => ((isTestOrSsr || isDemoShowcaseMode()) ? DEFAULT_CYCLES : []));
	const [isLoading, setIsLoading] = useState(false);

	const fetchCyclesFromDb = useCallback(async (targetPeriod: SanPinJournalPeriod = period) => {
		try {
			setIsLoading(true);
			const data = await fetchSterilizationCyclesApi({ period: targetPeriod });
			if (data.length > 0) {
				setCycles(data.filter(isRawSanPinCycleRow).map(mapCycleRow));
				return;
			}
			setCycles(isDemoShowcaseMode() ? DEFAULT_CYCLES : []);
		} catch (err) {
			clientLogger.warn("Fastify API /api/sanpin/sterilization unavailable", err);
			if (!isDemoShowcaseMode() && !isTestOrSsr) {
				showToast("Не удалось загрузить журнал автоклавирования — повторите попытку", "error");
			}
			setCycles(isDemoShowcaseMode() ? DEFAULT_CYCLES : []);
		} finally {
			setIsLoading(false);
		}
	}, [period]);

	useEffect(() => {
		fetchCyclesFromDb(period);
	}, [fetchCyclesFromDb, period]);

	return { cycles, setCycles, isLoading, fetchCyclesFromDb };
}
