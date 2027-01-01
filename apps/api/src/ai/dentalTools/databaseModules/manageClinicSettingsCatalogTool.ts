/**
 * manageClinicSettingsCatalogTool.ts — Domain multiplexer for clinic pricelist catalog
 * (`*Kopecks BIGINT`), clinic profile & capabilities (`solo_doctor` vs team),
 * discount policy rules, and strict owner/admin audit log inspection.
 *
 * Reuses `searchClinicSettingsForActor` & `applySettingsDiffBatch` (SSOT).
 */

import fsPromises from "node:fs/promises";
import path from "node:path";
import { resolveValidIanaTimeZone } from "@dental/shared";
import { getClinicDayBoundsUtc } from "@dental/shared/time/clinicTime";
import { and, asc, desc, eq, ilike, or } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	auditEvents,
	chairs,
	clinics,
	organizations,
	scheduleTimeReservations,
	serviceCatalogItems,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import {
	createChairWithTx,
	deactivateChairWithTx,
	updateChairProfileWithTx,
} from "../../../routes/settings/chairTxOperations.js";
import { buildStatus as buildTelegramBotStatus } from "../../../routes/telegram/telegramStatusService.js";
import {
	backupsDirectory,
	createTenantEncryptedBackup,
} from "../../../services/backupWorker.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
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
	buildConflictOutcome,
	buildNotFoundOutcome,
	buildValidationOutcome,
	checkOwnerOrAdminPermission,
	checkOwnerOrSystemAdminPermission,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	effectiveUserRole,
	formatMoney,
	isSoloDoctorMode,
	readActionName,
} from "./domainToolGuards.js";

const logger = createApiLogger("manageClinicSettingsCatalog");

const READ_ACTIONS = new Set([
	"list_catalog",
	"get_clinic_profile_and_capabilities",
	"list_audit_events",
	"list_chairs",
	"get_bots_and_backup_status",
]);

const HARD_LOCK_ACTIONS = new Set([
	"upsert_service",
	"update_service_price",
	"update_clinic_capabilities",
	"update_discount_rules",
	"block_day",
	"backup_restore",
	"upsert_chair",
	"deactivate_chair",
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
	z.object({
		action: z.literal("list_chairs"),
		includeInactive: z.boolean().default(false),
	}).strict(),
	z.object({
		action: z.literal("upsert_chair"),
		chairId: z.string().uuid().optional(),
		name: z.string().trim().min(1).max(120),
		room: z.string().trim().max(60).optional(),
		color: z.string().trim().max(24).optional(),
		specialization: z
			.enum([
				"therapist",
				"orthopedist",
				"surgeon",
				"orthodontist",
				"periodontist",
				"hygienist",
				"pediatric",
				"implantologist",
				"radiologist",
				"universal",
			])
			.optional(),
		hasXraySensor: z.boolean().optional(),
		hasMicroscope: z.boolean().optional(),
		hasSurgeryKit: z.boolean().optional(),
		notes: z.string().trim().max(300).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("deactivate_chair"),
		chairId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("get_bots_and_backup_status"),
	}).strict(),
	z.object({
		action: z.literal("backup_restore"),
		mode: z.enum(["create", "status"]).default("create"),
		sanitizeForSupport: z.boolean().default(false),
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
			const denied = await checkToolPermissionWithOverrides(context, "patients.read");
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
			const denied = await checkToolPermissionWithOverrides(context, "settings.write", { allowSoloDoctorOverride: true });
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
			const denied = await checkToolPermissionWithOverrides(context, "settings.write", { allowSoloDoctorOverride: true });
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
			const denied = await checkToolPermissionWithOverrides(context, "settings.read", { allowSoloDoctorOverride: true });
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
			const denied = await checkToolPermissionWithOverrides(context, "schedule.write", {
				allowSoloDoctorOverride: true,
			});
			if (denied) return denied;
			if (!args.date && (!args.startTime || !args.endTime)) {
				return buildValidationOutcome("Укажите date (YYYY-MM-DD) или пару startTime/endTime.");
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`блокировка расписания (${args.chairName}: ${args.note})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const tz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
				const dayBounds = args.date ? getClinicDayBoundsUtc(args.date, tz) : null;
				const startIso = args.startTime
					? new Date(args.startTime).toISOString()
					: dayBounds
						? dayBounds.startUtc.toISOString()
						: "";
				const endIso = args.endTime
					? new Date(args.endTime).toISOString()
					: dayBounds
						? new Date(dayBounds.endUtc.getTime() - 1).toISOString()
						: "";
				if (!startIso || !endIso || Number.isNaN(Date.parse(startIso)) || Number.isNaN(Date.parse(endIso))) {
					return buildValidationOutcome("Укажите date (YYYY-MM-DD) или пару startTime/endTime.");
				}
				if (Date.parse(endIso) <= Date.parse(startIso)) {
					return buildValidationOutcome("Время окончания резерва должно быть позже времени начала.");
				}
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
					timezone: tz,
					startTime: created.startTime,
					endTime: created.endTime,
					note: created.note,
					message: `Расписание заблокировано (${created.chairName}): ${created.note}.`,
				};
			});
		}

		case "list_chairs": {
			const denied = await checkToolPermissionWithOverrides(context, "schedule.read", {
				allowSoloDoctorOverride: true,
			});
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(chairs.organizationId, orgId)];
				if (!args.includeInactive) {
					conds.push(eq(chairs.isActive, true));
				}
				const rows = await tx
					.select({
						id: chairs.id,
						name: chairs.name,
						room: chairs.room,
						color: chairs.color,
						equipment: chairs.equipment,
						specializations: chairs.specializations,
						isActive: chairs.isActive,
					})
					.from(chairs)
					.where(and(...conds))
					.orderBy(asc(chairs.name))
					.limit(50);
				return {
					success: true,
					count: rows.length,
					chairs: rows,
					message: `Найдено кресел и кабинетов: ${rows.length}.`,
				};
			});
		}

		case "upsert_chair": {
			const denied = await checkToolPermissionWithOverrides(context, "settings.write", {
				allowSoloDoctorOverride: true,
			});
			if (denied) return denied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				args.chairId
					? `обновление кресла «${args.name}»`
					: `создание кресла «${args.name}»`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				if (args.chairId) {
					const [existing] = await tx
						.select({ id: chairs.id })
						.from(chairs)
						.where(and(eq(chairs.id, args.chairId), eq(chairs.organizationId, orgId)))
						.limit(1);
					if (!existing) return buildNotFoundOutcome("Кресло не найдено в текущей клинике.");
					await updateChairProfileWithTx(tx, orgId, args.chairId, {
						name: args.name,
						...(args.room !== undefined ? { room: args.room } : {}),
						...(args.color !== undefined ? { color: args.color } : {}),
						...(args.specialization !== undefined ? { specialization: args.specialization } : {}),
						...(args.hasXraySensor !== undefined ? { hasXraySensor: args.hasXraySensor } : {}),
						...(args.hasMicroscope !== undefined ? { hasMicroscope: args.hasMicroscope } : {}),
						...(args.hasSurgeryKit !== undefined ? { hasSurgeryKit: args.hasSurgeryKit } : {}),
						...(args.notes !== undefined ? { notes: args.notes } : {}),
					});
					return {
						success: true,
						operation: "updated",
						chairId: args.chairId,
						name: args.name,
						message: `Кресло «${args.name}» обновлено.`,
					};
				}
				const createdId = await createChairWithTx(tx, orgId, {
					name: args.name,
					room: args.room ?? "",
					color: args.color ?? "#0f766e",
					specialization: args.specialization ?? "universal",
					hasXraySensor: args.hasXraySensor ?? false,
					hasMicroscope: args.hasMicroscope ?? false,
					hasSurgeryKit: args.hasSurgeryKit ?? false,
					notes: args.notes ?? "",
				});
				return {
					success: true,
					operation: "created",
					chairId: createdId,
					name: args.name,
					message: `Кресло «${args.name}» добавлено в клинику.`,
				};
			});
		}

		case "deactivate_chair": {
			const denied = await checkToolPermissionWithOverrides(context, "settings.write", {
				allowSoloDoctorOverride: true,
			});
			if (denied) return denied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`отключение кресла ${args.chairId}`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [existing] = await tx
					.select({ id: chairs.id, name: chairs.name })
					.from(chairs)
					.where(and(eq(chairs.id, args.chairId), eq(chairs.organizationId, orgId)))
					.limit(1);
				if (!existing) return buildNotFoundOutcome("Кресло не найдено в текущей клинике.");
				await deactivateChairWithTx(tx, orgId, args.chairId);
				return {
					success: true,
					chairId: existing.id,
					name: existing.name,
					isActive: false,
					message: `Кресло «${existing.name}» отключено.`,
				};
			});
		}

		case "get_bots_and_backup_status": {
			const denied = await checkToolPermissionWithOverrides(context, "settings.read", {
				allowSoloDoctorOverride: true,
			});
			if (denied) return denied;
			let telegramSummary: Record<string, unknown> = { available: false };
			try {
				const tgStatus = await buildTelegramBotStatus(orgId);
				telegramSummary = {
					available: true,
					mode: tgStatus.mode,
					botUsername: tgStatus.botUsername,
					tokenConfigured: tgStatus.tokenConfigured,
					webhookReady: tgStatus.webhookReady,
					activeChatLinkCount: tgStatus.activeChatLinkCount,
					warningsCount: tgStatus.warnings.length,
				};
			} catch (tgErr: unknown) {
				telegramSummary = {
					available: false,
					error: tgErr instanceof Error ? tgErr.message : String(tgErr),
				};
			}

			const backupDir = backupsDirectory();
			const backups: Array<{ filename: string; sizeBytes: number; updatedAt: string }> = [];
			try {
				const entries = await fsPromises.readdir(backupDir);
				const expectedPrefix = `org_${orgId.toLowerCase()}_`;
				for (const name of entries) {
					const lower = name.toLowerCase();
					if (
						!lower.endsWith(".dentalbackup") &&
						!lower.endsWith(".enc") &&
						!lower.endsWith(".dentetb2") &&
						!lower.endsWith(".json.gz")
					) {
						continue;
					}
					if (!lower.startsWith(expectedPrefix)) {
						continue;
					}
					const st = await fsPromises.stat(path.join(backupDir, name));
					backups.push({
						filename: name,
						sizeBytes: st.size,
						updatedAt: st.mtime.toISOString(),
					});
				}
				backups.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
			} catch (dirErr: unknown) {
				logger.debug(
					{ err: safeLogError(dirErr), backupDir },
					"Backup directory unavailable while collecting backup status",
				);
			}
			return {
				success: true,
				telegram: telegramSummary,
				backupsCount: backups.length,
				latestBackups: backups.slice(0, 10),
				message: `Статус получен: резервных копий ${backups.length}, Telegram ${telegramSummary.tokenConfigured ? "подключён" : "не настроен"}.`,
			};
		}

		case "backup_restore": {
			const denied = checkOwnerOrSystemAdminPermission(context, "Резервное копирование базы клиники");
			if (denied) return denied;
			if (args.mode === "status") {
				return handleManageClinicSettingsCatalog({ action: "get_bots_and_backup_status" }, context);
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				"создание зашифрованной резервной копии базы клиники",
			);
			if (guard) return guard;
			const backupRes = await createTenantEncryptedBackup(orgId, {
				sanitizeForSupport: args.sanitizeForSupport,
			});
			if (!backupRes.success) {
				return buildConflictOutcome(
					`Не удалось создать резервную копию: ${backupRes.error ?? "проверьте ключ шифрования и доступ к базе"}.`,
				);
			}
			const createdFilename = backupRes.filePath ? path.basename(backupRes.filePath) : "backup.dentalbackup";
			return {
				success: true,
				mode: "create",
				filename: createdFilename,
				sizeBytes: backupRes.sizeBytes,
				sha256: backupRes.sha256,
				message: `Резервная копия «${createdFilename}» создана.`,
			};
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
