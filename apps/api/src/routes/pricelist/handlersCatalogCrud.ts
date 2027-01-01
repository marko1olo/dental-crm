/**
 * handlersCatalogCrud.ts — Канонические CRUD-обработчики прейскуранта, каталога услуг и спецификаций BOM.
 * Единый канонический роут /api/pricelist (GET, POST, PUT, DELETE) и /api/pricelist/:serviceId/bom (Мандаты 8b, 8e, 8aa).
 */

import type { FastifyReply, FastifyRequest } from "fastify";
import type { ServiceCatalogItem } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { recordAuditWithMetaInTx } from "../../db/auditQuery.js";
import { type TenantDb, withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	createServiceCatalogItemInDb,
	deactivateServiceCatalogItemInDb,
	getServiceBomFromDb,
	getSingleServiceCatalogItemFromDb,
	updateServiceCatalogItemInDb,
	upsertServiceBomInDb,
} from "../../db/pricelistQuery.js";
import { inventoryItems, organizations } from "../../db/schema.js";
import { isSoloCashboxClinicMode } from "../../security/cashboxAccessGuard.js";
import { getRequestIdentity, requireOrganizationId } from "../../security/identity.js";
import {
	fetchRoleMatrixOverrides,
	permissionRefusalMessage,
	roleHasPermissionWithOverrides,
} from "../../security/permissions.js";
import { resolveVerifiedActorUserId } from "../../security/resolveVerifiedActorUserId.js";
import type { VerifiedPrincipal } from "../../security/unifiedAuthPerimeter.js";
import {
	parseSettingsPayload,
	serviceCatalogMutationRejection,
} from "../settings/helpers.js";
import { isValidUuid } from "../../utils/httpIdempotency.js";
import {
	createServiceCatalogItemSchema,
	type CreateServiceCatalogItemInput,
	serviceCatalogCreateNotFoundMessage,
	serviceCatalogCreateValidationMessage,
	serviceCatalogDeactivateNotFoundMessage,
	serviceCatalogEmptyUpdateMessage,
	serviceCatalogRouteValidationMessage,
	serviceCatalogUpdateNotFoundMessage,
	serviceCatalogUpdateValidationMessage,
	updateServiceCatalogItemSchema,
	type UpdateServiceCatalogItemInput,
} from "../settings/types.js";

export const PRICELIST_TEAM_DOCTOR_REFUSAL_MESSAGE =
	"В клинике с командой изменение техкарт, архивация услуг, массовая переоценка и редактирование себестоимости или зарплатной базы закрыты для врача. Обратитесь к администратору, бухгалтеру или руководителю клиники.";

export const PRICELIST_PRIVILEGED_WRITE_PERMISSION = {
	customCheck: async (
		principal: VerifiedPrincipal,
		_request: FastifyRequest,
		reply: FastifyReply,
	): Promise<boolean> => {
		if (principal.authMode === "admin_secret") {
			return true;
		}
		if (principal.authMode === "clinic_token") {
			reply.code(401).send({
				error: "StaffAuthRequired",
				message: "Требуется личная авторизация сотрудника.",
			});
			return false;
		}
		const normalizedRole = (principal.role ?? "").trim().toLowerCase();
		if (!normalizedRole) {
			reply.code(403).send({
				error: "PermissionDenied",
				permission: "settings.write",
				role: principal.role,
				message: permissionRefusalMessage(principal.role, "settings.write"),
			});
			return false;
		}

		const { overrides, clinicMode } = await withTenantReadCtx(
			principal.organizationId,
			async (readTx) => {
				const loadedOverrides = await fetchRoleMatrixOverrides(
					principal.organizationId,
					readTx,
				);
				let mode: string | null | undefined = null;
				if (normalizedRole === "doctor") {
					const [orgRow] = await readTx
						.select({ clinicMode: organizations.clinicMode })
						.from(organizations)
						.where(eq(organizations.id, principal.organizationId))
						.limit(1);
					mode = orgRow?.clinicMode;
				}
				return { overrides: loadedOverrides, clinicMode: mode };
			},
		);

		if (normalizedRole === "doctor" && !isSoloCashboxClinicMode(clinicMode)) {
			reply.code(403).send({
				error: "PricelistDoctorForbidden",
				role: principal.role,
				message: PRICELIST_TEAM_DOCTOR_REFUSAL_MESSAGE,
			});
			return false;
		}

		const clinicalContext = {
			clinicalRole: principal.clinicalRole,
			canSignMedicalRecords: principal.canSignMedicalRecords,
			isMedicalWorker: principal.isMedicalWorker,
		};
		const allowed = (["settings.write", "finance.write"] as const).some((perm) =>
			roleHasPermissionWithOverrides(
				normalizedRole,
				perm,
				overrides,
				clinicalContext,
			),
		);
		if (!allowed) {
			reply.code(403).send({
				error: "PermissionDenied",
				permission: "settings.write",
				role: principal.role,
				message: permissionRefusalMessage(principal.role, "settings.write"),
			});
			return false;
		}
		return true;
	},
} as const;

async function isDoctorBlockedFromRestrictedPriceFields(
	request: FastifyRequest,
	orgId: string,
	tx: TenantDb | undefined,
	input: {
		readonly salaryPriceKopecks?: number | null | undefined;
		readonly labCostKopecks?: number | null | undefined;
		readonly labCostRub?: number | null | undefined;
	},
	principal?: VerifiedPrincipal,
): Promise<boolean> {
	const hasRestrictedValue =
		(input.salaryPriceKopecks !== undefined && input.salaryPriceKopecks !== null) ||
		(input.labCostKopecks !== undefined && input.labCostKopecks !== null) ||
		(input.labCostRub !== undefined && input.labCostRub !== null && input.labCostRub !== 0);
	const rawBody =
		typeof request.body === "object" && request.body !== null && !Array.isArray(request.body)
			? request.body
			: null;
	const bodyExplicitlySetsRestricted = Boolean(
		rawBody &&
			("salaryPriceKopecks" in rawBody ||
				"labCostKopecks" in rawBody ||
				"labCostRub" in rawBody),
	);
	if (!hasRestrictedValue && !bodyExplicitlySetsRestricted) return false;

	const identity = principal ?? getRequestIdentity(request);
	const normalizedRole = (identity.role ?? "").trim().toLowerCase();
	if (normalizedRole !== "doctor") return false;

	const readMode = async (client: TenantDb) => {
		const [orgRow] = await client
			.select({ clinicMode: organizations.clinicMode })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);
		return orgRow?.clinicMode;
	};
	const clinicMode = tx ? await readMode(tx) : await withTenantReadCtx(orgId, readMode);
	return !isSoloCashboxClinicMode(clinicMode);
}

const serviceBomUpdateSchema = z
	.object({
		title: z.string().trim().max(240).optional(),
		description: z.string().trim().max(1000).optional().nullable(),
		status: z.enum(["active", "draft", "archived"]).optional().default("active"),
		items: z
			.array(
				z
					.object({
						inventoryItemId: z.string().uuid(),
						quantity: z.number().finite().positive(),
						unit: z.string().trim().max(30).optional().default("шт"),
						isMdlpRequired: z.boolean().optional().default(false),
						notes: z.string().trim().max(500).optional().nullable(),
					})
					.strict(),
			)
			.max(200)
			.superRefine((items, ctx) => {
				const seen = new Set<string>();
				items.forEach((item, index) => {
					if (seen.has(item.inventoryItemId)) {
						ctx.addIssue({
							code: z.ZodIssueCode.custom,
							path: [index, "inventoryItemId"],
							message: "В техкарте указаны повторяющиеся материалы — объедините количество в одну строку.",
						});
						return;
					}
					seen.add(item.inventoryItemId);
				});
			}),
	})
	.strict();

/**
 * POST /api/pricelist & POST /api/pricelist/items
 * Создание новой позиции прейскуранта клиники.
 * Доступно врачу у кресла, администратору и руководству (Мандат 8e / 8n).
 */
function extractServiceIdParam(request: FastifyRequest): string | undefined {
	if (
		typeof request.params === "object" &&
		request.params !== null &&
		"serviceId" in request.params &&
		typeof request.params.serviceId === "string"
	) {
		return request.params.serviceId;
	}
	return undefined;
}

function snapshotServiceCatalogItem(item: ServiceCatalogItem) {
	return {
		code: item.code,
		title: item.title,
		active: item.active,
		basePriceKopecks: item.basePriceKopecks ?? null,
		materialsCostKopecks: item.materialsCostKopecks ?? null,
		labCostKopecks: item.labCostKopecks ?? null,
		salaryPriceKopecks: item.salaryPriceKopecks ?? null,
	};
}

async function runWithOptionalWriteTx<T>(
	orgId: string,
	tx: TenantDb | undefined,
	fn: (activeTx: TenantDb) => Promise<T>,
): Promise<T> {
	return tx ? fn(tx) : withTenantWriteCtx(orgId, fn);
}

/**
 * POST /api/pricelist & POST /api/pricelist/items
 * Создание новой услуги в прейскуранте клиники.
 */
export async function handleCreateCatalogItem(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
	principal?: VerifiedPrincipal,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const input = parseSettingsPayload<CreateServiceCatalogItemInput>(
		createServiceCatalogItemSchema,
		request.body,
	);
	if (!input) {
		reply.code(400);
		return {
			error: "SettingsValidationError",
			message: serviceCatalogCreateValidationMessage,
		};
	}

	if (
		await isDoctorBlockedFromRestrictedPriceFields(request, orgId, tx, input, principal)
	) {
		reply.code(403);
		return {
			error: "PricelistDoctorForbidden",
			message: PRICELIST_TEAM_DOCTOR_REFUSAL_MESSAGE,
		};
	}

	try {
		const created = await runWithOptionalWriteTx(orgId, tx, async (activeTx) =>
			withSavepoint(activeTx, async (spTx) => {
				const item = await createServiceCatalogItemInDb(orgId, input, spTx);
				const actorUserId = await resolveVerifiedActorUserId(spTx, orgId, undefined, request);
				await recordAuditWithMetaInTx(spTx, orgId, {
					entityType: "service_catalog_item",
					entityId: item.id,
					action: "pricelist_create",
					actorUserId,
					ipAddress: request.ip ?? null,
					reason: `Добавлена услуга прайса: ${item.code} — ${item.title}`,
					meta: {
						oldState: null,
						newState: snapshotServiceCatalogItem(item),
					},
				});
				return item;
			}),
		);
		reply.code(201);
		return created;
	} catch (error) {
		return serviceCatalogMutationRejection(
			reply,
			error,
			serviceCatalogCreateNotFoundMessage,
			serviceCatalogCreateValidationMessage,
			"ServiceCatalogCreate",
		);
	}
}

/**
 * GET /api/pricelist/:serviceId
 * Получение отдельной услуги прейскуранта с метаданными и себестоимостью.
 */
export async function handleGetCatalogItem(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const serviceId = extractServiceIdParam(request);
	if (!serviceId || !isValidUuid(serviceId)) {
		reply.code(400);
		return {
			error: "RouteValidationError",
			message: serviceCatalogRouteValidationMessage,
		};
	}

	const item = await getSingleServiceCatalogItemFromDb(orgId, serviceId, tx);
	if (!item) {
		reply.code(404);
		return {
			error: "ServiceNotFound",
			message: "Услуга не найдена в прейскуранте клиники.",
		};
	}

	return {
		success: true,
		item,
	};
}

/**
 * PUT /api/pricelist/:serviceId & PATCH /api/pricelist/:serviceId
 * Обновление услуги прейскуранта (цены, названия, категории, лаборатории, себестоимости).
 */
export async function handleUpdateCatalogItem(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
	principal?: VerifiedPrincipal,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const serviceId = extractServiceIdParam(request);
	if (!serviceId || !isValidUuid(serviceId)) {
		reply.code(400);
		return {
			error: "SettingsRouteValidationError",
			message: serviceCatalogRouteValidationMessage,
		};
	}

	const input = parseSettingsPayload<UpdateServiceCatalogItemInput>(
		updateServiceCatalogItemSchema,
		request.body,
	);
	if (!input) {
		reply.code(400);
		return {
			error: "SettingsValidationError",
			message: serviceCatalogUpdateValidationMessage,
		};
	}

	if (Object.keys(input).length === 0) {
		reply.code(400);
		return {
			error: "SettingsValidationError",
			message: serviceCatalogEmptyUpdateMessage,
		};
	}

	if (
		await isDoctorBlockedFromRestrictedPriceFields(request, orgId, tx, input, principal)
	) {
		reply.code(403);
		return {
			error: "PricelistDoctorForbidden",
			message: PRICELIST_TEAM_DOCTOR_REFUSAL_MESSAGE,
		};
	}

	try {
		const updated = await runWithOptionalWriteTx(orgId, tx, async (activeTx) =>
			withSavepoint(activeTx, async (spTx) => {
				const before = await getSingleServiceCatalogItemFromDb(
					orgId,
					serviceId,
					spTx,
					{ forUpdate: true },
				);
				const item = await updateServiceCatalogItemInDb(
					orgId,
					serviceId,
					input,
					spTx,
				);
				const actorUserId = await resolveVerifiedActorUserId(spTx, orgId, undefined, request);
				await recordAuditWithMetaInTx(spTx, orgId, {
					entityType: "service_catalog_item",
					entityId: serviceId,
					action: "price_edit",
					actorUserId,
					ipAddress: request.ip ?? null,
					reason: `Изменена позиция прайса: ${item.code} — ${item.title}`,
					meta: {
						oldState: before ? snapshotServiceCatalogItem(before) : null,
						newState: snapshotServiceCatalogItem(item),
					},
				});
				return item;
			}),
		);
		return updated;
	} catch (error) {
		return serviceCatalogMutationRejection(
			reply,
			error,
			serviceCatalogUpdateNotFoundMessage,
			serviceCatalogUpdateValidationMessage,
			"ServiceCatalogUpdate",
		);
	}
}

/**
 * DELETE /api/pricelist/:serviceId
 * Мягкая деактивация (архивация) услуги прейскуранта без физического удаления связанных счетов и планов.
 */
export async function handleDeactivateCatalogItem(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const serviceId = extractServiceIdParam(request);
	if (!serviceId || !isValidUuid(serviceId)) {
		reply.code(400);
		return {
			error: "SettingsRouteValidationError",
			message: serviceCatalogRouteValidationMessage,
		};
	}

	try {
		const deactivated = await runWithOptionalWriteTx(
			orgId,
			tx,
			async (activeTx) =>
				withSavepoint(activeTx, async (spTx) => {
					const before = await getSingleServiceCatalogItemFromDb(
						orgId,
						serviceId,
						spTx,
						{ forUpdate: true },
					);
					const item = await deactivateServiceCatalogItemInDb(
						orgId,
						serviceId,
						spTx,
					);
					const actorUserId = await resolveVerifiedActorUserId(spTx, orgId, undefined, request);
					await recordAuditWithMetaInTx(spTx, orgId, {
						entityType: "service_catalog_item",
						entityId: serviceId,
						action: "pricelist_archive",
						actorUserId,
						ipAddress: request.ip ?? null,
						reason: `Архивирована услуга прайса: ${item.code} — ${item.title}`,
						meta: {
							oldState: before ? snapshotServiceCatalogItem(before) : null,
							newState: snapshotServiceCatalogItem(item),
						},
					});
					return item;
				}),
		);
		return deactivated;
	} catch (error) {
		return serviceCatalogMutationRejection(
			reply,
			error,
			serviceCatalogDeactivateNotFoundMessage,
			serviceCatalogUpdateValidationMessage,
			"ServiceCatalogDeactivate",
		);
	}
}

/**
 * GET /api/pricelist/:serviceId/bom
 * Получение спецификации расхода материалов (BOM / Техкарта) для услуги прейскуранта.
 */
export async function handleGetServiceBom(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const serviceId = extractServiceIdParam(request);
	if (!serviceId || !isValidUuid(serviceId)) {
		reply.code(400);
		return {
			error: "RouteValidationError",
			message: serviceCatalogRouteValidationMessage,
		};
	}

	const bom = await getServiceBomFromDb(orgId, serviceId, tx);
	if (!bom) {
		reply.code(404);
		return {
			error: "ServiceNotFound",
			message: "Услуга не найдена в прейскуранте клиники.",
		};
	}

	return {
		success: true,
		bom,
	};
}

/**
 * PUT /api/pricelist/:serviceId/bom
 * Создание или обновление техкарты расхода материалов (BOM) для услуги.
 * Автоматически пересчитывает materialsCostRub (COGS) в прейскуранте (Мандат 8aa).
 */
export async function handleUpdateServiceBom(
	request: FastifyRequest,
	reply: FastifyReply,
	resolvedOrgId?: string,
	tx?: TenantDb,
) {
	const orgId = resolvedOrgId ?? requireOrganizationId(request, reply);
	if (!orgId) return;

	const serviceId = extractServiceIdParam(request);
	if (!serviceId || !isValidUuid(serviceId)) {
		reply.code(400);
		return {
			error: "RouteValidationError",
			message: serviceCatalogRouteValidationMessage,
		};
	}

	const parseResult = serviceBomUpdateSchema.safeParse(request.body);
	if (!parseResult.success) {
		const duplicateMsg = parseResult.error.issues.find((issue) =>
			issue.message.includes("повторяющиеся"),
		)?.message;
		reply.code(400);
		return {
			error: "ValidationError",
			message:
				duplicateMsg ??
				"Некорректная спецификация техкарты расхода материалов: проверьте список материалов и количество.",
		};
	}

	try {
		const outcome = await runWithOptionalWriteTx(
			orgId,
			tx,
			async (activeTx) =>
				withSavepoint(activeTx, async (spTx) => {
					const requestedInventoryIds = parseResult.data.items.map(
						(item) => item.inventoryItemId,
					);
					if (requestedInventoryIds.length > 0) {
						const ownedInventory = await spTx
							.select({ id: inventoryItems.id })
							.from(inventoryItems)
							.where(
								and(
									eq(inventoryItems.organizationId, orgId),
									inArray(inventoryItems.id, requestedInventoryIds),
								),
							);
						if (ownedInventory.length !== requestedInventoryIds.length) {
							return { missingInventory: true as const };
						}
					}
					const before = await getSingleServiceCatalogItemFromDb(
						orgId,
						serviceId,
						spTx,
						{ forUpdate: true },
					);
					const bom = await upsertServiceBomInDb(
						orgId,
						serviceId,
						{
							...(parseResult.data.title !== undefined ? { title: parseResult.data.title } : {}),
							...(parseResult.data.description !== undefined ? { description: parseResult.data.description } : {}),
							...(parseResult.data.status !== undefined ? { status: parseResult.data.status } : {}),
							items: parseResult.data.items.map((item) => ({
								inventoryItemId: item.inventoryItemId,
								quantity: item.quantity,
								...(item.unit !== undefined ? { unit: item.unit } : {}),
								...(item.isMdlpRequired !== undefined ? { isMdlpRequired: item.isMdlpRequired } : {}),
								...(item.notes !== undefined ? { notes: item.notes } : {}),
							})),
						},
						spTx,
					);
					const actorUserId = await resolveVerifiedActorUserId(spTx, orgId, undefined, request);
					await recordAuditWithMetaInTx(spTx, orgId, {
						entityType: "service_catalog_item",
						entityId: serviceId,
						action: "pricelist_bom_update",
						actorUserId,
						ipAddress: request.ip ?? null,
						reason: `Обновлена техкарта услуги: ${bom.title}`,
						meta: {
							oldState: {
								materialsCostKopecks: before?.materialsCostKopecks ?? null,
							},
							newState: {
								techCardId: bom.techCardId ?? null,
								status: bom.status,
								itemsCount: bom.items.length,
								materialsCostKopecks: bom.totalMaterialsCostKopecks,
							},
						},
					});
					return { missingInventory: false as const, bom };
				}),
		);
		if (outcome.missingInventory) {
			reply.code(400);
			return {
				error: "BomInventoryItemNotFound",
				message: "Один или несколько материалов из техкарты не найдены на складе этой клиники.",
			};
		}
		reply.code(200);
		return {
			success: true,
			bom: outcome.bom,
		};
	} catch (error) {
		return serviceCatalogMutationRejection(
			reply,
			error,
			serviceCatalogUpdateNotFoundMessage,
			"Не удалось сохранить техкарту списания материалов.",
			"ServiceBomUpdate",
		);
	}
}
