/**
 * accountingPeriodsRoutes.ts — Маршруты управления отчётными финансовыми периодами (B3-B).
 */

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation, defineTenantQuery } from "../core/routeFactories.js";
import { users } from "../db/schema.js";
import { OWNER_ADMIN_ROLES } from "../security/identity.js";
import { and, eq } from "drizzle-orm";
import {
	closeAccountingPeriodInDb,
	listAccountingPeriodsInDb,
	reopenAccountingPeriodInDb,
} from "../services/finance/accountingPeriodsService.js";

const PERIOD_AUTH_OPTIONS = {
	requireStaffToken: true,
} as const;

const PERIOD_ADMIN_ROLE_SET: ReadonlySet<string> = new Set(OWNER_ADMIN_ROLES);

function isPeriodAdminRole(role: string | null | undefined): boolean {
	return typeof role === "string" && PERIOD_ADMIN_ROLE_SET.has(role.toLowerCase());
}

const periodMutationBodySchema = z
	.object({
		periodMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Ожидается формат YYYY-MM (месяц 01–12)"),
		notes: z.string().max(1000).optional().nullable(),
	})
	.strict();

const listPeriodsQuerySchema = z.object({}).strict();

async function resolveVerifiedActorUserId(
	tx: Parameters<typeof listAccountingPeriodsInDb>[0],
	organizationId: string,
	rawUserId: string | null | undefined,
): Promise<string | null> {
	if (
		!rawUserId ||
		!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawUserId)
	) {
		return null;
	}
	const [row] = await tx
		.select({ id: users.id })
		.from(users)
		.where(and(eq(users.id, rawUserId), eq(users.organizationId, organizationId)))
		.limit(1);
	return row?.id ?? null;
}

export async function registerAccountingPeriodsRoutes(app: FastifyInstance): Promise<void> {
	const registerList = (path: string) => {
		defineTenantQuery(app, {
			path,
			permission: "finance.read",
			authOptions: PERIOD_AUTH_OPTIONS,
			query: async ({ tx, principal, request, reply }) => {
				const parsed = listPeriodsQuerySchema.safeParse(request.query ?? {});
				if (!parsed.success) {
					reply.status(400);
					return { error: "ValidationError", message: "Некорректные параметры запроса." };
				}
				const periods = await listAccountingPeriodsInDb(tx, principal.organizationId);
				return { success: true, data: periods };
			},
		});
	};

	const registerClose = (path: string) => {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: PERIOD_AUTH_OPTIONS,
			idempotency: "required_header",
			execute: async ({ tx, principal, request, reply }) => {
				if (!isPeriodAdminRole(principal.role)) {
					reply.status(403);
					return {
						error: "PermissionDenied",
						permission: "finance.accounting_periods.close",
						role: principal.role,
						message: "Закрытие отчётного периода доступно только владельцу или администратору клиники.",
					};
				}
				const parsed = periodMutationBodySchema.safeParse(request.body ?? {});
				if (!parsed.success) {
					reply.status(400);
					return {
						error: "ValidationError",
						message: "Некорректные данные отчётного периода.",
						details: parsed.error.issues,
					};
				}
				const actorUserId = await resolveVerifiedActorUserId(
					tx,
					principal.organizationId,
					typeof principal.userId === "string" ? principal.userId : null,
				);
				const period = await closeAccountingPeriodInDb(tx, {
					organizationId: principal.organizationId,
					periodMonth: parsed.data.periodMonth,
					actorUserId,
					notes: parsed.data.notes ?? null,
				});
				return { success: true, data: period };
			},
		});
	};

	const registerReopen = (path: string) => {
		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: PERIOD_AUTH_OPTIONS,
			idempotency: "required_header",
			execute: async ({ tx, principal, request, reply }) => {
				if (!isPeriodAdminRole(principal.role)) {
					reply.status(403);
					return {
						error: "PermissionDenied",
						permission: "finance.accounting_periods.reopen",
						role: principal.role,
						message: "Переоткрытие отчётного периода доступно только владельцу или администратору клиники.",
					};
				}
				const parsed = periodMutationBodySchema.safeParse(request.body ?? {});
				if (!parsed.success) {
					reply.status(400);
					return {
						error: "ValidationError",
						message: "Некорректные данные отчётного периода.",
						details: parsed.error.issues,
					};
				}
				const actorUserId = await resolveVerifiedActorUserId(
					tx,
					principal.organizationId,
					typeof principal.userId === "string" ? principal.userId : null,
				);
				const period = await reopenAccountingPeriodInDb(tx, {
					organizationId: principal.organizationId,
					periodMonth: parsed.data.periodMonth,
					actorUserId,
					notes: parsed.data.notes ?? null,
				});
				return { success: true, data: period };
			},
		});
	};

	registerList("/api/finance/accounting-periods");
	registerClose("/api/finance/accounting-periods/close");
	registerReopen("/api/finance/accounting-periods/reopen");
}
