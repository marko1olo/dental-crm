/**
 * payroll.ts — Fastify API-маршруты расчета и закрытия зарплатной ведомости врачей (SSOT).
 * Декомпозирован в payrollModules/ в рамках Мандата 8b (ROT-009).
 */

import type { FastifyInstance } from "fastify";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../core/routeFactories.js";
import { requirePayoutAccess } from "./billingRoutes/payoutAccessService.js";
import { handleGetDoctorMyEarnings } from "./doctorMyEarningsHandler.js";
import { handleGetDoctorTodaySummary } from "./doctorPortal/todaySummaryHandler.js";
import {
	getPayrollCalculationsHandler,
	handleGetDoctorsList,
} from "./payrollModules/payrollCalculationsHandler.js";
import {
	payrollCalculationsQuerySchema,
	type PayrollCalculationsQuery,
} from "./payrollModules/payrollSchemas.js";
import {
	closeSettlementHandler,
	reopenSettlementHandler,
} from "./payrollModules/payrollSettlementHandlers.js";
import {
	LaterStatementExistsError,
	NoUnlockedCashBoxError,
	PayrollStatementConflictError,
} from "./payrollSettlementDbQueries.js";

export { payrollCalculationsQuerySchema, type PayrollCalculationsQuery };

export async function registerPayrollRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/doctors",
		permission: { anyOf: ["payroll.read", "payroll.read.own", "schedule.read", "clinical.read"] },
		authOptions: {
			requireStaffToken: true,
			missingOrgStatusCode: 401,
			missingOrgPayload: {
				error: "AuthRequired",
				message: "Не указан идентификатор организации",
			},
		},
		handler: ({ tx, request, reply }) => handleGetDoctorsList(request, reply, tx),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/payroll/calculations",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		handler: ({ tx, request, reply }) => getPayrollCalculationsHandler(request, reply, tx),
	});

	// 0-caller alias POST /api/v1/payroll/close-settlement removed (canonical: POST /api/doctor/close-settlement-period)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/doctor/close-settlement-period",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		onHandlerError: async (err, reply) => {
			if (err instanceof NoUnlockedCashBoxError || err instanceof PayrollStatementConflictError) {
				await reply.code(409).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: ({ tx, request, reply }) => closeSettlementHandler(request, reply, tx),
	});

	// 0-caller aliases /api/v1/payroll/reopen-settlement and /api/payroll/reopen-settlement removed
	// door-validation: none — валидация тела запроса делегирована в канонический reopenSettlementHandler (reopenSettlementSchema.safeParse)
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/doctor/settlement-period/reopen",
		permission: "payroll.read",
		authOptions: { requireStaffToken: true },
		idempotency: "required_header",
		onHandlerError: async (err, reply) => {
			if (err instanceof NoUnlockedCashBoxError || err instanceof LaterStatementExistsError) {
				await reply.code(409).send({
					error: err.code,
					message: err.message,
				});
				return true;
			}
			return false;
		},
		handler: async ({ tx, idempotencyKey, request, reply }) => {
			const payoutAccess = await requirePayoutAccess(request, reply);
			if (!payoutAccess) return;
			const organizationId = payoutAccess.organizationId;
			if (!organizationId) {
				return reply.code(403).send({ error: "TenantContextRequired", message: "Требуется контекст организации" });
			}
			return reopenSettlementHandler(request, reply, payoutAccess, idempotencyKey, tx);
		},
	});

	// Мобильный кошелек начислений врача (SSOT)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/doctor/my-earnings",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		handler: ({ tx, request, reply }) => handleGetDoctorMyEarnings(request, reply, tx),
	});

	// Живой счётчик заработка врача за смену (Doctor Today Earnings Hook)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/doctor-portal/today-summary",
		permission: { anyOf: ["payroll.read", "payroll.read.own", "clinical.read"] },
		authOptions: {
			requireStaffToken: true,
		},
		handler: ({ tx, request, reply }) => handleGetDoctorTodaySummary(request, reply, tx),
	});
}

export default registerPayrollRoutes;
