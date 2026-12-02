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
import { readOrSeedOrganizationRomiChannels } from "./marketingRomiChannelsService.js";

const MARKETING_ALLOWED_ROLES = new Set([
	"owner",
	"admin",
	"manager",
	"director",
	"chief_doctor",
	"head_doctor",
	"marketer",
	"analyst",
	"curator",
	"administrator",
]);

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
	if (!principal.userId) return true;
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
	if (!principal.userId) return true;
	const role = principal.role.toLowerCase();
	if (MARKETING_ALLOWED_ROLES.has(role)) return true;
	return (
		roleHasPermissionWithOverrides(role, "clinical.write") ||
		roleHasPermissionWithOverrides(role, "settings.write") ||
		roleHasPermissionWithOverrides(role, "communications.write")
	);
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

function rejectMalformedIdempotencyHeader(
	request: FastifyRequest,
	reply: FastifyReply,
	idempotencyKey: string | null,
): boolean {
	const raw =
		request.headers["idempotency-key"] ?? request.headers["x-idempotency-key"];
	const hasNonEmpty =
		typeof raw === "string" ? raw.trim().length > 0 : Array.isArray(raw) && raw.length > 0;
	if (hasNonEmpty && idempotencyKey === null) {
		reply.code(400).send({
			error: "ValidationError",
			message: "Некорректный формат Idempotency-Key (ожидается UUID/UUIDv7)",
		});
		return true;
	}
	if (idempotencyKey) {
		reply.header("Idempotency-Key", idempotencyKey);
	}
	return false;
}

export function registerMarketingChannelRoutes(app: FastifyInstance): void {
	const marketingAuthOptions = {
		allowClinicTokenWithoutStaff: true,
		allowAdminSecretBypass: true,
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
	 * GET /api/marketing/campaigns
	 * Алиас эндпоинта рекламных кампаний клиники с фактическими расходами и выручкой в копейках из PostgreSQL 18.
	 */
	defineTenantQuery(app, {
		path: "/api/marketing/campaigns",
		permission: { customCheck: checkMarketingChannelReadPermission },
		authOptions: marketingAuthOptions,
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			try {
				const { channels } = await readOrSeedOrganizationRomiChannels(orgId, tx);
				return reply.code(200).send({
					success: true,
					organizationId: orgId,
					campaigns: channels,
					channels,
				});
			} catch (err) {
				request.log.error({ err }, "[Marketing] Failed to load marketing campaigns from DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось загрузить рекламные кампании из базы данных",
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
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}

			const rawList = extractCampaignsPayload(request.body);
			if (!rawList) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректная структура рекламных кампаний",
				});
			}

			try {
				const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("update");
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
			} catch (err) {
				request.log.error({ err }, "[Marketing] Failed to persist marketing campaigns in DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось сохранить рекламные кампании в базе данных",
				});
			}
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
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}

			const parsedBody = romiChannelsBodySchema.safeParse(request.body);
			if (!parsedBody.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректная структура рекламных каналов",
					details: parsedBody.error.issues,
				});
			}

			const channelsList = Array.isArray(parsedBody.data)
				? parsedBody.data
				: parsedBody.data.channels;

			try {
				const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("update");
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
			} catch (err) {
				request.log.error({ err }, "[Marketing] Failed to persist ROMI channels in DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось сохранить рекламные каналы в базе данных",
				});
			}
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
		execute: async ({ tx, organizationId: orgId, idempotencyKey, request, reply }) => {
			if (rejectMalformedIdempotencyHeader(request, reply, idempotencyKey)) {
				return;
			}

			try {
				const resetChannels = buildDenteDefaultAdvertisingChannels();
				const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.orderBy(asc(organizations.id))
					.for("update");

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
			} catch (err) {
				request.log.error({ err }, "[Marketing] Failed to reset ROMI channels in DB");
				return reply.code(500).send({
					error: "InternalServerError",
					message: "Не удалось сбросить рекламные каналы в базе данных",
				});
			}
		},
	});
}
