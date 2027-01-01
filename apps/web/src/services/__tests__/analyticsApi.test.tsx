import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidUuid } from "@dental/shared";
import { AnalyticsInsightsPanel } from "../../components/analytics/AnalyticsInsightsPanel";
import { AnalyticsForecastLtvSubtab } from "../../components/analytics/insights/AnalyticsForecastLtvSubtab";
import { HttpResponseError } from "../../lib/apiResponseHandler";
import {
	buildReportPeriodSearchParams,
	fetchAiDiagnosticsAnalyticsApi,
	fetchAnalyticsDashboardApi,
	fetchAppointmentFunnelReportApi,
	fetchCashflowForecastApi,
	fetchChairLoadReportApi,
	fetchChairUtilizationAnalyticsApi,
	fetchCohortsLtvApi,
	fetchDoctorPerformanceReportApi,
	fetchFinancialSummaryReportApi,
	fetchFraudAuditAlertsApi,
	fetchPatientFlowReportApi,
	fetchRebookingConversionApi,
	fetchReminderEffectReportApi,
	fetchRevenueTimelineReportApi,
	fetchScheduleLoadReportApi,
	fetchUnitEconomicsApi,
	recomputeAnalyticsWarehouseApi,
	recordRebookingConversionApi,
	resolveFraudAuditAlertApi,
	runFraudAuditScanApi,
} from "../analyticsApi";

interface CapturedCall {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function toHeaderRecord(raw: HeadersInit | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!raw) return out;
	if (raw instanceof Headers) {
		raw.forEach((v, k) => {
			out[k.toLowerCase()] = v;
		});
		return out;
	}
	if (Array.isArray(raw)) {
		for (const [k, v] of raw) {
			out[k.toLowerCase()] = v;
		}
		return out;
	}
	for (const [k, v] of Object.entries(raw)) {
		if (typeof v === "string") {
			out[k.toLowerCase()] = v;
		}
	}
	return out;
}

function installFetchMock(
	handler: (call: CapturedCall) => Response | Promise<Response>,
): CapturedCall[] {
	const calls: CapturedCall[] = [];
	globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headers = toHeaderRecord(init?.headers);
		const body = typeof init?.body === "string" ? init.body : null;
		const call: CapturedCall = { url, method, headers, body };
		calls.push(call);
		return handler(call);
	};
	return calls;
}

function jsonResponse(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("analyticsApi canonical client (Batch 10A)", () => {
	test("buildReportPeriodSearchParams translates custom/all to bounded <=395d range (< MAX_PERIOD_DAYS=400) and yesterday to single day", () => {
		const customParams = buildReportPeriodSearchParams({
			period: "custom",
			clinicTimezone: "Asia/Vladivostok",
		});
		const fromIso = customParams.get("from") ?? "";
		const toIso = customParams.get("to") ?? "";
		assert.match(fromIso, /^\d{4}-\d{2}-\d{2}$/);
		assert.match(toIso, /^\d{4}-\d{2}-\d{2}$/);
		assert.notEqual(fromIso, "1970-01-01", "Legacy /api/reports/* rejects >400 days with HTTP 400");
		const spanDays = Math.round(
			(Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000,
		);
		assert.ok(spanDays > 300 && spanDays <= 395, `Expected spanDays in (300, 395], got ${spanDays}`);
		assert.equal(customParams.get("period"), null);

		const allParams = buildReportPeriodSearchParams({
			period: "all",
			clinicTimezone: "Europe/Moscow",
		});
		assert.match(allParams.get("from") ?? "", /^\d{4}-\d{2}-\d{2}$/);
		assert.match(allParams.get("to") ?? "", /^\d{4}-\d{2}-\d{2}$/);
		assert.equal(allParams.get("period"), null);

		const yestParams = buildReportPeriodSearchParams({
			period: "yesterday",
			clinicTimezone: "Europe/Moscow",
		});
		assert.match(yestParams.get("from") ?? "", /^\d{4}-\d{2}-\d{2}$/);
		assert.equal(yestParams.get("from"), yestParams.get("to"));
		assert.equal(yestParams.get("period"), null);

		const monthParams = buildReportPeriodSearchParams({
			period: "month",
			granularity: "week",
		});
		assert.equal(monthParams.get("period"), "month");
		assert.equal(monthParams.get("granularity"), "week");
	});

	test("all 8 /api/reports/* endpoints send clean GET requests and unwrap/validate contracts", async () => {
		const calls = installFetchMock((call) => {
			if (call.url.startsWith("/api/reports/financial-summary")) {
				return jsonResponse({
					success: true,
					data: {
						totalRevenueRub: 12000,
						totalRevenueKopecks: "1200000",
						cashInflowRub: 10000,
						cashInflowKopecks: 1000000,
						depositRealizedRub: 2000,
						depositRealizedKopecks: 200000,
						invoicesCount: 4,
						totalInvoicedRub: 12000,
						totalInvoicedKopecks: 1200000,
						averageCheckRub: 3000,
						averageCheckKopecks: 300000,
						paymentBreakdown: {
							cash: { method: "cash", label: "Наличные", amountRub: 4000, amountKopecks: 400000, percent: 33.3, count: 2 },
							card: { method: "card", label: "Карта", amountRub: 6000, amountKopecks: 600000, percent: 50, count: 1 },
							sbp: { method: "sbp", label: "СБП", amountRub: 0, amountKopecks: 0, percent: 0, count: 0 },
							deposit: { method: "deposit", label: "Аванс", amountRub: 2000, amountKopecks: 200000, percent: 16.7, count: 1 },
						},
						isEmpty: false,
					},
				});
			}
			if (call.url.startsWith("/api/reports/revenue")) {
				return jsonResponse({
					period: { from: "2026-12-01", to: "2026-12-22" },
					granularity: "day",
					points: [{ bucket: "2026-12-20", revenueRub: 5000, revenueKopecks: 500000, paymentCount: 2, payingPatients: 2 }],
					totalRub: 5000,
					totalKopecks: 500000,
					isEmpty: false,
				});
			}
			if (call.url.startsWith("/api/reports/doctors")) {
				return jsonResponse({
					rows: [
						{
							doctorUserId: "doc-1",
							doctorName: "Иванов И.И.",
							revenueRub: 9000,
							revenueKopecks: 900000,
							appointmentsTotal: 5,
							appointmentsCompleted: 4,
							appointmentsCancelled: 1,
							appointmentsNoShow: 0,
							completionRate: 0.8,
							noShowRate: 0,
							averageTicketRub: 2250,
							averageTicketKopecks: 225000,
							marginRub: null,
						},
					],
					unattributedRevenueRub: 0,
					attributionNote: "Все платежи привязаны",
					isEmpty: false,
				});
			}
			if (call.url.startsWith("/api/reports/chairs")) {
				return jsonResponse({
					rows: [{ chairId: "ch-1", chairName: "Кресло 1", appointments: 8, bookedMinutes: 480, utilization: 0.72 }],
					basis: { workingDays: 20, minutesPerDay: 480, totalMinutesPerChair: 9600, note: "20 смен" },
					isEmpty: false,
				});
			}
			if (call.url.startsWith("/api/reports/appointments")) {
				return jsonResponse({
					byStatus: { completed: 10, cancelled: 2 },
					total: 12,
					arrivalRate: 0.83,
					completionRate: 0.83,
					cancellationRate: 0.17,
					noShowRate: 0,
					lostAppointments: 2,
					isEmpty: false,
				});
			}
			if (call.url.startsWith("/api/reports/patient-flow")) {
				return jsonResponse({
					points: [{ bucket: "2026-12-20", newPatients: 3, returningPatients: 7 }],
					newTotal: 3,
					returningTotal: 7,
					isEmpty: false,
				});
			}
			if (call.url.startsWith("/api/reports/schedule-load")) {
				return jsonResponse({
					cells: [{ weekday: 2, hour: 11, appointments: 4, bookedMinutes: 240 }],
					busiestWeekday: 2,
					busiestHour: 11,
					isEmpty: false,
				});
			}
			if (call.url.startsWith("/api/reports/reminder-effect")) {
				return jsonResponse({
					reminded: { appointments: 20, completed: 19, cancelled: 1, noShow: 0, lost: 1, lostRate: 0.05 },
					notReminded: { appointments: 15, completed: 11, cancelled: 2, noShow: 2, lost: 4, lostRate: 0.27 },
					lostRateDifference: 0.22,
					caveat: "Сравнение наблюдательное.",
					smallestGroupSize: 15,
					enoughData: true,
					isEmpty: false,
				});
			}
			return jsonResponse({ message: "Unexpected URL" }, 404);
		});

		const fin = await fetchFinancialSummaryReportApi({ period: "month" });
		assert.equal(fin.totalRevenueKopecks, 1_200_000);
		assert.equal(fin.invoicesCount, 4);

		const rev = await fetchRevenueTimelineReportApi({ period: "month", granularity: "day" });
		assert.equal(rev.points.length, 1);
		assert.equal(rev.totalKopecks, 500_000);

		const docs = await fetchDoctorPerformanceReportApi({ period: "month" });
		assert.equal(docs.rows[0]?.doctorName, "Иванов И.И.");

		const chairs = await fetchChairLoadReportApi({ period: "month", minutesPerDay: 480 });
		assert.equal(chairs.rows[0]?.chairName, "Кресло 1");

		const appts = await fetchAppointmentFunnelReportApi({ period: "month" });
		assert.equal(appts.total, 12);

		const flow = await fetchPatientFlowReportApi({ period: "month" });
		assert.equal(flow.newTotal, 3);
		assert.equal(flow.returningTotal, 7);

		const sched = await fetchScheduleLoadReportApi({ period: "month" });
		assert.equal(sched.busiestWeekday, 2);
		assert.equal(sched.busiestHour, 11);

		const rem = await fetchReminderEffectReportApi({ period: "month" });
		assert.equal(rem.enoughData, true);
		assert.equal(rem.smallestGroupSize, 15);

		assert.equal(calls.length, 8);
		for (const call of calls) {
			assert.equal(call.method, "GET");
			assert.equal(call.headers["x-dente-admin-secret"], undefined);
		}
	});

	test("all /api/analytics/* GET endpoints and 4 POST/PATCH mutations send UUIDv7 Idempotency-Key and strip admin secret", async () => {
		const calls = installFetchMock((call) => {
			if (call.url.startsWith("/api/analytics/dashboard")) {
				return jsonResponse({
					success: true,
					data: {
						kpis: {
							totalPatients: 25,
							totalRevenue: 45000,
							totalRevenueKopecks: 4500000,
							totalAppointments: 40,
							averageCheck: 1800,
							averageCheckKopecks: 180000,
							primaryPatientsCount: 10,
							repeatPatientsCount: 15,
							chairOccupancyRatePercent: 74,
						},
						planFunnelJson: [{ name: "Утверждён", value: 8 }],
						tierAcceptance: {
							totalConsultations: 10,
							consultationToPlanConversionPercent: 80,
							totalPlansCount: 10,
							acceptedPlansCount: 8,
							overallAcceptancePercent: 80,
							tiers: [],
						},
						isEmpty: false,
					},
				});
			}
			if (call.url.startsWith("/api/analytics/cashflow/forecast")) {
				return jsonResponse({
					ok: true,
					horizonDays: 60,
					clinicId: null,
					timezone: "Europe/Moscow",
					openingCashBalanceKopecks: 500000,
					totalExpectedInflowKopecks: 2000000,
					totalExpectedOutflowKopecks: 1200000,
					projectedClosingBalanceKopecks: 1300000,
					cashGapDates: [],
					dailyBuckets: [],
				});
			}
			if (call.url.startsWith("/api/analytics/cohorts/ltv")) {
				return jsonResponse({
					ok: true,
					timezone: "Europe/Moscow",
					clinicId: null,
					fromYm: null,
					toYm: null,
					cohorts: [
						{
							cohortYm: "2026-11",
							patientsCount: 12,
							returnedPatientsCount: 6,
							retentionRateBps: 5000,
							totalRevenueKopecks: 2400000,
							ltvM1Kopecks: 100000,
							ltvM3Kopecks: 150000,
							ltvM6Kopecks: 180000,
							ltvM12Kopecks: 200000,
						},
					],
				});
			}
			if (call.url.startsWith("/api/analytics/unit-economics")) {
				return jsonResponse({
					ok: true,
					data: {
						summary: {
							visitsCount: 5,
							totalChairMinutes: 300,
							grossBilledKopecks: 1000000,
							discountKopecks: 50000,
							netPaidKopecks: 950000,
							materialsBomKopecks: 100000,
							implantsLotKopecks: 0,
							labCostKopecks: 0,
							acquiringFeeKopecks: 15000,
							estimatedTaxKopecks: 57000,
							payrollCostKopecks: 250000,
							netContributionKopecks: 528000,
							averageMarginBps: 5558,
							chairHourContributionKopecks: 105600,
							lossVisitsCount: 0,
							softNegativeVisitsCount: 0,
						},
						groupBy: "chair",
						breakdown: [],
					},
				});
			}
			if (call.url.startsWith("/api/analytics/utilization")) {
				return jsonResponse({
					success: true,
					data: {
						chairUtilizationJson: [],
						chairOccupancyRatePercent: 71.5,
						chairHourlyCostRub: 3200,
						chairHourlyNominalCostRub: 2400,
						chairHourlyCostKopecks: 320000,
					},
				});
			}
			if (call.url.startsWith("/api/analytics/ai-diagnostics")) {
				return jsonResponse({
					success: true,
					data: { reportsCount: 7, findingsCount: 14, aiExaminedCount: 14 },
				});
			}
			if (call.url.startsWith("/api/analytics/fraud-audit/alerts") && call.method === "GET") {
				return jsonResponse({
					ok: true,
					alerts: [
						{
							id: "01950000-0000-7000-8000-000000000001",
							ruleCode: "completed_visit_zero_billing",
							severity: "high",
							entityType: "visit",
							estimatedExposureKopecks: "450000",
							status: "open",
						},
					],
				});
			}
			if (call.url === "/api/analytics/fraud-audit/scan" && call.method === "POST") {
				return jsonResponse({
					ok: true,
					scannedRules: 9,
					alertsDetected: 2,
					alertsInserted: 1,
				});
			}
			if (
				call.url === "/api/analytics/fraud-audit/alerts/01950000-0000-7000-8000-000000000001/resolve" &&
				call.method === "PATCH"
			) {
				return jsonResponse({
					ok: true,
					alert: {
						id: "01950000-0000-7000-8000-000000000001",
						ruleCode: "completed_visit_zero_billing",
						severity: "high",
						entityType: "visit",
						estimatedExposureKopecks: 450000,
						status: "resolved",
						resolutionNote: "Проверено",
					},
				});
			}
			if (call.url.startsWith("/api/analytics/rebooking-conversion") && call.method === "GET") {
				return jsonResponse({
					success: true,
					data: {
						summary: {
							totalCompletedVisits: 10,
							totalRebookings: 8,
							rebookingRate: 80,
							doctorRebookingsCount: 7,
							adminRebookingsCount: 1,
							chairsideRetentionRate: 70,
							isEmpty: false,
						},
						byStaff: [],
						events: [],
					},
				});
			}
			if (call.url === "/api/analytics/rebooking-conversion" && call.method === "POST") {
				return jsonResponse(
					{
						success: true,
						data: { id: "rb-1" },
						attribution: {
							timeDeltaMinutes: 5,
							creditedRole: "doctor",
							attributionReason: "chairside_rebooking_under_15m",
						},
					},
					201,
				);
			}
			if (call.url === "/api/analytics/warehouse/recompute" && call.method === "POST") {
				return jsonResponse({
					ok: true,
					rowsUpserted: 14,
					timezone: "Europe/Moscow",
				});
			}
			return jsonResponse({ message: `Unexpected ${call.method} ${call.url}` }, 404);
		});

		const dash = await fetchAnalyticsDashboardApi({ range: "month" });
		assert.equal(dash.kpis.totalRevenueKopecks, 4_500_000);

		const cf = await fetchCashflowForecastApi({ horizonDays: 60 });
		assert.equal(cf.horizonDays, 60);
		assert.equal(cf.projectedClosingBalanceKopecks, 1_300_000);

		const ltv = await fetchCohortsLtvApi({});
		assert.equal(ltv.cohorts[0]?.ltvM12Kopecks, 200_000);

		const ue = await fetchUnitEconomicsApi({ groupBy: "chair" });
		assert.equal(ue.summary.netContributionKopecks, 528_000);

		const util = await fetchChairUtilizationAnalyticsApi({ range: "month" });
		assert.equal(util.chairHourlyCostKopecks, 320_000);

		const ai = await fetchAiDiagnosticsAnalyticsApi({ range: "month" });
		assert.equal(ai.aiExaminedCount, 14);

		const alerts = await fetchFraudAuditAlertsApi({ status: "open" });
		assert.equal(alerts[0]?.estimatedExposureKopecks, 450_000);

		const scan = await runFraudAuditScanApi(
			{ lookbackDays: 30 },
			{ headers: { "x-dente-admin-secret": "must-be-stripped" } },
		);
		assert.equal(scan.scannedRules, 9);

		const resolved = await resolveFraudAuditAlertApi(
			"01950000-0000-7000-8000-000000000001",
			{ status: "resolved", resolutionNote: "Проверено" },
		);
		assert.equal(resolved.status, "resolved");

		const rebookGet = await fetchRebookingConversionApi({ range: "month" });
		assert.equal(rebookGet.summary?.rebookingRate, 80);

		const rebookPost = await recordRebookingConversionApi({
			patientName: "Петрова Анна",
			rebookedBy: "Д-р Смирнова",
			timeDeltaMinutes: 5,
			appointmentDate: "2026-12-22",
		});
		assert.equal(rebookPost.attribution?.creditedRole, "doctor");

		const recompute = await recomputeAnalyticsWarehouseApi({
			fromDate: "2026-12-01",
			toDate: "2026-12-22",
		});
		assert.equal(recompute.rowsUpserted, 14);

		const mutationCalls = calls.filter((c) => c.method === "POST" || c.method === "PATCH");
		assert.equal(mutationCalls.length, 4);
		for (const mCall of mutationCalls) {
			const idem = mCall.headers["idempotency-key"];
			assert.ok(idem && isValidUuid(idem), `Mutation ${mCall.method} ${mCall.url} must send valid UUIDv7 Idempotency-Key`);
			assert.equal(mCall.headers["x-dente-admin-secret"], undefined);
		}
	});

	test("negative paths: HTTP 403/500, corrupted JSON, schema drift, and client-side validation reject strictly", async () => {
		const calls = installFetchMock((call) => {
			if (call.url.startsWith("/api/analytics/cashflow/forecast")) {
				return jsonResponse({ message: "SQLSTATE 42501 internal crash" }, 500);
			}
			if (call.url.startsWith("/api/reports/revenue")) {
				return new Response("{bad-json", {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}
			if (call.url.startsWith("/api/analytics/ai-diagnostics")) {
				return jsonResponse({ success: true, data: { unexpectedField: true } }, 200);
			}
			return jsonResponse({ message: "Forbidden" }, 403);
		});

		await assert.rejects(
			() => fetchCashflowForecastApi({ horizonDays: 30 }),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 500);
				assert.equal(err.message.includes("SQLSTATE"), false);
				return true;
			},
		);

		await assert.rejects(
			() => fetchRevenueTimelineReportApi({ period: "month" }),
			(err: unknown) => err instanceof HttpResponseError && err.message.includes("повреждённый ответ"),
		);

		await assert.rejects(
			() => fetchAiDiagnosticsAnalyticsApi({ range: "month" }),
			(err: unknown) => err instanceof HttpResponseError && err.message.includes("неожиданный формат"),
		);

		const callsBeforeInvalid = calls.length;
		await assert.rejects(
			() => resolveFraudAuditAlertApi("   ", { status: "resolved", resolutionNote: "Ок" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		await assert.rejects(
			() => resolveFraudAuditAlertApi("id-1", { status: "resolved", resolutionNote: "x" }),
			(err: unknown) => err instanceof HttpResponseError && err.status === 400,
		);
		assert.equal(calls.length, callsBeforeInvalid, "Invalid resolve inputs must fail fast without network call");
	});

	test("tierAcceptance nullable ratios pass analyticsApiSchemas validation without crashing", async () => {
		installFetchMock((call) => {
			if (call.url.startsWith("/api/analytics/dashboard")) {
				return jsonResponse({
					success: true,
					data: {
						kpis: {
							totalPatients: 0,
							totalRevenue: 0,
							totalRevenueKopecks: 0,
							totalAppointments: 0,
							averageCheck: 0,
							averageCheckKopecks: 0,
							primaryPatientsCount: 0,
							repeatPatientsCount: 0,
							chairOccupancyRatePercent: 0,
						},
						planFunnelJson: [],
						tierAcceptance: {
							totalConsultations: 0,
							consultationToPlanConversionPercent: null,
							totalPlansCount: 0,
							acceptedPlansCount: 0,
							overallAcceptancePercent: null,
							tiers: [
								{
									tier: "basic",
									label: "Базовый",
									totalPlans: 0,
									acceptedPlans: 0,
									acceptanceRatePercent: null,
									totalKopecks: 0,
								},
							],
						},
						isEmpty: true,
					},
				});
			}
			return jsonResponse({ message: "Unexpected" }, 404);
		});
		const dash = await fetchAnalyticsDashboardApi({ range: "month" });
		assert.equal(dash.tierAcceptance?.overallAcceptancePercent, null);
		assert.equal(dash.tierAcceptance?.consultationToPlanConversionPercent, null);
		assert.equal(dash.tierAcceptance?.tiers[0]?.acceptanceRatePercent, null);
	});

	test("AnalyticsInsightsPanel enforces RBAC (0px PnL/fraud for non-financial roles) and solo_doctor isolation", () => {
		const nonFinancialHtml = renderToStaticMarkup(
			React.createElement(AnalyticsInsightsPanel, {
				period: "month",
				showFinancialTab: false,
				isSoloDoctor: false,
			}),
		);
		assert.ok(nonFinancialHtml.includes('data-testid="analytics-insights-panel"'));
		assert.equal(nonFinancialHtml.includes('data-testid="insights-subtab-forecast"'), false);
		assert.equal(nonFinancialHtml.includes('data-testid="insights-subtab-fraud"'), false);
		assert.equal(nonFinancialHtml.includes('data-testid="analytics-reports-financial-block"'), false);

		const ownerHtml = renderToStaticMarkup(
			React.createElement(AnalyticsInsightsPanel, {
				period: "month",
				showFinancialTab: true,
				isSoloDoctor: false,
			}),
		);
		assert.ok(ownerHtml.includes('data-testid="insights-subtab-overview"'));
		assert.ok(ownerHtml.includes('data-testid="insights-subtab-forecast"'));
		assert.ok(ownerHtml.includes('data-testid="insights-subtab-fraud"'));
		assert.ok(ownerHtml.includes('data-testid="analytics-reports-financial-block"'));
		assert.equal(/\sdisabled(?==|[\s>])/.test(ownerHtml), false);

		const soloForecastHtml = renderToStaticMarkup(
			React.createElement(AnalyticsForecastLtvSubtab, { isSoloDoctor: true }),
		);
		assert.equal(soloForecastHtml.includes("По врачам"), false);
		assert.ok(soloForecastHtml.includes("По направлениям"));
		assert.ok(soloForecastHtml.includes("Пересчитать витрину"));
		assert.equal(/\sdisabled(?==|[\s>])/.test(soloForecastHtml), false);
	});
});
