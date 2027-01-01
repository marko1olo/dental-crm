/**
 * marketingChannelRoutes.ts — Маршруты рекламных каналов (ROMI) и кампаний клиники.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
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
	type AdvertisingChannelInput,
	advertisingChannelInputSchema,
	buildDenteDefaultAdvertisingChannels,
} from "@dental/shared";
import {
	MARKETING_ALLOWED_ROLES,
	checkMarketingWritePrincipalAccess,
} from "../marketingAccessGuard.js";
import { readOrSeedOrganizationRomiChannels } from "./marketingRomiChannelsService.js";

function asPlainRecord(value: unknown): Record<string, unknown> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value)) {
		out[key] = val;
	}
	return out;
}

function parseStoredChannels(raw: unknown): AdvertisingChannelInput[] {
	if (!Array.isArray(raw)) {
		return buildDenteDefaultAdvertisingChannels();
	}
	const result: AdvertisingChannelInput[] = [];
	for (const item of raw) {
		const parsed = advertisingChannelInputSchema.safeParse(item);
		if (parsed.success) {
			result.push(parsed.data);
		}
	}
	return result;
}

async function checkMarketingChannelReadPermission(
	principal: VerifiedPrincipal,
	_request: FastifyRequest,
	reply: FastifyReply,
): Promise<boolean> {
	if (!principal.userId) {
		reply.code(401).send({
			error: "StaffAuthRequired",
			message: "Требуется личная авторизация сотрудника (x-dente-staff-token).",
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
	if (
		role === "doctor" &&
		(clinicMode === "solo_doctor" || clinicMode === "one_chair")
	) {
		return true;
	}

	reply.code(403).send({
		error: "PermissionDenied",
		message: "Недостаточно прав для просмотра маркетинговой аналитики и бюджетов.",
	});
	return false;
}

function checkMarketingChannelWritePermission(principal: VerifiedPrincipal): boolean {
	return checkMarketingWritePrincipalAccess(principal);
}

const campaignsWrapperSchema = z
	.object({
		campaigns: z.array(advertisingChannelInputSchema).optional(),
		channels: z.array(advertisingChannelInputSchema).optional(),
	})
	.strict()
	.refine(
		(val) => Array.isArray(val.campaigns) || Array.isArray(val.channels),
		{
			message: "Ожидался массив рекламных кампаний campaigns или channels",
		},
	);

const romiChannelsBodySchema = z.union([
	z.array(advertisingChannelInputSchema),
	z
		.object({
			channels: z.array(advertisingChannelInputSchema),
		})
		.strict(),
]);

function extractCampaignsPayload(rawBody: unknown): AdvertisingChannelInput[] | null {
	if (Array.isArray(rawBody)) {
		const arrParsed = z.array(advertisingChannelInputSchema).safeParse(rawBody);
		return arrParsed.success ? arrParsed.data : null;
	}
	const wrapperParsed = campaignsWrapperSchema.safeParse(rawBody);
	if (wrapperParsed.success) {
		return wrapperParsed.data.campaigns ?? wrapperParsed.data.channels ?? [];
	}
	const singleParsed = advertisingChannelInputSchema.safeParse(rawBody);
	if (singleParsed.success) {
		return [singleParsed.data];
	}
	return null;
}

class MarketingChannelHttpError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(
			typeof payload.message === "string"
				? payload.message
				: String(payload.error ?? "MarketingChannelError"),
		);
		this.name = "MarketingChannelHttpError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

async function handleMarketingChannelMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof MarketingChannelHttpError) {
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
		throw new MarketingChannelHttpError(400, {
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
		});
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}
}

export function registerMarketingChannelRoutes(app: FastifyInstance): void {
	const marketingAuthOptions = {
		requireStaffToken: true,
		allowClinicTokenWithoutStaff: false,
	};

	/**
	 * GET /api/marketing/romi-channels
	 * Возвращает список рекламных каналов клиники с фактическими расходами из PostgreSQL 18.
	 */
	defineTenantQuery(app, {
		path: "/api/marketing/romi-channels",
		permission: { customCheck: checkMarketingChannelReadPermission },
		authOptions: marketingAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			try {
				const { channels } = await readOrSeedOrganizationRomiChannels(orgId, tx);
				return reply.code(200).send({
					success: true,
					organizationId: orgId,
					channels,
				});
			} catch (err) {
				request.log.error({ err }, "[Marketing] Failed to load ROMI channels from DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось загрузить рекламные каналы из базы данных",
				});
			}
		},
	});

	/**
	 * POST /api/marketing/campaigns
	 * Сохраняет рекламные кампании/каналы клиники в PostgreSQL 18 с целочисленными копейками (BIGINT).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/marketing/campaigns",
		permission: { customCheck: checkMarketingChannelWritePermission },
		authOptions: marketingAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleMarketingChannelMutationError,
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			assertValidIdempotencyHeader(request, reply, idempotencyKey);

			const rawList = extractCampaignsPayload(request.body);
			if (!rawList) {
				throw new MarketingChannelHttpError(400, {
					error: "ValidationError",
					message: "Некорректная структура рекламных кампаний",
				});
			}

			const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("no key update");
				const flags = asPlainRecord(org?.workspaceFeatureFlags);
				const existing = parseStoredChannels(flags.marketingRomiChannels);

				const mergedMap = new Map<string, AdvertisingChannelInput>();
				for (const ch of existing) {
					mergedMap.set(ch.channelKey || ch.id, ch);
				}
				for (const updated of rawList) {
					const key = updated.channelKey || updated.id;
					const prev = mergedMap.get(key);
					mergedMap.set(key, { ...prev, ...updated });
				}
				const finalCampaigns = Array.from(mergedMap.values());

				const updatedFlags = {
					...flags,
					marketingRomiChannels: finalCampaigns,
				};

				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: updatedFlags })
					.where(eq(organizations.id, orgId));

				return reply.code(200).send({
					success: true,
					organizationId: orgId,
					campaigns: finalCampaigns,
					channels: finalCampaigns,
				});
		},
	});

	/**
	 * POST /api/marketing/romi-channels
	 * Сохраняет рекламные каналы и затраты клиники в PostgreSQL 18 с изоляцией по организации.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/marketing/romi-channels",
		permission: { customCheck: checkMarketingChannelWritePermission },
		authOptions: marketingAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleMarketingChannelMutationError,
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			assertValidIdempotencyHeader(request, reply, idempotencyKey);

			const parsedBody = romiChannelsBodySchema.safeParse(request.body);
			if (!parsedBody.success) {
				throw new MarketingChannelHttpError(400, {
					error: "ValidationError",
					message: "Некорректная структура рекламных каналов",
					details: parsedBody.error.issues,
				});
			}

			const channelsList = Array.isArray(parsedBody.data)
				? parsedBody.data
				: parsedBody.data.channels;

			const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("no key update");
				const flags = asPlainRecord(org?.workspaceFeatureFlags);
				const updatedFlags = {
					...flags,
					marketingRomiChannels: channelsList,
				};

				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: updatedFlags })
					.where(eq(organizations.id, orgId));

				return reply.code(200).send({
					success: true,
					organizationId: orgId,
					channels: channelsList,
				});
		},
	});

	/**
	 * POST /api/marketing/romi-channels/reset
	 * Сбрасывает рекламные каналы клиники к эталонным каноническим каналам DENTE в PostgreSQL 18.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/marketing/romi-channels/reset",
		permission: { customCheck: checkMarketingChannelWritePermission },
		authOptions: marketingAuthOptions,
		idempotency: "optional_header",
		onHandlerError: handleMarketingChannelMutationError,
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			assertValidIdempotencyHeader(request, reply, idempotencyKey);

			const resetChannels = buildDenteDefaultAdvertisingChannels();
				const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("no key update");

				const existingFlags = asPlainRecord(org?.workspaceFeatureFlags);
				const updatedFlags = {
					...existingFlags,
					marketingRomiChannels: resetChannels,
				};

				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: updatedFlags })
					.where(eq(organizations.id, orgId));

				return reply.code(200).send({
					success: true,
					organizationId: orgId,
					channels: resetChannels,
				});
		},
	});
}
