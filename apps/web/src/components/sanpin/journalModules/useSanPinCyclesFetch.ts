/**
 * apps/web/src/components/sanpin/journalModules/useSanPinCyclesFetch.ts
 *
 * Хук выборки и маппинга циклов стерилизации из Fastify API (СанПиН 3.3686-21).
 * Мандат 8b: строго <= 120 строк.
 */

import { useState, useCallback, useEffect, useRef } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatDateIsoInTimeZone,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { showToast } from "../../GlobalToast";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { fetchSterilizationCyclesApi } from "../../../services/sanpinApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import {
	DEFAULT_CYCLES,
	resolveSanPinCycleStatus,
	type SanPinCycleEntry,
	type SanPinJournalPeriod,
} from "./sanpinJournalTypes";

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
	readonly indicatorBrand?: string | null | undefined;
	readonly barcode?: string | null | undefined;
	readonly operatorName?: string | null | undefined;
	readonly batchBarcode?: string | null | undefined;
	readonly psoStatus?: string | null | undefined;
}

function normalizePsoStatus(val: string | null | undefined): "norm" | "defect" | "none" {
	if (val === "norm" || val === "defect" || val === "none") return val;
	return "none";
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
): number | null {
	if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) {
		return null;
	}
	const parsed = parseStrictFiniteNumber(raw);
	if (parsed === null) {
		clientLogger.warn("[useSanPinCyclesFetch] Invalid numeric cycle telemetry field", {
			cycleId,
			fieldName,
			rawValue: raw,
		});
		return null;
	}
	return parsed;
}

export function resolveCycleClinicTimezone(clinicTimezone?: string | null): string {
	const candidate = clinicTimezone?.trim();
	return candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
}

export function mapRawSanPinCycleRow(
	d: RawSanPinCycleRow,
	idx: number,
	clinicTimezone?: string | null,
): SanPinCycleEntry {
	const resolvedTz = resolveCycleClinicTimezone(clinicTimezone);
	const rawDate = d.timestamp ? new Date(d.timestamp) : null;
	const safeDate = rawDate && !Number.isNaN(rawDate.getTime()) ? rawDate : null;
	const dateStr = safeDate ? formatDateIsoInTimeZone(safeDate, resolvedTz) : "—";
	const timeStr = safeDate ? formatInClinicTz(safeDate, resolvedTz, "HH:mm") : "—";
	const normalizedStatus = resolveSanPinCycleStatus(d.status, d.passedIndicator);
	const isNorm: boolean | null =
		normalizedStatus === "passed"
			? true
			: normalizedStatus === "failed"
				? false
				: null;
	const isFailed = normalizedStatus === "failed";
	const cycleId = d.id || `cyc-${idx}`;
	// Честный маппинг: только данные из БД, никаких выдуманных автоклавов/режимов/телеметрии.
	const batchMatch = d.notes?.match(/Партия\s+(\d+)/) || d.itemsDescription?.match(/Партия\s+(\d+)/);
	const parsedBatchSize =
		parseStrictFiniteNumber(d.batchSize) ??
		parseStrictFiniteNumber(d.kraftPouchesCount) ??
		(batchMatch?.[1] ? parseStrictFiniteNumber(batchMatch[1]) : null) ??
		undefined;

	return {
		id: cycleId,
		date: dateStr,
		time: timeStr,
		cycleNumber: parseCycleTelemetryNumber(d.cycleNumber, "cycleNumber", cycleId),
		autoclaveCode: d.autoclaveId?.trim() || "—",
		autoclaveModel: d.deviceName?.trim() || "—",
		temperatureC: parseCycleTelemetryNumber(d.temperatureCelsius, "temperatureCelsius", cycleId),
		pressureBar: parseCycleTelemetryNumber(d.pressureBar, "pressureBar", cycleId),
		durationMin: parseCycleTelemetryNumber(d.durationMin, "durationMin", cycleId),
		regimeName: d.regimeName?.trim() || "—",
		indicatorClass: normalizeIndicatorClass(d.indicatorType),
		indicatorBrand: d.indicatorBrand?.trim() || undefined,
		colorBefore: "Бежевый",
		colorBeforeHex: "#d4b896",
		colorAfter: isNorm === true ? "Темно-коричневый" : isFailed ? "Светло-желтый" : "Не проверено",
		colorAfterHex: isNorm === true ? "#3e2723" : isFailed ? "#fff9c4" : "var(--line)",
		isIndicatorNorm: isNorm,
		pouchCodes: d.barcode ? [d.barcode] : [],
		itemsSummary: d.itemsDescription?.trim() || "—",
		operatorName: d.operatorName?.trim() || "—",
		status: normalizedStatus,
		batchSize: parsedBatchSize,
		batchBarcode: d.batchBarcode || "",
		psoStatus: normalizePsoStatus(d.psoStatus),
		kraftPouchesCount: parsedBatchSize,
	};
}

export interface UseSanPinCyclesFetchOptions {
	readonly onErrorToast?: ((message: string) => void) | undefined;
}

export function resolveInitialSanPinCycles(isDemo: boolean): SanPinCycleEntry[] {
	return isDemo ? DEFAULT_CYCLES : [];
}

export function resolveEmptySanPinCycles(isDemo: boolean): SanPinCycleEntry[] {
	return isDemo ? DEFAULT_CYCLES : [];
}

export function useSanPinCyclesFetch(
	period: SanPinJournalPeriod,
	clinicTimezone?: string | null,
	options?: UseSanPinCyclesFetchOptions,
) {
	const isDemo = isDemoShowcaseMode();
	const [cycles, setCycles] = useState<SanPinCycleEntry[]>(() => resolveInitialSanPinCycles(isDemo));
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const resolvedTz = resolveCycleClinicTimezone(clinicTimezone);
	const onErrorToastRef = useRef(options?.onErrorToast);
	onErrorToastRef.current = options?.onErrorToast;

	const fetchCyclesFromDb = useCallback(async (targetPeriod: SanPinJournalPeriod = period) => {
		try {
			setIsLoading(true);
			setLoadError(null);
			const data = await fetchSterilizationCyclesApi({ period: targetPeriod });
			if (data.length > 0) {
				setCycles(data.filter(isRawSanPinCycleRow).map((row, idx) => mapRawSanPinCycleRow(row, idx, resolvedTz)));
				return;
			}
			setCycles(resolveEmptySanPinCycles(isDemoShowcaseMode()));
		} catch (err) {
			clientLogger.warn("Fastify API /api/sanpin/sterilization unavailable", err);
			const errMsg = "Не удалось загрузить журнал автоклавирования. Проверьте связь с сервером и повторите попытку.";
			setLoadError(errMsg);
			if (!isDemoShowcaseMode()) {
				const cb = onErrorToastRef.current;
				if (cb) {
					cb(errMsg);
				} else if (typeof window !== "undefined") {
					showToast(errMsg, "error");
				}
			}
			setCycles([]);
		} finally {
			setIsLoading(false);
		}
	}, [period, resolvedTz]);

	useEffect(() => {
		fetchCyclesFromDb(period);
	}, [fetchCyclesFromDb, period]);

	return { cycles, setCycles, isLoading, loadError, fetchCyclesFromDb };
}
