import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { readDenteClinicToken, readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useAppStore } from "../../../store/appStore";
import { deriveLocalLostPatients } from "./deriveLocalLostPatients";
import {
	computeLostPatientsKpis,
	filterLostPatients,
} from "./lostPatientCalculators";
import {
	calculateRecallRates,
	type CohortTreatmentCategory,
	type RecallCohortData,
} from "../analyticsWidgetData.js";
import type { LostPatientRow } from "./lostPatientTypes";

const RU_MONTH_NAMES = [
	"январь",
	"февраль",
	"март",
	"апрель",
	"май",
	"июнь",
	"июль",
	"август",
	"сентябрь",
	"октябрь",
	"ноябрь",
	"декабрь",
] as const;

export function resolveRecallCohortMonthParts(
	now: Date = new Date(),
	clinicTimezone?: string | null,
): {
	readonly ym: string;
	readonly monthLabel: string;
} {
	const candidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const parts = getClinicWallClockParts(now, tz);
	const totalMonths = parts.year * 12 + (parts.month - 1) - 6;
	const targetYear = Math.floor(totalMonths / 12);
	const targetMonthIndex = ((totalMonths % 12) + 12) % 12;
	const ym = `${targetYear}-${String(targetMonthIndex + 1).padStart(2, "0")}`;
	const monthLabel = `${RU_MONTH_NAMES[targetMonthIndex] ?? "январь"} ${targetYear} г.`;
	return { ym, monthLabel };
}

function resolveCohortMonthPartsFromDate(
	date: Date,
	clinicTimezone?: string | null,
): {
	readonly ym: string;
	readonly monthLabel: string;
} {
	const candidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const parts = getClinicWallClockParts(date, tz);
	const targetMonthIndex = Math.max(0, Math.min(11, parts.month - 1));
	const ym = `${parts.year}-${String(targetMonthIndex + 1).padStart(2, "0")}`;
	const monthLabel = `${RU_MONTH_NAMES[targetMonthIndex] ?? "январь"} ${parts.year} г.`;
	return { ym, monthLabel };
}

function resolveCategoryCohortMonthParts(
	patients: readonly LostPatientRow[],
	fallback: { readonly ym: string; readonly monthLabel: string },
	clinicTimezone?: string | null,
): {
	readonly ym: string;
	readonly monthLabel: string;
} {
	let latestMs = Number.NEGATIVE_INFINITY;
	for (const p of patients) {
		if (!p.createdAt) continue;
		const parsed = Date.parse(p.createdAt);
		if (Number.isFinite(parsed) && parsed > latestMs) {
			latestMs = parsed;
		}
	}
	if (!Number.isFinite(latestMs)) {
		return fallback;
	}
	return resolveCohortMonthPartsFromDate(new Date(latestMs), clinicTimezone);
}

export function deriveRecallCohorts(
	patients: readonly LostPatientRow[],
	options?: {
		readonly now?: Date | undefined;
		readonly clinicTimezone?: string | null | undefined;
	},
): RecallCohortData[] {
	const categories: { key: CohortTreatmentCategory; label: string; demoEstRevKop: number }[] = [
		{ key: "sanitation", label: "Санация полости рта", demoEstRevKop: 650_000 },
		{ key: "implantation", label: "Имплантация", demoEstRevKop: 2_500_000 },
		{ key: "orthodontics", label: "Ортодонтия", demoEstRevKop: 1_800_000 },
		{ key: "general_therapy", label: "Терапия и эндодонтия", demoEstRevKop: 550_000 },
	];
	const isDemo = isDemoShowcaseMode();

	const fallbackMonth = resolveRecallCohortMonthParts(
		options?.now,
		options?.clinicTimezone,
	);
	const { ym: prev6mYm, monthLabel: prev6mName } = fallbackMonth;

	const cohorts: RecallCohortData[] = [];

	for (const cat of categories) {
		const catPatients = patients.filter((p) => p.lastTreatmentCategory === cat.key);
		const total = catPatients.length;
		if (total === 0) {
			cohorts.push({
				cohortKey: `${prev6mYm}-${cat.key}`,
				cohortLabel: `${prev6mName} (${cat.label})`,
				cohortMonth: prev6mName,
				category: cat.key,
				categoryLabel: cat.label,
				totalPatients: 0,
				returned6m: 0,
				rate6m: 0,
				returned12m: 0,
				rate12m: 0,
				recallRevenueKopecks: 0,
				healthTone: "ok",
			});
			continue;
		}

		const cohortMonthParts = resolveCategoryCohortMonthParts(
			catPatients,
			fallbackMonth,
			options?.clinicTimezone,
		);
		const returned6m = catPatients.filter(
			(p) => p.daysSinceLastVisit <= 180 || p.hasFutureAppointment,
		).length;
		const returned12m = catPatients.filter(
			(p) => p.daysSinceLastVisit <= 365 || p.hasFutureAppointment,
		).length;

		const rates = calculateRecallRates(total, returned6m, returned12m);
		cohorts.push({
			cohortKey: `${cohortMonthParts.ym}-${cat.key}`,
			cohortLabel: `${cohortMonthParts.monthLabel} (${cat.label})`,
			cohortMonth: cohortMonthParts.monthLabel,
			category: cat.key,
			categoryLabel: cat.label,
			totalPatients: total,
			returned6m,
			rate6m: rates.rate6m,
			returned12m,
			rate12m: rates.rate12m,
			recallRevenueKopecks: isDemo ? returned6m * cat.demoEstRevKop : 0,
			healthTone: rates.healthTone,
		});
	}

	return cohorts;
}

export function useLostPatientsData(inputRecallCohorts: RecallCohortData[] = []) {
	const dashboard = useAppStore((s) => s.dashboard);
	const dashboardRef = useRef(dashboard);
	dashboardRef.current = dashboard;
	const orgId = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? "",
	);
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const [patients, setPatients] = useState<LostPatientRow[]>([]);
	const [loading, setLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);
	const abortControllerRef = useRef<AbortController | null>(null);

	const [searchQuery, setSearchQuery] = useState<string>("");
	const [categoryFilter, setCategoryFilter] = useState<string>("all");
	const [riskBandFilter, setRiskBandFilter] = useState<string>("all");

	const fetchLostPatients = useCallback(async () => {
		abortControllerRef.current?.abort();
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setLoading(true);
		setError(null);
		try {
			const headers = denteClinicalReadHeaders();
			const response = await fetch("/api/analytics/lost-patients-filters", {
				headers,
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			if (!response.ok) {
				clientLogger.warn("[useLostPatientsData] Lost patients request failed", { status: response.status });
				throw new Error(`Ошибка загрузки (${response.status})`);
			}
			const data: unknown = unwrapApiEnvelope(await response.json());
			if (controller.signal.aborted) return;
			if (Array.isArray(data)) {
				const enriched: LostPatientRow[] = data
					.filter((item): item is LostPatientRow => isPlainRecord(item) && typeof item.id === "string")
					.map((p) => ({
						...p,
						lastTreatmentCategory:
							p.lastTreatmentCategory &&
							["sanitation", "implantation", "orthodontics", "general_therapy"].includes(p.lastTreatmentCategory)
								? p.lastTreatmentCategory
								: "general_therapy",
					}));
				setPatients(enriched);
			} else {
				clientLogger.warn("[useLostPatientsData] Unexpected non-array lost patients payload");
				setPatients([]);
				setError("Сервер вернул неожиданный формат данных удержания пациентов");
			}
		} catch (err: unknown) {
			if (
				controller.signal.aborted ||
				(err instanceof Error && err.name === "AbortError")
			) {
				return;
			}
			clientLogger.warn(
				"Failed to fetch lost patients from API, falling back to local cache if available",
				err,
				{ module: "useLostPatientsData" },
			);
			const derived = deriveLocalLostPatients(dashboardRef.current);
			setPatients(derived);
			if (isDemoShowcaseMode() || derived.length > 0) {
				setError(null);
			} else {
				setError(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить данные удержания пациентов",
				);
			}
		} finally {
			if (abortControllerRef.current === controller) {
				abortControllerRef.current = null;
				setLoading(false);
			}
		}
	}, [orgId, staffToken, clinicToken]);

	useEffect(() => {
		void fetchLostPatients();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [fetchLostPatients]);

	const effectiveRecallCohorts = useMemo(() => {
		if (Array.isArray(inputRecallCohorts) && inputRecallCohorts.length > 0) {
			return inputRecallCohorts;
		}
		return deriveRecallCohorts(patients, {
			clinicTimezone: typeof clinicTimezone === "string" ? clinicTimezone : undefined,
		});
	}, [clinicTimezone, inputRecallCohorts, patients]);

	const filteredPatients = useMemo(
		() => filterLostPatients(patients, searchQuery, categoryFilter, riskBandFilter),
		[patients, searchQuery, categoryFilter, riskBandFilter],
	);

	const kpis = useMemo(
		() => computeLostPatientsKpis(patients, effectiveRecallCohorts),
		[patients, effectiveRecallCohorts],
	);

	return {
		patients,
		loading,
		error,
		searchQuery,
		setSearchQuery,
		categoryFilter,
		setCategoryFilter,
		riskBandFilter,
		setRiskBandFilter,
		filteredPatients,
		kpis,
		recallCohorts: effectiveRecallCohorts,
		fetchLostPatients,
	};
}
