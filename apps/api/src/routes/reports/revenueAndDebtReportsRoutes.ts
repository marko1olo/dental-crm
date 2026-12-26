/**
 * Маршруты финансовых отчётов, выручки, дебиторской задолженности и сводки руководителя.
 * Sweet Spot: 100-150 строк.
 */

import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import { requireExecutiveAccess } from "../analytics/executiveAccessGuard.js";
import {
	appointmentFunnel,
	chairLoad,
	doctorPerformance,
	financialExecutiveSummary,
	patientFlow,
	receivables,
	reminderEffect,
	revenueTimeline,
} from "../../services/reports/managerReports.js";
import {
	badRequest,
	periodQuerySchema,
	withTenantReportScope,
} from "./reportsShared.js";

const EXECUTIVE_AUTH_OPTIONS = {
	allowClinicTokenWithoutStaff: true,
} as const;

const executivePermission = {
	customCheck: async (
		_principal: unknown,
		request: Parameters<typeof requireExecutiveAccess>[0],
		reply: Parameters<typeof requireExecutiveAccess>[1],
	) => Boolean(await requireExecutiveAccess(request, reply)),
};

export async function registerRevenueAndDebtReportsRoutes(app: FastifyInstance) {
	/**
	 * Динамика выручки за выбранный период с детализацией по дням, неделям или месяцам.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/revenue",
		permission: executivePermission,
		authOptions: EXECUTIVE_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report revenue",
				async (resolved, scopedTx) => {
					const report = await revenueTimeline(
						resolved.scope,
						resolved.query.granularity ?? "day",
						scopedTx,
					);
					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						...report,
					};
				},
				{ executivePnl: true, tx },
			);
		},
	});

	/**
	 * Сводный финансовый пульт руководителя: Выручка за период, наряды, средний чек и
	 * разбивка по реальным типам оплат (Наличные, Банковские карты, СБП QR, Депозиты).
	 */
	defineTenantQuery(app, {
		path: "/api/reports/financial-summary",
		permission: executivePermission,
		authOptions: EXECUTIVE_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report financial summary",
				async (resolved, scopedTx) => {
					const summary = await financialExecutiveSummary(resolved.scope, scopedTx);
					return {
						success: true,
						data: summary,
						...summary,
					};
				},
				{ executivePnl: true, tx },
			);
		},
	});

	/**
	 * Дебиторская задолженность пациентов на текущую дату отчёта.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/receivables",
		permission: executivePermission,
		authOptions: EXECUTIVE_AUTH_OPTIONS,
		handler: async ({ tx, organizationId, request, reply }) => {
			const parsed = periodQuerySchema.safeParse(request.query);
			if (!parsed.success)
				return badRequest(reply, "Проверьте параметры отчёта.");

			const options: { minDebtRub?: number; limit?: number } = {};
			if (parsed.data.minDebtRub !== undefined)
				options.minDebtRub = parsed.data.minDebtRub;
			if (parsed.data.limit !== undefined) options.limit = parsed.data.limit;

			return receivables(organizationId, options, tx);
		},
	});

	/**
	 * Единая сводка для руководителя: ключевые показатели клиники одним запросом.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/summary",
		permission: executivePermission,
		authOptions: EXECUTIVE_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report summary",
				async (resolved, scopedTx) => {
					// Sequential awaits keep all 7 reports serialized on the single PG18 transaction connection (pg v9 safe).
					const revenue = await revenueTimeline(
						resolved.scope,
						resolved.query.granularity ?? "day",
						scopedTx,
					);
					const doctors = await doctorPerformance(resolved.scope, scopedTx);
					const chairs = await chairLoad(resolved.scope, undefined, scopedTx);
					const funnel = await appointmentFunnel(resolved.scope, scopedTx);
					const flow = await patientFlow(resolved.scope, scopedTx);
					const debts = await receivables(resolved.scope.organizationId, undefined, scopedTx);
					const reminders = await reminderEffect(resolved.scope, scopedTx);

					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						revenue,
						doctors,
						chairs,
						appointments: funnel,
						reminderEffect: reminders,
						patientFlow: flow,
						receivables: {
							totalDebtRub: debts.totalDebtRub,
							byBucket: debts.byBucket,
							debtors: debts.rows.length,
							totalPrepaidRub: debts.totalPrepaidRub,
							prepayments: debts.prepayments,
						},
						isEmpty:
							revenue.isEmpty &&
							doctors.isEmpty &&
							chairs.isEmpty &&
							funnel.isEmpty &&
							flow.isEmpty,
					};
				},
				{ executivePnl: true, tx },
			);
		},
	});
}
