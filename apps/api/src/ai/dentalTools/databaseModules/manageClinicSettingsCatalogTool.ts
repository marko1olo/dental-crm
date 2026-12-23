/**
 * manageClinicSettingsCatalogTool.ts — Domain multiplexer for clinic pricelist catalog
 * (`*Kopecks BIGINT`), clinic profile & capabilities (`solo_doctor` vs team),
 * discount policy rules, and strict owner/admin audit log inspection.
 *
 * Reuses `searchClinicSettingsForActor` & `applySettingsDiffBatch` (SSOT).
 */

import { and, desc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	auditEvents,
	clinics,
	organizations,
	scheduleTimeReservations,
	serviceCatalogItems,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import {
	applySettingsDiffBatch,
	searchClinicSettingsForActor,
	type ConfiguratorActorContext,
} from "../../c1c4/configuratorService.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkOwnerOrAdminPermission,
	checkToolPermission,
	checkTwoPhaseConfirmation,
	effectiveUserRole,
	formatMoney,
	isSoloDoctorMode,
	readActionName,
} from "./domainToolGuards.js";

const READ_ACTIONS = new Set([
	"list_catalog",
	"get_clinic_profile_and_capabilities",
	"list_audit_events",
]);

const HARD_LOCK_ACTIONS = new Set([
	"upsert_service",
	"update_service_price",
	"update_clinic_capabilities",
	"update_discount_rules",
	"block_day",
]);

export const manageClinicSettingsCatalogSchema = z.discriminatedUnion("action", [
	z.object({
		action: z.literal("list_catalog"),
		query: z.string().trim().max(120).optional(),
		category: z.string().trim().max(60).optional(),
		limit: z.number().int().min(1).max(60).default(25),
	}).strict(),
	z.object({
		action: z.literal("upsert_service"),
		code: z.string().trim().min(1).max(60),
		title: z.string().trim().min(2).max(240),
		priceKopecks: z.number().int().nonnegative(),
		durationMinutes: z.number().int().min(5).max(480).default(30),
		category: z.enum([
			"consultation",
			"therapy",
			"surgery",
			"prosthetics",
			"orthodontics",
			"periodontology",
			"hygiene",
			"imaging",
			"documents",
			"other",
		]).default("therapy"),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update_service_price"),
		serviceId: z.string().uuid(),
		priceKopecks: z.number().int().nonnegative(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("get_clinic_profile_and_capabilities"),
		settingsQuery: z.string().trim().max(120).optional(),
	}).strict(),
	z.object({
		action: z.literal("update_clinic_capabilities"),
		clinicMode: z.enum(["solo_doctor", "one_chair", "small_clinic", "network_clinic"]).optional(),
		featureFlags: z.record(z.string(), z.boolean()).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("update_discount_rules"),
		maxDiscountPercent: z.number().int().min(0).max(100),
		discountAllocationModel: z.enum(["clinic_absorbs", "shared_proportional", "doctor_absorbs"]).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("list_audit_events"),
		entityType: z.string().trim().max(80).optional(),
		limit: z.number().int().min(1).max(50).default(25),
	}).strict(),
	z.object({
		action: z.literal("block_day"),
		chairName: z.string().trim().min(1).max(160).default("Все кресла"),
		reservationType: z.enum(["lunch", "maintenance", "meeting", "sanitation", "other"]).default("other"),
		date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		startTime: z.string().trim().min(1).optional(),
		endTime: z.string().trim().min(1).optional(),
		note: z.string().trim().min(1).max(300).default("День заблокирован в расписании"),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageClinicSettingsCatalogInput = z.infer<typeof manageClinicSettingsCatalogSchema>;

function actorFrom(context: DentalToolContext): ConfiguratorActorContext {
	return {
		organizationId: context.organizationId,
		userId: context.userId ?? context.doctorId ?? context.organizationId,
		userRole: effectiveUserRole(context) ?? "doctor",
		branchId: context.branchId ?? null,
		isSoloDoctor: isSoloDoctorMode(context),
	};
}

export async function handleManageClinicSettingsCatalog(
	args: ManageClinicSettingsCatalogInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;

	switch (args.action) {
		case "list_catalog": {
			const denied = checkToolPermission(context, "patients.read");
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(serviceCatalogItems.organizationId, orgId)];
				if (args.query) {
					const pat = `%${args.query}%`;
					const qCond = or(ilike(serviceCatalogItems.title, pat), ilike(serviceCatalogItems.code, pat));
					if (qCond) conds.push(qCond);
				}
				const rows = await tx
					.select({
						id: serviceCatalogItems.id,
						code: serviceCatalogItems.code,
						title: serviceCatalogItems.title,
						category: serviceCatalogItems.category,
						priceKopecks: serviceCatalogItems.priceKopecks,
						durationMinutes: serviceCatalogItems.durationMinutes,
						isActive: serviceCatalogItems.isActive,
					})
					.from(serviceCatalogItems)
					.where(and(...conds))
					.orderBy(serviceCatalogItems.title)
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					services: rows.map((r) => ({
						...r,
						priceKopecks: r.priceKopecks.toString(),
						priceFormatted: formatMoney(r.priceKopecks).formatted,
					})),
					message: `В прейскуранте найдено услуг: ${rows.length}.`,
				};
			});
		}

		case "upsert_service": {
			const denied = checkToolPermission(context, "settings.write", { allowSoloDoctorOverride: true });
			if (denied) return denied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`добавление или обновление услуги «${args.title}» (${formatMoney(args.priceKopecks).formatted})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const priceBig = BigInt(args.priceKopecks);
				const [existing] = await tx
					.select({ id: serviceCatalogItems.id })
					.from(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, orgId),
							eq(serviceCatalogItems.code, args.code),
						),
					)
					.limit(1);
				if (existing) {
					const [updated] = await tx
						.update(serviceCatalogItems)
						.set({
							title: args.title,
							priceKopecks: priceBig,
							basePriceKopecks: priceBig,
							durationMinutes: args.durationMinutes,
						})
						.where(and(eq(serviceCatalogItems.id, existing.id), eq(serviceCatalogItems.organizationId, orgId)))
						.returning({ id: serviceCatalogItems.id, code: serviceCatalogItems.code, title: serviceCatalogItems.title, priceKopecks: serviceCatalogItems.priceKopecks });
					return {
						success: true,
						operation: "updated",
						service: updated
							? {
									...updated,
									priceKopecks: updated.priceKopecks.toString(),
									priceFormatted: formatMoney(updated.priceKopecks).formatted,
								}
							: null,
						message: `Услуга «${args.title}» обновлена (${formatMoney(priceBig).formatted}).`,
					};
				}
				const [created] = await tx
					.insert(serviceCatalogItems)
					.values({
						organizationId: orgId,
						code: args.code,
						title: args.title,
						category: args.category,
						priceKopecks: priceBig,
						basePriceKopecks: priceBig,
						durationMinutes: args.durationMinutes,
						isActive: true,
					})
					.returning({ id: serviceCatalogItems.id, code: serviceCatalogItems.code, title: serviceCatalogItems.title, priceKopecks: serviceCatalogItems.priceKopecks });
				return {
					success: true,
					operation: "created",
					service: created
						? {
								...created,
								priceKopecks: created.priceKopecks.toString(),
								priceFormatted: formatMoney(created.priceKopecks).formatted,
							}
						: null,
					message: `Услуга «${args.title}» добавлена в прейскурант (${formatMoney(priceBig).formatted}).`,
				};
			});
		}

		case "update_service_price": {
			const denied = checkToolPermission(context, "settings.write", { allowSoloDoctorOverride: true });
			if (denied) return denied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`изменение цены услуги на ${formatMoney(args.priceKopecks).formatted}`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const priceBig = BigInt(args.priceKopecks);
				const [updated] = await tx
					.update(serviceCatalogItems)
					.set({ priceKopecks: priceBig, basePriceKopecks: priceBig })
					.where(
						and(
							eq(serviceCatalogItems.id, args.serviceId),
							eq(serviceCatalogItems.organizationId, orgId),
						),
					)
					.returning({
						id: serviceCatalogItems.id,
						code: serviceCatalogItems.code,
						title: serviceCatalogItems.title,
						priceKopecks: serviceCatalogItems.priceKopecks,
					});
				if (!updated) return buildNotFoundOutcome("Услуга прейскуранта не найдена в текущей клинике.");
				return {
					success: true,
					service: {
						...updated,
						priceKopecks: updated.priceKopecks.toString(),
						priceFormatted: formatMoney(updated.priceKopecks).formatted,
					},
					message: `Цена услуги «${updated.title}» обновлена: ${formatMoney(updated.priceKopecks).formatted}.`,
				};
			});
		}

		case "get_clinic_profile_and_capabilities": {
			const denied = checkToolPermission(context, "settings.read", { allowSoloDoctorOverride: true });
			if (denied) return denied;
			const [orgData, settings] = await Promise.all([
				withTenantReadCtx(orgId, async (tx) => {
					const [org] = await tx
						.select({
							id: organizations.id,
							name: organizations.name,
							clinicMode: organizations.clinicMode,
							workspaceFeatureFlags: organizations.workspaceFeatureFlags,
						})
						.from(organizations)
						.where(eq(organizations.id, orgId))
						.limit(1);
					const clinicRows = await tx
						.select({
							id: clinics.id,
							name: clinics.name,
							timezone: clinics.timezone,
							address: clinics.address,
							phone: clinics.phone,
						})
						.from(clinics)
						.where(eq(clinics.organizationId, orgId))
						.limit(10);
					return { org: org ?? null, clinics: clinicRows };
				}),
				searchClinicSettingsForActor({
					actor: actorFrom(context),
					query: args.settingsQuery,
					limit: 12,
				}),
			]);
			return {
				success: true,
				organization: orgData.org,
				clinics: orgData.clinics,
				settings,
				message: `Профиль клиники: ${orgData.org?.name ?? "без названия"}, режим ${orgData.org?.clinicMode ?? "solo_doctor"}.`,
			};
		}

		case "update_clinic_capabilities": {
			const denied = checkOwnerOrAdminPermission(context, "Изменение режима и модулей клиники");
			if (denied) return denied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"изменение режима работы и активных модулей клиники",
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [existing] = await tx
					.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags, clinicMode: organizations.clinicMode })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				if (!existing) return buildNotFoundOutcome("Организация не найдена.");
				const prevFlags = isPlainRecord(existing.workspaceFeatureFlags) ? existing.workspaceFeatureFlags : {};
				const nextFlags = args.featureFlags
					? { ...prevFlags, ...args.featureFlags }
					: prevFlags;
				const [updated] = await tx
					.update(organizations)
					.set({
						...(args.clinicMode ? { clinicMode: args.clinicMode } : {}),
						workspaceFeatureFlags: nextFlags,
						updatedAt: new Date(),
					})
					.where(eq(organizations.id, orgId))
					.returning({
						id: organizations.id,
						clinicMode: organizations.clinicMode,
						workspaceFeatureFlags: organizations.workspaceFeatureFlags,
					});
				return {
					success: true,
					organization: updated,
					message: `Параметры клиники обновлены (режим: ${updated?.clinicMode ?? existing.clinicMode}).`,
				};
			});
		}

		case "update_discount_rules": {
			const denied = checkOwnerOrAdminPermission(context, "Изменение правил скидок");
			if (denied) return denied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`обновление максимальной скидки (${args.maxDiscountPercent}%)`,
			);
			if (guard) return guard;
			const patches: Array<{ key: string; value: unknown; scopeType: "org" }> = [
				{
					key: "finance.discounts.max_doctor_discount_percent",
					value: args.maxDiscountPercent,
					scopeType: "org",
				},
			];
			if (args.discountAllocationModel !== undefined && !isSoloDoctorMode(context)) {
				patches.push({
					key: "finance.payroll.discount_allocation_model",
					value: args.discountAllocationModel,
					scopeType: "org",
				});
			}
			const applied = await applySettingsDiffBatch({
				actor: actorFrom(context),
				payload: {
					patches,
					reason: "Обновление правил скидок через ассистента",
				},
			});
			return {
				success: true,
				applied,
				message: `Правила скидок обновлены (максимум ${args.maxDiscountPercent}%).`,
			};
		}

		case "list_audit_events": {
			const denied = checkOwnerOrAdminPermission(context, "Просмотр журнала аудита");
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(auditEvents.organizationId, orgId)];
				if (args.entityType) conds.push(eq(auditEvents.entityType, args.entityType));
				const rows = await tx
					.select({
						id: auditEvents.id,
						actorUserId: auditEvents.actorUserId,
						entityType: auditEvents.entityType,
						entityId: auditEvents.entityId,
						action: auditEvents.action,
						reason: auditEvents.reason,
						createdAt: auditEvents.createdAt,
					})
					.from(auditEvents)
					.where(and(...conds))
					.orderBy(desc(auditEvents.createdAt))
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					events: rows.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
					message: `Найдено записей журнала аудита: ${rows.length}.`,
				};
			});
		}

		case "block_day": {
			const denied = checkToolPermission(context, "schedule.write", {
				allowSoloDoctorOverride: true,
			});
			if (denied) return denied;
			const startIso = args.startTime
				? new Date(args.startTime).toISOString()
				: args.date
					? `${args.date}T00:00:00.000Z`
					: "";
			const endIso = args.endTime
				? new Date(args.endTime).toISOString()
				: args.date
					? `${args.date}T23:59:59.000Z`
					: "";
			if (!startIso || !endIso || Number.isNaN(Date.parse(startIso)) || Number.isNaN(Date.parse(endIso))) {
				return buildValidationOutcome("Укажите date (YYYY-MM-DD) или пару startTime/endTime.");
			}
			if (Date.parse(endIso) <= Date.parse(startIso)) {
				return buildValidationOutcome("Время окончания резерва должно быть позже времени начала.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`блокировка расписания (${args.chairName}: ${args.note})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [created] = await tx
					.insert(scheduleTimeReservations)
					.values({
						organizationId: orgId,
						chairName: args.chairName,
						reservationType: args.reservationType,
						startTime: startIso,
						endTime: endIso,
						bookingLocked: true,
						hatchingStyle: "diagonal_red",
						note: args.note,
					})
					.returning();
				if (!created) {
					return buildValidationOutcome("Не удалось создать блокировку расписания.");
				}
				return {
					success: true,
					reservationId: created.id,
					chairName: created.chairName,
					startTime: created.startTime,
					endTime: created.endTime,
					note: created.note,
					message: `Расписание заблокировано (${created.chairName}): ${created.note}.`,
				};
			});
		}
	}
}

export const manageClinicSettingsCatalogTool: DentalToolEntry<typeof manageClinicSettingsCatalogSchema> = {
	name: "manage_clinic_settings_and_catalog",
	description:
		"Настройки клиники, прейскурант и аудит: услуги и цены в копейках, возможности клиники (соло или команда), правила скидок и журнал аудита (только владельцу/администратору).",
	titleRu: "Прейскурант, возможности клиники и журнал аудита",
	schema: manageClinicSettingsCatalogSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_clinic_settings_and_catalog",
		"Прейскурант услуг в копейках, профиль и режим клиники, правила скидок и журнал аудита.",
		manageClinicSettingsCatalogSchema,
	),
	handler: handleManageClinicSettingsCatalog,
};
