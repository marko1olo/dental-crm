import { and, eq, gte, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicDayBoundsUtc,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import { resolveValidIanaTimeZone } from "@dental/shared";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { radiologyAiFindings, radiologyAiReports } from "../../db/schema.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";

function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

const ALLOWED_AI_DIAGNOSTICS_RANGES = new Set([
	"today",
	"yesterday",
	"week",
	"month",
	"last_month",
	"quarter",
	"last_3_months",
	"year",
	"this_year",
	"all",
]);

export function resolveAiDiagnosticsRangeUtc(
	range: string | undefined,
	ianaTz: string,
	now: Date = new Date(),
): { startDate?: Date | undefined; endDate?: Date | undefined } {
	if (!range || range === "all") return {};
	const tz = resolveValidIanaTimeZone(ianaTz || DEFAULT_CLINIC_TIMEZONE);
	const wall = getClinicWallClockParts(now, tz);
	if (range === "yesterday") {
		const prevUtc = new Date(Date.UTC(wall.year, wall.month - 1, wall.day - 1));
		const ymd = `${prevUtc.getUTCFullYear()}-${pad2(prevUtc.getUTCMonth() + 1)}-${pad2(prevUtc.getUTCDate())}`;
		const bounds = getClinicDayBoundsUtc(ymd, tz);
		return { startDate: bounds.startUtc, endDate: bounds.endUtc };
	}
	if (range === "today") {
		return { startDate: getClinicDayBoundsUtc(`${wall.year}-${pad2(wall.month)}-${pad2(wall.day)}`, tz).startUtc };
	}
	if (range === "week") {
		const isoWeekday = new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
		const daysSinceMonday = isoWeekday === 0 ? 6 : isoWeekday - 1;
		const mondayUtc = new Date(Date.UTC(wall.year, wall.month - 1, wall.day - daysSinceMonday));
		const mondayYmd = `${mondayUtc.getUTCFullYear()}-${pad2(mondayUtc.getUTCMonth() + 1)}-${pad2(mondayUtc.getUTCDate())}`;
		return { startDate: getClinicDayBoundsUtc(mondayYmd, tz).startUtc };
	}
	if (range === "month") {
		return { startDate: getClinicDayBoundsUtc(`${wall.year}-${pad2(wall.month)}-01`, tz).startUtc };
	}
	if (range === "last_month") {
		const prevYear = wall.month === 1 ? wall.year - 1 : wall.year;
		const prevMonth = wall.month === 1 ? 12 : wall.month - 1;
		const currentMonthStart = getClinicDayBoundsUtc(`${wall.year}-${pad2(wall.month)}-01`, tz).startUtc;
		return {
			startDate: getClinicDayBoundsUtc(`${prevYear}-${pad2(prevMonth)}-01`, tz).startUtc,
			endDate: new Date(currentMonthStart.getTime() - 1),
		};
	}
	if (range === "quarter") {
		const quarterStartMonth = Math.floor((wall.month - 1) / 3) * 3 + 1;
		return { startDate: getClinicDayBoundsUtc(`${wall.year}-${pad2(quarterStartMonth)}-01`, tz).startUtc };
	}
	if (range === "last_3_months") {
		const totalMonths = wall.year * 12 + (wall.month - 1) - 3;
		const startYear = Math.floor(totalMonths / 12);
		const startMonth = (totalMonths % 12) + 1;
		return { startDate: getClinicDayBoundsUtc(`${startYear}-${pad2(startMonth)}-01`, tz).startUtc };
	}
	if (range === "year" || range === "this_year") {
		return { startDate: getClinicDayBoundsUtc(`${wall.year}-01-01`, tz).startUtc };
	}
	return {};
}

export function resolveAiDiagnosticsRangeStartUtc(
	range: string | undefined,
	ianaTz: string,
	now: Date = new Date(),
): Date | undefined {
	return resolveAiDiagnosticsRangeUtc(range, ianaTz, now).startDate;
}

const diagnocatAnalyticsQuerySchema = z
	.object({
		range: z.string().trim().max(40).optional(),
	})
	.strict();

/**
 * Честный подсчет диагностических ИИ-осмотров и скрининга снимков (aiRadiologyFindings / aiDiagnosticReports).
 * Мандат 8ap: Ноль чужих брендов, только нейтральный клинический доменный контракт.
 * Запрещена подмена на visitsWithDiaryRow: если клиника не пользуется ИИ, честно возвращаем 0.
 */
export async function fetchAiDiagnosticStats(
	orgId: string,
	startDate?: Date,
	executor?: TenantDb,
	endDate?: Date,
): Promise<{
	reportsCount: number;
	findingsCount: number;
	aiExaminedCount: number;
}> {
	const runQuery = async (tx: TenantDb) => {
		const [aiReportsRow] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(radiologyAiReports)
			.where(
				and(
					eq(radiologyAiReports.organizationId, orgId),
					startDate ? gte(radiologyAiReports.createdAt, startDate) : undefined,
					endDate ? lte(radiologyAiReports.createdAt, endDate) : undefined,
				),
			);

		const [aiFindingsRow] = await tx
			.select({ count: sql<number>`count(distinct ${radiologyAiFindings.id})::int` })
			.from(radiologyAiFindings)
			.where(
				and(
					eq(radiologyAiFindings.organizationId, orgId),
					startDate ? gte(radiologyAiFindings.createdAt, startDate) : undefined,
					endDate ? lte(radiologyAiFindings.createdAt, endDate) : undefined,
				),
			);

		const reportsCount = Number(aiReportsRow?.count || 0);
		const findingsCount = Number(aiFindingsRow?.count || 0);
		const aiExaminedCount = Math.max(reportsCount, findingsCount);

		return {
			reportsCount,
			findingsCount,
			aiExaminedCount,
		};
	};

	if (executor) {
		return runQuery(executor);
	}
	return withTenantReadCtx(orgId, runQuery);
}

/** Алиас для обратной совместимости импортов */
export const fetchDiagnocatStats = fetchAiDiagnosticStats;

export async function registerDiagnocatAnalyticsRoutes(app: FastifyInstance) {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/analytics/ai-diagnostics",
		permission: { anyOf: ["analytics.read", "clinical.read"] },
		authOptions: {
			requireStaffToken: true,
			allowClinicTokenWithoutStaff: false,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedQuery = diagnocatAnalyticsQuerySchema.safeParse(
				request.query ?? {},
			);
			if (!parsedQuery.success) {
				return reply.code(400).send({
					success: false,
					error: "ValidationError",
					message: "Некорректные параметры фильтра статистики.",
					details: parsedQuery.error.issues,
				});
			}

			try {
				const { range } = parsedQuery.data;
				if (range !== undefined && range !== "" && !ALLOWED_AI_DIAGNOSTICS_RANGES.has(range)) {
					return reply.code(400).send({
						success: false,
						error: "ValidationError",
						message: `Неизвестный период «${range}». Допустимы: today, yesterday, week, month, last_month, quarter, last_3_months, year, this_year, all.`,
					});
				}
				const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
				const { startDate, endDate } = resolveAiDiagnosticsRangeUtc(range || undefined, tz, new Date());

				const stats = await fetchAiDiagnosticStats(orgId, startDate, tx, endDate);

				return {
					success: true,
					data: stats,
				};
			} catch (e) {
				request.log.error({ err: e }, "Не удалось загрузить статистику анализа снимков");
				return reply.code(503).send({
					success: false,
					error: "AiDiagnosticsAnalyticsUnavailable",
					message: "Не удалось загрузить сводку по анализу снимков.",
				});
			}
		},
	});
}

export const registerDiagnocatRoutes = registerDiagnocatAnalyticsRoutes;
