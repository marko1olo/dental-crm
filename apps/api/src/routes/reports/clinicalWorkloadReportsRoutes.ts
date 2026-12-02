/**
 * Маршруты отчётов по клинической загрузке: кресла, расписание, движение пациентов и воронка визитов.
 * Sweet Spot: 80-120 строк.
 */

import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import {
	appointmentFunnel,
	chairLoad,
	patientFlow,
	reminderEffect,
	scheduleLoad,
} from "../../services/reports/managerReports.js";
import { withTenantReportScope } from "./reportsShared.js";

const REPORT_ANALYTICS_AUTH_OPTIONS = {
	allowAdminSecretBypass: true,
	allowClinicTokenWithoutStaff: true,
	allowUnverifiedHeaderRead: true,
} as const;

export async function registerClinicalWorkloadReportsRoutes(app: FastifyInstance) {
	/**
	 * Загрузка стоматологических кресел клиники.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/chairs",
		permission: "analytics.read",
		authOptions: REPORT_ANALYTICS_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report chairs",
				async (resolved, scopedTx) => {
					const options: {
						minutesPerDay?: number;
						workingDaysPerWeek?: number;
					} = {};
					if (resolved.query.minutesPerDay !== undefined)
						options.minutesPerDay = resolved.query.minutesPerDay;
					if (resolved.query.workingDaysPerWeek !== undefined)
						options.workingDaysPerWeek = resolved.query.workingDaysPerWeek;
					const report = await chairLoad(resolved.scope, options, scopedTx);
					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						...report,
					};
				},
				{ tx },
			);
		},
	});

	/**
	 * Воронка первичных и повторных записей пациентов.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/appointments",
		permission: "analytics.read",
		authOptions: REPORT_ANALYTICS_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report appointments",
				async (resolved, scopedTx) => {
					const report = await appointmentFunnel(resolved.scope, scopedTx);
					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						...report,
					};
				},
				{ tx },
			);
		},
	});

	/**
	 * Эффективность напоминаний о визитах (доля неявок и подтверждений).
	 */
	defineTenantQuery(app, {
		path: "/api/reports/reminder-effect",
		permission: "analytics.read",
		authOptions: REPORT_ANALYTICS_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report reminder effect",
				async (resolved, scopedTx) => {
					const report = await reminderEffect(resolved.scope, scopedTx);
					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						...report,
					};
				},
				{ tx },
			);
		},
	});

	/**
	 * Движение пациентов: первичные, завершившие санацию, повторные.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/patient-flow",
		permission: "analytics.read",
		authOptions: REPORT_ANALYTICS_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report patient flow",
				async (resolved, scopedTx) => {
					const report = await patientFlow(resolved.scope, scopedTx);
					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						...report,
					};
				},
				{ tx },
			);
		},
	});

	/**
	 * Распределение загрузки расписания по дням недели и часам смен.
	 */
	defineTenantQuery(app, {
		path: "/api/reports/schedule-load",
		permission: "analytics.read",
		authOptions: REPORT_ANALYTICS_AUTH_OPTIONS,
		handler: async ({ tx, request, reply }) => {
			return withTenantReportScope(
				request,
				reply,
				"report schedule load",
				async (resolved, scopedTx) => {
					const report = await scheduleLoad(resolved.scope, scopedTx);
					return {
						period: { from: resolved.scope.from, to: resolved.scope.to },
						...report,
					};
				},
				{ tx },
			);
		},
	});
}
