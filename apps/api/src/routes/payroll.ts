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

export { payrollCalculationsQuerySchema, type PayrollCalculationsQuery };

export async function registerPayrollRoutes(app: FastifyInstance): Promise<void> {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/doctors",
		permission: { anyOf: ["payroll.read", "payroll.read.own", "schedule.read", "clinical.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			missingOrgStatusCode: 401,
			missingOrgPayload: {
				error: "AuthRequired",
				message: "Не указан идентификатор организации",
			},
		},
		handler: ({ request, reply }) => handleGetDoctorsList(request, reply),
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/v1/payroll/calculations",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		handler: ({ request, reply }) => getPayrollCalculationsHandler(request, reply),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/v1/payroll/close-settlement",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: ({ request, reply }) => closeSettlementHandler(request, reply),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/doctor/close-settlement-period",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		idempotency: "optional_header",
		handler: ({ request, reply }) => closeSettlementHandler(request, reply),
	});

	const reopenPaths = [
		"/api/v1/payroll/reopen-settlement",
		"/api/payroll/reopen-settlement",
		"/api/doctor/settlement-period/reopen",
	];
	for (const routePath of reopenPaths) {
		// door-validation: none — валидация тела запроса делегирована в канонический reopenSettlementHandler (reopenSettlementSchema.safeParse)
		defineTenantMutation(app, {
			method: "POST",
			path: routePath,
			permission: "payroll.read",
			authOptions: { requireStaffToken: true },
			idempotency: "optional_header",
			handler: async ({ idempotencyKey, request, reply }) => {
				const payoutAccess = await requirePayoutAccess(request, reply);
				if (!payoutAccess) return;
				const organizationId = payoutAccess.organizationId;
				if (!organizationId) {
					return reply.code(403).send({ error: "TenantContextRequired", message: "Требуется контекст организации" });
				}
				return reopenSettlementHandler(request, reply, payoutAccess, idempotencyKey);
			},
		});
	}

	// Мобильный кошелек начислений врача (SSOT)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/doctor/my-earnings",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		handler: ({ request, reply }) => handleGetDoctorMyEarnings(request, reply),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/my-earnings",
		permission: { anyOf: ["payroll.read", "payroll.read.own"] },
		authOptions: { requireStaffToken: true },
		handler: ({ request, reply }) => handleGetDoctorMyEarnings(request, reply),
	});

	// Живой счётчик заработка врача за смену (Doctor Today Earnings Hook)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/doctor-portal/today-summary",
		permission: { anyOf: ["payroll.read", "payroll.read.own", "clinical.read"] },
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		handler: ({ request, reply }) => handleGetDoctorTodaySummary(request, reply),
	});
}

export default registerPayrollRoutes;
