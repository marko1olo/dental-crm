/**
 * branchesRoutes.ts — API управления филиалами и отделениями сети клиник.
 *
 * Домен 30: Сеть клиник, Франшиза, Филиалы, Межфилиальный трансфер.
 * Мандаты 8e, 8n, 8x, 8bf, 8bg, 8bo, 8az.
 */

import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import * as schema from "../../db/schema.js";
import { requireSettingsMutationAccess } from "./helpers.js";

export const createBranchSchema = z
	.object({
		name: z.string().trim().min(1, "Наименование филиала обязательно").max(255),
		address: z.string().trim().max(500).nullable().optional(),
		phone: z.string().trim().max(80).nullable().optional(),
		timezone: z.string().trim().max(100).default("Europe/Samara"),
	})
	.strict();

export const updateBranchSchema = z
	.object({
		name: z.string().trim().min(1).max(255).optional(),
		address: z.string().trim().max(500).nullable().optional(),
		phone: z.string().trim().max(80).nullable().optional(),
		timezone: z.string().trim().max(100).optional(),
	})
	.strict();

export const branchIdParamSchema = z
	.object({
		id: z.string().uuid("Некорректный UUID филиала"),
	})
	.strict();

const branchAuthOptions = {
	allowClinicTokenWithoutStaff: true,
	allowAdminSecretBypass: true,
} as const;

const branchWritePermission = {
	customCheck: async (
		_principal: unknown,
		request: FastifyRequest,
		reply: FastifyReply,
	) => Boolean(await requireSettingsMutationAccess(request, reply)),
} as const;

export function registerBranchesRoutes(app: FastifyInstance): void {
	// GET /api/branches — Получение всех филиалов организации с подсчетом кресел
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/branches",
		permission: { anyOf: ["settings.read", "schedule.read", "clinical.read"] },
		authOptions: branchAuthOptions,
		handler: async ({ tx, organizationId: orgId, reply }) => {
			const branchRows = await tx
				.select({
					id: schema.clinics.id,
					organizationId: schema.clinics.organizationId,
					name: schema.clinics.name,
					address: schema.clinics.address,
					phone: schema.clinics.phone,
					timezone: schema.clinics.timezone,
					createdAt: schema.clinics.createdAt,
				})
				.from(schema.clinics)
				.where(eq(schema.clinics.organizationId, orgId))
				.orderBy(asc(schema.clinics.createdAt));

			// Подсчет активных кресел в каждом отделении
			const chairsCountRows = await tx
				.select({
					clinicId: schema.chairs.clinicId,
					count: sql<number>`count(*)::int`,
				})
				.from(schema.chairs)
				.where(
					and(
						eq(schema.chairs.organizationId, orgId),
						eq(schema.chairs.isActive, true),
					),
				)
				.groupBy(schema.chairs.clinicId);

			const chairCountMap = new Map<string, number>();
			for (const row of chairsCountRows) {
				if (row.clinicId) {
					chairCountMap.set(row.clinicId, Number(row.count) || 0);
				}
			}

			const branches = branchRows.map((b) => ({
				...b,
				chairCount: chairCountMap.get(b.id) ?? 0,
			}));

			reply.code(200);
			return {
				success: true,
				data: branches,
				total: branches.length,
			};
		},
	});

	// GET /api/branches/:id — Получение данных конкретного филиала
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/branches/:id",
		permission: { anyOf: ["settings.read", "schedule.read", "clinical.read"] },
		authOptions: branchAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedParams = branchIdParamSchema.safeParse(request.params);
			if (!parsedParams.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректный ID филиала.",
				};
			}

			const [branch] = await tx
				.select()
				.from(schema.clinics)
				.where(
					and(
						eq(schema.clinics.id, parsedParams.data.id),
						eq(schema.clinics.organizationId, orgId),
					),
				)
				.limit(1);

			if (!branch) {
				reply.code(404);
				return {
					error: "NotFound",
					message: "Филиал не найден.",
				};
			}

			const chairs = await tx
				.select()
				.from(schema.chairs)
				.where(
					and(
						eq(schema.chairs.clinicId, branch.id),
						eq(schema.chairs.organizationId, orgId),
					),
				);

			reply.code(200);
			return {
				success: true,
				data: {
					...branch,
					chairs,
					chairCount: chairs.filter((c) => c.isActive).length,
				},
			};
		},
	});

	// POST /api/branches — Создание нового филиала клиники
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/branches",
		permission: branchWritePermission,
		authOptions: branchAuthOptions,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
			if (!orgId) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}

			const parsed = createBranchSchema.safeParse(request.body);
			if (!parsed.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message:
						parsed.error.issues[0]?.message ||
						"Некорректные параметры филиала.",
				};
			}

			const { name, address, phone, timezone } = parsed.data;

			const [created] = await runWriteTx(async (tx) =>
				tx
					.insert(schema.clinics)
					.values({
						organizationId: orgId,
						name,
						address: address ?? null,
						phone: phone ?? null,
						timezone: timezone || "Europe/Samara",
					})
					.returning(),
			);

			reply.code(201);
			return {
				success: true,
				data: created,
			};
		},
	});

	// PATCH /api/branches/:id — Обновление филиала клиники
	defineStreamRoute(app, {
		method: "PATCH",
		path: "/api/branches/:id",
		permission: branchWritePermission,
		authOptions: branchAuthOptions,
		handler: async ({ organizationId: orgId, runWriteTx, request, reply }) => {
			if (!orgId) {
				reply.code(401);
				return { error: "AuthRequired", message: "Требуется авторизация." };
			}

			const parsedParams = branchIdParamSchema.safeParse(request.params);
			if (!parsedParams.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Некорректный ID филиала.",
				};
			}

			const parsedBody = updateBranchSchema.safeParse(request.body);
			if (!parsedBody.success) {
				reply.code(400);
				return {
					error: "ValidationError",
					message:
						parsedBody.error.issues[0]?.message ||
						"Некорректные параметры обновления.",
				};
			}

			const updateData: Partial<typeof schema.clinics.$inferInsert> = {};
			if (parsedBody.data.name !== undefined)
				updateData.name = parsedBody.data.name;
			if (parsedBody.data.address !== undefined)
				updateData.address = parsedBody.data.address;
			if (parsedBody.data.phone !== undefined)
				updateData.phone = parsedBody.data.phone;
			if (parsedBody.data.timezone !== undefined)
				updateData.timezone = parsedBody.data.timezone;

			if (Object.keys(updateData).length === 0) {
				reply.code(400);
				return {
					error: "ValidationError",
					message: "Нет данных для обновления.",
				};
			}

			const [updated] = await runWriteTx(async (tx) =>
				tx
					.update(schema.clinics)
					.set(updateData)
					.where(
						and(
							eq(schema.clinics.id, parsedParams.data.id),
							eq(schema.clinics.organizationId, orgId),
						),
					)
					.returning(),
			);

			if (!updated) {
				reply.code(404);
				return {
					error: "NotFound",
					message: "Филиал не найден.",
				};
			}

			reply.code(200);
			return {
				success: true,
				data: updated,
			};
		},
	});
}
