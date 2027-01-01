/**
 * marketingPromoHandlers.ts — Обработчики маршрутов акций и рекламных каналов Fastify.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isDemoOrganizationId } from "@dental/shared";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../../core/routeFactories.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import { organizations } from "../../../db/schema.js";
import type { VerifiedPrincipal } from "../../../security/unifiedAuthPerimeter.js";
import { roleHasPermissionWithOverrides } from "../../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../../security/permissionsModules/permissionGuards.js";
import {
	marketingPromoSchema,
	type StoredMarketingPromo,
} from "./marketingPromoSchemas.js";
import {
	DEFAULT_SERVER_MARKETING_PROMOS,
	readOrSeedOrganizationPromos,
} from "./marketingPromoDefaults.js";
import { isDemoShowcaseMode } from "../../../security/bypass.js";
import {
	MARKETING_ALLOWED_ROLES,
	checkMarketingWritePrincipalAccess,
} from "../marketingAccessGuard.js";
import { registerMarketingChannelRoutes } from "./marketingChannelRoutes.js";

function asPlainRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value)) {
		out[key] = val;
	}
	return out;
}

function parseStoredPromos(rawPromos: unknown, orgId: string): StoredMarketingPromo[] {
	if (!Array.isArray(rawPromos)) {
		return isDemoShowcaseMode() && isDemoOrganizationId(orgId)
			? [...DEFAULT_SERVER_MARKETING_PROMOS]
			: [];
	}
	const parsedPromos: StoredMarketingPromo[] = [];
	for (const item of rawPromos) {
		const parsed = marketingPromoSchema.safeParse(item);
		if (parsed.success) {
			parsedPromos.push(parsed.data);
		}
	}
	return parsedPromos;
}

async function checkMarketingReadPermission(
	principal: VerifiedPrincipal,
	_request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	if (!principal.userId) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Для просмотра акций войдите под учётной записью сотрудника.",
		});
		return false;
	}
	const role = principal.role.toLowerCase();
	if (MARKETING_ALLOWED_ROLES.has(role)) return true;

	const { overrides, clinicMode } = await withTenantReadCtx(
		principal.organizationId,
		async (tx) => {
			const loadedOverrides = await fetchRoleMatrixOverrides(
				principal.organizationId,
				tx,
			);
			let mode: string | null | undefined = null;
			if (role === "doctor") {
				const [orgRow] = await tx
					.select({ clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, principal.organizationId))
					.limit(1);
				mode = orgRow?.clinicMode;
			}
			return { overrides: loadedOverrides, clinicMode: mode };
		},
	);

	if (roleHasPermissionWithOverrides(role, "analytics.read", overrides)) {
		return true;
	}
	if (role === "doctor" && clinicMode === "solo_doctor") {
		return true;
	}

	reply.code(403).send({
		error: "PermissionDenied",
		message: "Недостаточно прав для просмотра маркетинговой аналитики и бюджетов.",
	});
	return false;
}

function checkMarketingWritePermission(principal: VerifiedPrincipal): boolean {
	return checkMarketingWritePrincipalAccess(principal);
}

const promoIdParamsSchema = z
	.object({
		id: z.string().trim().min(1),
	})
	.strict();

const promoStatusUpdateSchema = z
	.object({
		status: z.enum(["active", "archived", "paused"]).optional(),
	})
	.strict();

class MarketingPromoHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "MarketingPromoError"),
		);
		this.name = "MarketingPromoHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleMarketingPromoMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof MarketingPromoHttpError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	return false;
}

function assertValidIdempotencyHeader(
	request: FastifyRequest,
	reply: FastifyReply,
	idempotencyKey: string | null,
): void {
	const raw =
		request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const hasNonEmpty =
		typeof raw === "string" ? raw.trim().length > 0 : Array.isArray(raw) && raw.length > 0;
	if (hasNonEmpty && idempotencyKey === null) {
		throw new MarketingPromoHttpError(400, {
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}
}

export async function registerMarketingPromosRoutes(app: FastifyInstance) {
	const marketingAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	};

	/**
	 * GET /api/marketing/promos
	 * Возвращает список акций и кампаний клиники из PostgreSQL 18.
	 */
	defineTenantQuery(app, {
		path: "/api/marketing/promos",
		permission: { customCheck: checkMarketingReadPermission },
		authOptions: marketingAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			try {
				const { promos } = await readOrSeedOrganizationPromos(orgId, tx);
				return reply.code(200).send({
					success: true,
					organizationId: orgId,
					promos,
				});
			} catch (err) {
				request.log.error({ err }, "[Marketing] Failed to load promos from DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось загрузить акции из базы данных",
				});
			}
		},
	});

	/**
	 * POST /api/marketing/promos
	 * Создает новую акцию клиники и сохраняет её в PostgreSQL 18.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/marketing/promos",
		permission: { customCheck: checkMarketingWritePermission },
		authOptions: marketingAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleMarketingPromoMutationError,
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			assertValidIdempotencyHeader(request, reply, idempotencyKey);

			const parsed = marketingPromoSchema.safeParse(request.body);
			if (!parsed.success) {
				throw new MarketingPromoHttpError(400, {
					error: "ValidationError",
					message: "Некорректные параметры акции",
					details: parsed.error.issues,
				});
			}

			const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("no key update");
				const flags = asPlainRecord(org?.workspaceFeatureFlags);
				const existingPromos = parseStoredPromos(flags.marketingPromos, orgId);
				const nextPromos = [
					parsed.data,
					...existingPromos.filter((p) => p.id !== parsed.data.id),
				];
				const updatedFlags = {
					...flags,
					marketingPromos: nextPromos,
				};

				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: updatedFlags })
					.where(eq(organizations.id, orgId));

				return reply.code(201).send({
					success: true,
					promo: parsed.data,
					promos: nextPromos,
				});
		},
	});

	/**
	 * PATCH /api/marketing/promos/:id/status
	 * Переключает статус акции (active / archived / paused) в PostgreSQL 18.
	 */
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/marketing/promos/:id/status",
		permission: { customCheck: checkMarketingWritePermission },
		authOptions: marketingAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleMarketingPromoMutationError,
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			assertValidIdempotencyHeader(request, reply, idempotencyKey);

			const paramsParsed = promoIdParamsSchema.safeParse(request.params ?? {});
			if (!paramsParsed.success) {
				throw new MarketingPromoHttpError(400, {
					error: "ValidationError",
					message: "Некорректный идентификатор акции",
				});
			}
			const { id } = paramsParsed.data;

			const parsedStatus = promoStatusUpdateSchema.safeParse(request.body ?? {});
			if (!parsedStatus.success) {
				throw new MarketingPromoHttpError(400, {
					error: "ValidationError",
					message: "Некорректный статус акции",
					details: parsedStatus.error.issues,
				});
			}
			const body = parsedStatus.data;

			const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("no key update");
				const flags = asPlainRecord(org?.workspaceFeatureFlags);
				const existingPromos = parseStoredPromos(flags.marketingPromos, orgId);

				let updatedPromo: StoredMarketingPromo | null = null;
				const nextPromos = existingPromos.map((p) => {
					if (p.id !== id) return p;
					const nextStatus: StoredMarketingPromo["status"] =
						body.status ?? (p.status === "active" ? "archived" : "active");
					updatedPromo = { ...p, status: nextStatus };
					return updatedPromo;
				});

				if (!updatedPromo) {
					throw new MarketingPromoHttpError(404, {
						error: "PromoNotFound",
						message: "Акция не найдена",
					});
				}

				const updatedFlags = {
					...flags,
					marketingPromos: nextPromos,
				};

				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: updatedFlags })
					.where(eq(organizations.id, orgId));

				return reply.code(200).send({
					success: true,
					promo: updatedPromo,
					promos: nextPromos,
				});
		},
	});

	registerMarketingChannelRoutes(app);
}
