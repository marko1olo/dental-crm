import {
	isDemoOrganizationId,
	todayDateKeyInTimeZone,
	tomorrowDateKeyInTimeZone,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../../accessGuard.js";
import { resolveConfiguredPublicBaseUrl } from "../../../../lib/publicOrigin.js";
import type { TenantDb } from "../../../../db/client.js";
import { withTenantReadCtx } from "../../../../db/rls.js";
import {
	createApiLogger,
	safeLogError,
} from "../../../../observability/logger.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../../../reports/managerReports/timezone.js";
import type {
	ChairOccupancyReportResult,
	DoctorMorningDigestResult,
	ExecutiveEveningReportResult,
	HallPatientsReportResult,
	InventoryShortageItem,
	LowInventoryAlertResult,
} from "../types.js";
import {
	type DigestAppointmentView,
	type ExecutiveEveningMetrics,
	formatDoctorMorningDigestResult,
	formatExecutiveEveningReportResult,
} from "./digestFormatters.pure.js";
import {
	type ChairOccupancyStat,
	DEMO_INVENTORY_SHORTAGES,
	formatChairOccupancyReportResult,
	formatHallPatientsReportResult,
	formatLowInventoryAlertResult,
	type HallPatientRowView,
} from "./digestOpsFormatters.pure.js";
import {
	fetchChairOccupancyInTx,
	fetchHallPatientsInTx,
	fetchLowInventoryShortagesInTx,
} from "./digestOpsRepo.js";
import {
	fetchDoctorMorningScheduleInTx,
	fetchExecutiveEveningMetricsInTx,
} from "./digestRepo.js";

const logger = createApiLogger("telegramStaffCockpitDigest");

function warnInvalidTimezone(err: unknown, timeZone: string): void {
	logger.warn(
		{ err: safeLogError(err), timeZone },
		"[digestBuilders] Invalid timezone, falling back to UTC time",
	);
}

export async function buildDoctorMorningDigest(params: {
	organizationId: string;
	doctorUserId: string;
	doctorName?: string;
	dateKey?: string;
	crmBaseUrl?: string;
	isTomorrow?: boolean;
	includeAllDoctors?: boolean;
	tx?: TenantDb;
}): Promise<DoctorMorningDigestResult> {
	const crmBaseUrl =
		resolveConfiguredPublicBaseUrl({
			explicitUrl: params.crmBaseUrl,
			allowLocalhostFallback: false,
			logger,
		}) ?? "";
	let targetDate =
		params.dateKey ||
		(params.isTomorrow
			? tomorrowDateKeyInTimeZone(DEFAULT_CLINIC_TIME_ZONE)
			: todayDateKeyInTimeZone(DEFAULT_CLINIC_TIME_ZONE));
	let doctorName = params.doctorName || "Доктор";
	let dbUnavailable = false;
	let appointmentList: DigestAppointmentView[] = [];

	const run = async (tx: TenantDb): Promise<void> => {
		const loaded = await fetchDoctorMorningScheduleInTx(tx, {
			organizationId: params.organizationId,
			doctorUserId: params.doctorUserId,
			doctorName: params.doctorName,
			dateKey: params.dateKey,
			isTomorrow: Boolean(params.isTomorrow),
			includeAllDoctors: Boolean(params.includeAllDoctors),
			onInvalidTimeZone: warnInvalidTimezone,
		});
		targetDate = loaded.targetDate;
		doctorName = loaded.doctorName;
		appointmentList = loaded.appointmentList;
	};

	try {
		if (params.tx) {
			await run(params.tx);
		} else {
			await withTenantReadCtx(params.organizationId, run);
		}
	} catch (err) {
		dbUnavailable = true;
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				doctorUserId: params.doctorUserId,
				targetDate,
			},
			"[buildDoctorMorningDigest] Failed to load doctor schedule from database",
		);
	}

	return formatDoctorMorningDigestResult({
		appointmentList,
		doctorName,
		targetDate,
		crmBaseUrl,
		isTomorrow: Boolean(params.isTomorrow),
		dbUnavailable,
		demoShowcase: isDemoShowcaseMode() && isDemoOrganizationId(params.organizationId),
	});
}

export async function buildExecutiveEveningReport(params: {
	organizationId: string;
	dateKey?: string;
	crmBaseUrl?: string;
	tx?: TenantDb;
}): Promise<ExecutiveEveningReportResult> {
	const crmBaseUrl =
		resolveConfiguredPublicBaseUrl({
			explicitUrl: params.crmBaseUrl,
			allowLocalhostFallback: false,
			logger,
		}) ?? "";
	let targetDate =
		params.dateKey || todayDateKeyInTimeZone(DEFAULT_CLINIC_TIME_ZONE);
	let dbUnavailable = false;
	let metrics: ExecutiveEveningMetrics = {
		totalRevenue: 0,
		cashRevenue: 0,
		cardRevenue: 0,
		sbpRevenue: 0,
		refundedRub: 0,
		netCashRub: 0,
		autopilotAttributedRub: 0,
		totalAppointments: 0,
		confirmedAppointments: 0,
		completedAppointments: 0,
		cancelledAppointments: 0,
		totalChairs: 0,
		bookedMinutes: 0,
	};

	const run = async (tx: TenantDb): Promise<void> => {
		const loaded = await fetchExecutiveEveningMetricsInTx(tx, {
			organizationId: params.organizationId,
			dateKey: params.dateKey,
		});
		targetDate = loaded.targetDate;
		metrics = loaded.metrics;
	};

	try {
		if (params.tx) {
			await run(params.tx);
		} else {
			await withTenantReadCtx(params.organizationId, run);
		}
	} catch (err) {
		dbUnavailable = true;
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				targetDate,
			},
			"[buildExecutiveEveningReport] Failed to load evening financial report from database",
		);
	}

	return formatExecutiveEveningReportResult({
		metrics,
		targetDate,
		crmBaseUrl,
		dbUnavailable,
		demoShowcase: isDemoShowcaseMode() && isDemoOrganizationId(params.organizationId),
	});
}

export async function buildLowInventoryAlert(params: {
	organizationId: string;
	items?: InventoryShortageItem[];
	crmBaseUrl?: string;
	tx?: TenantDb;
}): Promise<LowInventoryAlertResult> {
	const crmBaseUrl =
		resolveConfiguredPublicBaseUrl({
			explicitUrl: params.crmBaseUrl,
			allowLocalhostFallback: false,
			logger,
		}) ?? "";
	const hasExplicitItems = params.items !== undefined;
	let shortageItems: InventoryShortageItem[] = params.items
		? [...params.items]
		: [];
	let dbUnavailable = false;

	if (!hasExplicitItems) {
		const run = async (tx: TenantDb): Promise<void> => {
			shortageItems = await fetchLowInventoryShortagesInTx(
				tx,
				params.organizationId,
			);
		};
		try {
			if (params.tx) {
				await run(params.tx);
			} else {
				await withTenantReadCtx(params.organizationId, run);
			}
		} catch (err) {
			dbUnavailable = true;
			logger.warn(
				{
					err: safeLogError(err),
					organizationId: params.organizationId,
				},
				"[buildLowInventoryAlert] Failed to load inventory shortages from database",
			);
			if (isDemoShowcaseMode() && isDemoOrganizationId(params.organizationId)) {
				shortageItems = [...DEMO_INVENTORY_SHORTAGES];
			}
		}
	}

	return formatLowInventoryAlertResult({
		shortageItems,
		crmBaseUrl,
		dbUnavailable,
	});
}

export async function buildChairOccupancyReport(params: {
	organizationId: string;
	dateKey?: string;
	crmBaseUrl?: string;
	tx?: TenantDb;
}): Promise<ChairOccupancyReportResult> {
	const crmBaseUrl =
		resolveConfiguredPublicBaseUrl({
			explicitUrl: params.crmBaseUrl,
			allowLocalhostFallback: false,
			logger,
		}) ?? "";
	let targetDate =
		params.dateKey || todayDateKeyInTimeZone(DEFAULT_CLINIC_TIME_ZONE);
	let dbUnavailable = false;
	let totalChairs = 0;
	let totalBookedMinutes = 0;
	let perChairStats: ChairOccupancyStat[] = [];

	const run = async (tx: TenantDb): Promise<void> => {
		const loaded = await fetchChairOccupancyInTx(tx, {
			organizationId: params.organizationId,
			dateKey: params.dateKey,
		});
		targetDate = loaded.targetDate;
		totalChairs = loaded.totalChairs;
		totalBookedMinutes = loaded.totalBookedMinutes;
		perChairStats = loaded.perChairStats;
	};

	try {
		if (params.tx) {
			await run(params.tx);
		} else {
			await withTenantReadCtx(params.organizationId, run);
		}
	} catch (err: unknown) {
		dbUnavailable = true;
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				targetDate,
			},
			"[buildChairOccupancyReport] Failed to load chair occupancy from PG18",
		);
	}

	return formatChairOccupancyReportResult({
		targetDate,
		crmBaseUrl,
		totalChairs,
		totalBookedMinutes,
		perChairStats,
		dbUnavailable,
	});
}

export async function buildHallPatientsReport(params: {
	organizationId: string;
	dateKey?: string;
	crmBaseUrl?: string;
	tx?: TenantDb;
}): Promise<HallPatientsReportResult> {
	const crmBaseUrl =
		resolveConfiguredPublicBaseUrl({
			explicitUrl: params.crmBaseUrl,
			allowLocalhostFallback: false,
			logger,
		}) ?? "";
	let targetDate =
		params.dateKey || todayDateKeyInTimeZone(DEFAULT_CLINIC_TIME_ZONE);
	let dbUnavailable = false;
	let waiting: HallPatientRowView[] = [];
	let inChair: HallPatientRowView[] = [];

	const run = async (tx: TenantDb): Promise<void> => {
		const loaded = await fetchHallPatientsInTx(tx, {
			organizationId: params.organizationId,
			dateKey: params.dateKey,
			onInvalidTimeZone: warnInvalidTimezone,
		});
		targetDate = loaded.targetDate;
		waiting = loaded.waiting;
		inChair = loaded.inChair;
	};

	try {
		if (params.tx) {
			await run(params.tx);
		} else {
			await withTenantReadCtx(params.organizationId, run);
		}
	} catch (err: unknown) {
		dbUnavailable = true;
		logger.warn(
			{
				err: safeLogError(err),
				organizationId: params.organizationId,
				targetDate,
			},
			"[buildHallPatientsReport] Failed to load hall patients from PG18",
		);
	}

	return formatHallPatientsReportResult({
		targetDate,
		crmBaseUrl,
		waiting,
		inChair,
		dbUnavailable,
	});
}
