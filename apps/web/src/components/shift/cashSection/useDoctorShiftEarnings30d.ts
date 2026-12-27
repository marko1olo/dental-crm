import { z } from "zod";
import { shiftCalendarDay } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { defaultClinicI18nStore } from "../../../i18n";
import { hasAuthenticatedSession } from "../../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import {
	resolveActiveClinicQueryOrgId,
	useClinicQuery,
} from "../../../lib/query";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage";
import { useAppStore } from "../../../store/appStore";
import type { DenteSparklinePoint } from "../../ui/charts/DenteSparkline";

export interface DoctorEarningsTimeseriesPoint {
	readonly date: string;
	readonly grossRevenueKopecks: number;
	readonly netBaseKopecks: number;
	readonly doctorEarnedKopecks: number;
	readonly appointmentsCount: number;
}

const doctorEarningsTimeseriesPointSchema = z.object({
	date: z.string(),
	grossRevenueKopecks: z.number(),
	netBaseKopecks: z.number(),
	doctorEarnedKopecks: z.number(),
	appointmentsCount: z.number(),
});

const doctorMyEarnings30dSchema = z.object({
	doctorId: z.string(),
	doctorName: z.string(),
	doctorSpecialty: z.string().optional(),
	payoutModel: z.enum(["percentage", "chair_rental"]).optional(),
	summary: z.object({
		shiftsCount: z.number().optional(),
		totalGrossRevenueKop: z.number().optional(),
		totalDoctorEarnedKop: z.number().optional(),
		netPayoutToDoctorKop: z.number().optional(),
		averageCommissionPercent: z.number().optional(),
		completedAppointmentsCount: z.number().optional(),
		totalAppointmentsCount: z.number().optional(),
	}),
	timeseries: z.array(doctorEarningsTimeseriesPointSchema).optional(),
});

export type DoctorMyEarnings30dResponse = z.infer<typeof doctorMyEarnings30dSchema>;

export interface Doctor30dSparklineStats {
	readonly sparklineValues: readonly number[];
	readonly sparklinePoints: readonly DenteSparklinePoint[];
	readonly totalEarned30dKopecks: number;
	readonly totalGross30dKopecks: number;
	readonly todayEarnedKopecks: number;
	readonly todayGrossRevenueKopecks: number;
	readonly averageCommissionPercent: number | null;
	readonly activeDaysCount: number;
	readonly totalAppointments30d: number;
	readonly hasSeriesData: boolean;
}

function formatShortRuDay(isoDate: string): string {
	const parts = isoDate.slice(0, 10).split("-");
	if (parts.length === 3 && parts[2] && parts[1]) {
		return `${parts[2]}.${parts[1]}`;
	}
	return isoDate;
}

/**
 * Pure 30-day sparkline & summary builder strictly in integer kopecks (Mandate 8bm).
 */
export function buildDoctor30dSparklineStats(
	timeseries: readonly DoctorEarningsTimeseriesPoint[],
	summaryEarnedKop?: number,
	summaryGrossKop?: number,
	averageCommissionPercent?: number | null,
): Doctor30dSparklineStats {
	let seriesEarnedKop = 0;
	let seriesGrossKop = 0;
	let activeDaysCount = 0;
	let totalAppointments30d = 0;

	const rawValues = timeseries.map((point) => {
		const earned = Number.isFinite(point.doctorEarnedKopecks)
			? Math.round(point.doctorEarnedKopecks)
			: 0;
		const gross = Number.isFinite(point.grossRevenueKopecks)
			? Math.round(point.grossRevenueKopecks)
			: 0;
		const appts = Number.isFinite(point.appointmentsCount)
			? Math.max(0, Math.round(point.appointmentsCount))
			: 0;

		seriesEarnedKop += earned;
		seriesGrossKop += gross;
		totalAppointments30d += appts;
		if (earned > 0 || appts > 0) {
			activeDaysCount += 1;
		}
		return earned;
	});

	const hasEarnedSeriesData = rawValues.some((v) => v > 0);
	const effectiveValues =
		!hasEarnedSeriesData &&
		seriesGrossKop > 0 &&
		typeof summaryEarnedKop === "number" &&
		Number.isFinite(summaryEarnedKop) &&
		summaryEarnedKop > 0
			? timeseries.map((point) => {
					const gross = Number.isFinite(point.grossRevenueKopecks)
						? Math.max(0, Math.round(point.grossRevenueKopecks))
						: 0;
					return gross > 0
						? Math.round((gross * Math.round(summaryEarnedKop)) / seriesGrossKop)
						: 0;
				})
			: rawValues;
	const hasSeriesData = effectiveValues.some((v) => v > 0);
	const totalEarned30dKopecks =
		typeof summaryEarnedKop === "number" && Number.isFinite(summaryEarnedKop)
			? Math.round(summaryEarnedKop)
			: seriesEarnedKop;
	const totalGross30dKopecks =
		typeof summaryGrossKop === "number" && Number.isFinite(summaryGrossKop)
			? Math.round(summaryGrossKop)
			: seriesGrossKop;

	const sparklinePoints: DenteSparklinePoint[] = hasSeriesData
		? effectiveValues.map((value, idx) => ({
				label: formatShortRuDay(timeseries[idx]?.date ?? ""),
				value,
			}))
		: [];

	const lastPoint = timeseries[timeseries.length - 1];
	const todayEarnedKopecks =
		lastPoint && Number.isFinite(lastPoint.doctorEarnedKopecks)
			? Math.max(0, Math.round(lastPoint.doctorEarnedKopecks))
			: 0;
	const todayGrossRevenueKopecks =
		lastPoint && Number.isFinite(lastPoint.grossRevenueKopecks)
			? Math.max(0, Math.round(lastPoint.grossRevenueKopecks))
			: 0;
	const resolvedAvgPct =
		typeof averageCommissionPercent === "number" &&
		Number.isFinite(averageCommissionPercent) &&
		averageCommissionPercent > 0
			? averageCommissionPercent
			: null;

	return {
		sparklineValues: hasSeriesData ? effectiveValues : [],
		sparklinePoints,
		totalEarned30dKopecks,
		totalGross30dKopecks,
		todayEarnedKopecks,
		todayGrossRevenueKopecks,
		averageCommissionPercent: resolvedAvgPct,
		activeDaysCount,
		totalAppointments30d,
		hasSeriesData,
	};
}

function buildDemoDoctor30dTimeseries(
	clinicTimezone?: string | null,
	referenceNow?: Date | string | number,
): readonly DoctorEarningsTimeseriesPoint[] {
	const pattern = [
		1_250_000, 1_840_000, 0, 2_150_000, 1_690_000, 920_000, 0,
		1_480_000, 2_320_000, 1_910_000, 0, 2_640_000, 1_550_000, 0,
		1_790_000, 2_080_000, 2_450_000, 0, 1_620_000, 2_190_000, 0,
		1_950_000, 2_760_000, 1_830_000, 0, 2_340_000, 2_510_000, 0,
		1_980_000, 2_680_000,
	];
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const todayYmd = getClinicTodayYmd(resolvedTz, referenceNow);
	return pattern.map((earnedKop, idx) => {
		const date = shiftCalendarDay(todayYmd, idx - (pattern.length - 1));
		return {
			date,
			grossRevenueKopecks: earnedKop * 3,
			netBaseKopecks: Math.round(earnedKop * 2.8),
			doctorEarnedKopecks: earnedKop,
			appointmentsCount: earnedKop > 0 ? 4 + (idx % 4) : 0,
		};
	});
}

export interface UseDoctorShiftEarnings30dOptions {
	readonly doctorId?: string | undefined;
	readonly userRole?: string | undefined;
	readonly enabled?: boolean | undefined;
	readonly initialTimeseries?: readonly DoctorEarningsTimeseriesPoint[] | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export interface UseDoctorShiftEarnings30dResult {
	readonly stats: Doctor30dSparklineStats;
	readonly hasLoadedServerData: boolean;
	readonly isLoading: boolean;
	readonly error: string | null;
	readonly refetch: () => void;
}

export function useDoctorShiftEarnings30d({
	doctorId,
	userRole,
	enabled = true,
	initialTimeseries,
	clinicTimezone,
}: UseDoctorShiftEarnings30dOptions): UseDoctorShiftEarnings30dResult {
	const orgId = resolveActiveClinicQueryOrgId();
	const isDemo = isDemoShowcaseMode();
	const hasStaffSession =
		typeof window !== "undefined" &&
		Boolean(readDenteStaffToken() || (isDemo && hasAuthenticatedSession()));
	const queryEnabled = Boolean(enabled && !initialTimeseries && hasStaffSession);

	// Mandate 8n / BOLA guard: обычный врач всегда запрашивает СВОЮ выработку по staffToken
	// (без подстановки doctorId чужого приёма из общей ленты клиники -> 0 лишних 403!).
	const canInspectOtherDoctor = userRole === "owner" || userRole === "head_doctor";
	const effectiveDoctorId = canInspectOtherDoctor ? doctorId : undefined;
	const endpoint = effectiveDoctorId
		? `/api/doctor/my-earnings?range=30d&doctorId=${encodeURIComponent(effectiveDoctorId)}`
		: "/api/doctor/my-earnings?range=30d";

	const query = useClinicQuery<DoctorMyEarnings30dResponse>({
		queryKey: ["clinic", orgId, "doctor", "my-earnings-30d", effectiveDoctorId ?? "self"],
		endpoint,
		responseSchema: (raw): raw is DoctorMyEarnings30dResponse =>
			doctorMyEarnings30dSchema.safeParse(raw).success,
		enabled: queryEnabled,
		staleTime: 60_000,
		retry: 1,
		errorTitle: defaultClinicI18nStore.t("nav.shiftEarningsLoadErr"),
	});

	if (initialTimeseries) {
		return {
			stats: buildDoctor30dSparklineStats(initialTimeseries),
			hasLoadedServerData: false,
			isLoading: false,
			error: null,
			refetch: () => {},
		};
	}

	if (query.data) {
		const series = query.data.timeseries ?? [];
		return {
			stats: buildDoctor30dSparklineStats(
				series,
				query.data.summary.totalDoctorEarnedKop,
				query.data.summary.totalGrossRevenueKop,
				query.data.summary.averageCommissionPercent,
			),
			hasLoadedServerData: true,
			isLoading: false,
			error: null,
			refetch: () => {
				void query.refetch();
			},
		};
	}

	if (isDemo && (query.isError || !queryEnabled)) {
		const storeState = useAppStore.getState();
		const effectiveTz =
			clinicTimezone ??
			storeState.clinicProfileDraft?.timezone ??
			storeState.dashboard?.clinicSettings?.profile?.timezone;
		return {
			stats: buildDoctor30dSparklineStats(buildDemoDoctor30dTimeseries(effectiveTz)),
			hasLoadedServerData: false,
			isLoading: false,
			error: null,
			refetch: () => {
				void query.refetch();
			},
		};
	}

	return {
		stats: buildDoctor30dSparklineStats([]),
		hasLoadedServerData: false,
		isLoading: queryEnabled && query.isLoading,
		error:
			query.isError && query.error
				? query.error.message || defaultClinicI18nStore.t("nav.shiftEarningsLoadErr")
				: null,
		refetch: () => {
			void query.refetch();
		},
	};
}
