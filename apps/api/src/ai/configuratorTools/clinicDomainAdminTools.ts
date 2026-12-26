import { generateUuidV7, sanitizeAuditPayload } from "@dental/shared";
import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	autopilotSequences,
	clinicalAuditLogs,
	doctorCommissions,
	documentTemplates,
	patientAbonements,
	services,
	users,
} from "../../db/schema.js";
import { roleHasPermissionWithOverrides } from "../../security/permissions.js";
import { fetchRoleMatrixOverrides } from "../../security/permissionsModules/index.js";
import { listClinicSecretMetadata } from "../../services/settings/clinicSecretVaultService.js";
import {
	applySettingsDiffBatch,
	ConfiguratorRbacError,
	type ConfiguratorActorContext,
} from "../c1c4/configuratorService.js";
import { zodToJsonSchema, type DentalToolContext, type DentalToolEntry } from "../dentalTools/types.js";
import { validateExternalHttpUrl } from "../c1c4/ssrfEgressGuard.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function actorFrom(context: DentalToolContext): ConfiguratorActorContext {
	return {
		organizationId: context.organizationId,
		userId: context.userId ?? context.doctorId ?? context.organizationId,
		userRole: context.userRole ?? "doctor",
		branchId: context.branchId ?? null,
		isSoloDoctor: context.clinicMode === "solo_doctor",
	};
}

const managePricelistSchema = z
	.object({
		action: z.enum([
			"list_services",
			"update_service_price",
			"list_document_templates",
		]),
		query: z.string().trim().max(120).optional(),
		serviceId: z.string().uuid().optional(),
		priceKopecks: z.number().int().nonnegative().max(1_000_000_000).optional(),
		limit: z.number().int().min(1).max(50).default(20),
	})
	.strict();

export const managePricelistUiAndTemplatesTool: DentalToolEntry<
	typeof managePricelistSchema
> = {
	name: "manage_pricelist_ui_and_templates_tool",
	description:
		"Управление прейскурантом (строго в копейках BIGINT) и просмотр печатных шаблонов документов клиники.",
	titleRu: "Прейскурант и шаблоны документов",
	schema: managePricelistSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "manage_pricelist_ui_and_templates_tool",
			description:
				"Управление прейскурантом (строго в копейках BIGINT) и просмотр печатных шаблонов документов клиники.",
			parameters: zodToJsonSchema(managePricelistSchema),
		},
	},
	async handler(args, context) {
		const actor = actorFrom(context);
		if (args.action === "list_services") {
			const rows = await withTenantReadCtx(actor.organizationId, async (tx) => {
				const conds = [eq(services.organizationId, actor.organizationId)];
				if (args.query) {
					conds.push(ilike(services.title, `%${args.query}%`));
				}
				return tx
					.select({
						id: services.id,
						code: services.code,
						title: services.title,
						category: services.category,
						priceKopecks: services.priceKopecks,
						isActive: services.isActive,
					})
					.from(services)
					.where(and(...conds))
					.orderBy(services.title)
					.limit(args.limit);
			});
			return { services: rows };
		}

		if (args.action === "list_document_templates") {
			const rows = await withTenantReadCtx(actor.organizationId, async (tx) =>
				tx
					.select({
						id: documentTemplates.id,
						name: documentTemplates.name,
						systemAlias: documentTemplates.systemAlias,
						type: documentTemplates.type,
						isBlock: documentTemplates.isBlock,
					})
					.from(documentTemplates)
					.where(
						or(
							eq(documentTemplates.organizationId, actor.organizationId),
							isNull(documentTemplates.organizationId),
						),
					)
					.orderBy(documentTemplates.name)
					.limit(args.limit),
			);
			return { templates: rows };
		}

		const overrides = await fetchRoleMatrixOverrides(actor.organizationId);
		const canWrite =
			actor.userRole === "owner" ||
			actor.userRole === "system_admin" ||
			roleHasPermissionWithOverrides(actor.userRole, "settings.write", overrides);
		if (!canWrite) {
			throw new ConfiguratorRbacError(
				"Нет прав на изменение цен прейскуранта.",
			);
		}
		if (!args.serviceId || args.priceKopecks === undefined) {
			throw new Error(
				"Для обновления цены требуются serviceId и priceKopecks.",
			);
		}
		const targetServiceId = args.serviceId;
		const nextPriceKopecks = BigInt(Math.round(args.priceKopecks));
		const [updated] = await withTenantWriteCtx(actor.organizationId, async (tx) =>
			tx
				.update(services)
				.set({ priceKopecks: nextPriceKopecks })
				.where(
					and(
						eq(services.id, targetServiceId),
						eq(services.organizationId, actor.organizationId),
					),
				)
				.returning({
					id: services.id,
					code: services.code,
					title: services.title,
					priceKopecks: services.priceKopecks,
				}),
		);
		if (!updated) {
			throw new Error("Услуга прейскуранта не найдена в текущей клинике.");
		}
		return { updatedService: updated };
	},
};

const manageLoyaltySchema = z
	.object({
		action: z.enum(["summary_abonements", "configure_loyalty_settings"]),
		cashbackPercent: z.number().min(0).max(50).optional(),
		maxBonusSharePercent: z.number().min(0).max(100).optional(),
		limit: z.number().int().min(1).max(50).default(20),
	})
	.strict();

export const manageLoyaltyAbonementsTool: DentalToolEntry<
	typeof manageLoyaltySchema
> = {
	name: "manage_loyalty_abonements_tool",
	description:
		"Просмотр активных абонементов и настройка параметров бонусной программы клиники.",
	titleRu: "Лояльность и абонементы",
	schema: manageLoyaltySchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "manage_loyalty_abonements_tool",
			description:
				"Просмотр активных абонементов и настройка параметров бонусной программы клиники.",
			parameters: zodToJsonSchema(manageLoyaltySchema),
		},
	},
	async handler(args, context) {
		const actor = actorFrom(context);
		if (args.action === "summary_abonements") {
			const rows = await withTenantReadCtx(actor.organizationId, async (tx) =>
				tx
					.select({
						id: patientAbonements.id,
						title: patientAbonements.title,
						status: patientAbonements.status,
						remainingUnits: patientAbonements.remainingUnits,
						totalUnits: patientAbonements.totalUnits,
						purchasePriceKopecks: patientAbonements.purchasePriceKopecks,
					})
					.from(patientAbonements)
					.where(eq(patientAbonements.organizationId, actor.organizationId))
					.orderBy(desc(patientAbonements.createdAt))
					.limit(args.limit),
			);
			return { abonements: rows };
		}

		const patches: Array<{ key: string; value: unknown; scopeType: "org" }> = [];
		if (args.cashbackPercent !== undefined) {
			patches.push({
				key: "billing.loyaltyCashbackPercent",
				value: args.cashbackPercent,
				scopeType: "org",
			});
		}
		if (args.maxBonusSharePercent !== undefined) {
			patches.push({
				key: "billing.loyaltyMaxPaySharePercent",
				value: args.maxBonusSharePercent,
				scopeType: "org",
			});
		}
		if (patches.length === 0) {
			return {
				updatedCount: 0,
				messageRu: "Нет параметров для обновления лояльности.",
			};
		}
		return applySettingsDiffBatch({
			actor,
			payload: {
				patches,
				reason: "Настройка бонусной программы через ассистента",
			},
		});
	},
};

const manageAutopilotSchema = z
	.object({
		action: z.enum(["list_sequences", "toggle_autopilot_recall"]),
		enabled: z.boolean().optional(),
		limit: z.number().int().min(1).max(50).default(20),
	})
	.strict();

export const manageAutopilotSequencesTool: DentalToolEntry<
	typeof manageAutopilotSchema
> = {
	name: "manage_autopilot_sequences_tool",
	description:
		"Мониторинг и настройка сценариев авто-возврата пациентов и напоминаний.",
	titleRu: "Сценарии авто-коммуникаций",
	schema: manageAutopilotSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "manage_autopilot_sequences_tool",
			description:
				"Мониторинг и настройка сценариев авто-возврата пациентов и напоминаний.",
			parameters: zodToJsonSchema(manageAutopilotSchema),
		},
	},
	async handler(args, context) {
		const actor = actorFrom(context);
		if (args.action === "list_sequences") {
			const rows = await withTenantReadCtx(actor.organizationId, async (tx) =>
				tx
					.select({
						id: autopilotSequences.id,
						sequenceKind: autopilotSequences.sequenceKind,
						status: autopilotSequences.status,
						currentStep: autopilotSequences.currentStep,
						nextStepAt: autopilotSequences.nextStepAt,
					})
					.from(autopilotSequences)
					.where(eq(autopilotSequences.organizationId, actor.organizationId))
					.orderBy(desc(autopilotSequences.updatedAt))
					.limit(args.limit),
			);
			return { sequences: rows };
		}

		return applySettingsDiffBatch({
			actor,
			payload: {
				patches: [
					{
						key: "autopilot.general.master_enabled",
						value: args.enabled ?? true,
						scopeType: "org",
					},
				],
				reason: "Управление сценарием авто-возврата пациентов",
			},
		});
	},
};

const manageStaffRbacSchema = z
	.object({
		action: z.enum([
			"list_staff",
			"set_role_overrides",
			"update_staff_role",
			"update_doctor_rate",
		]),
		staffId: z.string().uuid().optional(),
		role: z.string().trim().min(2).max(60).optional(),
		rateBasisPoints: z.number().int().min(0).max(10_000).optional(),
		specialty: z.string().trim().min(2).max(60).optional(),
		allow: z.array(z.string().trim().min(2).max(80)).max(30).optional(),
		deny: z.array(z.string().trim().min(2).max(80)).max(30).optional(),
	})
	.strict();

export const manageStaffAndRbacTool: DentalToolEntry<
	typeof manageStaffRbacSchema
> = {
	name: "manage_staff_and_rbac_tool",
	description:
		"Просмотр списка сотрудников и ролей клиники, а также управление матрицей прав доступа (только для владельца/ИТ-администратора).",
	titleRu: "Сотрудники и матрица прав",
	schema: manageStaffRbacSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: true,
	definition: {
		type: "function",
		function: {
			name: "manage_staff_and_rbac_tool",
			description:
				"Просмотр списка сотрудников и ролей клиники, а также управление матрицей прав доступа (только для владельца/ИТ-администратора).",
			parameters: zodToJsonSchema(manageStaffRbacSchema),
		},
	},
	async handler(args, context) {
		const actor = actorFrom(context);
		if (actor.userRole !== "owner" && actor.userRole !== "system_admin") {
			throw new ConfiguratorRbacError(
				"Просмотр и изменение матрицы прав доступны только владельцу или системному администратору.",
			);
		}
		if (args.action === "list_staff") {
			const rows = await withTenantReadCtx(actor.organizationId, async (tx) =>
				tx
					.select({
						id: users.id,
						fullName: users.fullName,
						role: users.role,
						isActive: users.isActive,
					})
					.from(users)
					.where(eq(users.organizationId, actor.organizationId))
					.orderBy(users.fullName)
					.limit(100),
			);
			return { staff: rows };
		}

		if (args.action === "update_staff_role") {
			if (!args.staffId || !args.role) {
				throw new Error("Для смены роли сотрудника укажите staffId и role.");
			}
			const staffId = args.staffId;
			const nextRole = args.role;
			const [updated] = await withTenantWriteCtx(actor.organizationId, async (tx) =>
				tx
					.update(users)
					.set({ role: nextRole })
					.where(
						and(
							eq(users.id, staffId),
							eq(users.organizationId, actor.organizationId),
						),
					)
					.returning({
						id: users.id,
						fullName: users.fullName,
						role: users.role,
					}),
			);
			if (!updated) {
				throw new Error("Сотрудник не найден в текущей клинике.");
			}
			return {
				success: true,
				updatedStaff: updated,
				message: `Роль сотрудника ${updated.fullName} обновлена на «${updated.role}».`,
			};
		}

		if (args.action === "update_doctor_rate") {
			if (!args.staffId || args.rateBasisPoints === undefined) {
				throw new Error("Для изменения ставки врача укажите staffId и rateBasisPoints.");
			}
			const staffId = args.staffId;
			const pctStr = (args.rateBasisPoints / 100).toFixed(2);
			return withTenantWriteCtx(actor.organizationId, async (tx) => {
				const [staffRow] = await tx
					.select({ id: users.id, fullName: users.fullName })
					.from(users)
					.where(
						and(
							eq(users.id, staffId),
							eq(users.organizationId, actor.organizationId),
						),
					)
					.limit(1);
				if (!staffRow) {
					throw new Error("Сотрудник не найден в текущей клинике.");
				}
				const [existing] = await tx
					.select({
						id: doctorCommissions.id,
						commissionPercent: doctorCommissions.commissionPercent,
						specialty: doctorCommissions.specialty,
						isActive: doctorCommissions.isActive,
					})
					.from(doctorCommissions)
					.where(
						and(
							eq(doctorCommissions.organizationId, actor.organizationId),
							eq(doctorCommissions.userId, staffId),
							eq(doctorCommissions.isActive, true),
						),
					)
					.limit(1);
				let savedCommission:
					| {
							id: string;
							commissionPercent: string;
							specialty: string | null;
							isActive: boolean;
					  }
					| undefined;
				if (existing) {
					const [updated] = await tx
						.update(doctorCommissions)
						.set({
							commissionPercent: pctStr,
							commissionPct: pctStr,
							...(args.specialty ? { specialty: args.specialty } : {}),
						})
						.where(
							and(
								eq(doctorCommissions.id, existing.id),
								eq(doctorCommissions.organizationId, actor.organizationId),
							),
						)
						.returning({
							id: doctorCommissions.id,
							commissionPercent: doctorCommissions.commissionPercent,
							specialty: doctorCommissions.specialty,
							isActive: doctorCommissions.isActive,
						});
					savedCommission = updated;
				} else {
					const [inserted] = await tx
						.insert(doctorCommissions)
						.values({
							organizationId: actor.organizationId,
							userId: staffId,
							doctorId: staffId,
							specialty: args.specialty ?? "universal",
							commissionPercent: pctStr,
							commissionPct: pctStr,
							isActive: true,
						})
						.returning({
							id: doctorCommissions.id,
							commissionPercent: doctorCommissions.commissionPercent,
							specialty: doctorCommissions.specialty,
							isActive: doctorCommissions.isActive,
						});
					savedCommission = inserted;
				}
				const oldState = existing
					? {
							commissionId: existing.id,
							commissionPercent: existing.commissionPercent,
							specialty: existing.specialty ?? "universal",
							isActive: existing.isActive,
						}
					: null;
				const newState = {
					commissionId: savedCommission?.id ?? null,
					commissionPercent: pctStr,
					rateBasisPoints: args.rateBasisPoints,
					specialty: savedCommission?.specialty ?? (args.specialty ?? "universal"),
					isActive: savedCommission?.isActive ?? true,
				};
				const auditReason = existing
					? `Изменена ставка сотрудника: ${existing.commissionPercent}% → ${pctStr}%`
					: `Установлена ставка сотрудника: ${pctStr}%`;
				const auditActorUserId =
					typeof context.userId === "string" && UUID_RE.test(context.userId)
						? context.userId
						: typeof context.doctorId === "string" && UUID_RE.test(context.doctorId)
							? context.doctorId
							: null;
				const auditId = generateUuidV7();
				const auditCreatedAt = new Date();
				await recordAuditEventInDb(
					actor.organizationId,
					{
						id: auditId,
						createdAt: auditCreatedAt,
						entityType: "payroll",
						entityId: staffId,
						action: "salary_rate_change",
						reason: auditReason,
						actorUserId: auditActorUserId,
					},
					tx,
				);
				await tx.insert(clinicalAuditLogs).values({
					id: auditId,
					organizationId: actor.organizationId,
					actorUserId: auditActorUserId,
					userId: auditActorUserId,
					eventType: "ADMIN_AUDIT",
					action: "SALARY_RATE_CHANGE",
					resourceType: "payroll",
					entityType: "payroll",
					entityId: staffId,
					meta: sanitizeAuditPayload({
						source: "server",
						staffId,
						rateBasisPoints: args.rateBasisPoints,
						oldState,
						newState,
						reason: auditReason,
					}),
					createdAt: auditCreatedAt,
				});
				return {
					success: true,
					staffId,
					rateBasisPoints: args.rateBasisPoints,
					commissionPercent: pctStr,
					message: `Ставка сотрудника ${staffRow.fullName} обновлена: ${pctStr}%.`,
				};
			});
		}

		if (!args.role) {
			throw new Error("Укажите роль для обновления матрицы прав.");
		}
		return applySettingsDiffBatch({
			actor,
			payload: {
				patches: [
					{
						key: "security.rbacMatrixOverrides",
						value: {
							[args.role]: {
								allow: args.allow ?? [],
								deny: args.deny ?? [],
							},
						},
						scopeType: "org",
					},
				],
				reason: `Обновление прав роли ${args.role}`,
			},
		});
	},
};

const testConnectionSchema = z
	.object({
		targetUrl: z.string().trim().url().max(500).optional(),
		secretKey: z.string().trim().min(1).max(120).optional(),
		allowPrivateLan: z.boolean().default(false),
	})
	.strict();

export const testClinicConnectionTool: DentalToolEntry<
	typeof testConnectionSchema
> = {
	name: "test_clinic_connection_tool",
	description:
		"Проверка корректности интеграции, URL-адреса (SSRF-контроль) и наличия ключа в сейфе секретов без раскрытия самого секрета.",
	titleRu: "Проверка подключения интеграции",
	schema: testConnectionSchema,
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	destructive: false,
	definition: {
		type: "function",
		function: {
			name: "test_clinic_connection_tool",
			description:
				"Проверка корректности интеграции, URL-адреса (SSRF-контроль) и наличия ключа в сейфе секретов без раскрытия самого секрета.",
			parameters: zodToJsonSchema(testConnectionSchema),
		},
	},
	async handler(args, context) {
		const rawRole = context.userRole?.trim().toLowerCase() ?? "";
		const isDirectPrivileged =
			rawRole === "owner" ||
			rawRole === "system_admin" ||
			(context.clinicMode === "solo_doctor" && rawRole === "doctor");
		let canTestConnection = isDirectPrivileged;
		if (!canTestConnection && rawRole !== "") {
			const overrides = await fetchRoleMatrixOverrides(context.organizationId);
			canTestConnection = roleHasPermissionWithOverrides(rawRole, "settings.write", overrides);
		}
		if (!canTestConnection) {
			throw new ConfiguratorRbacError(
				"Проверка подключений и метаданных секретов доступна только владельцу, системному администратору или роли с правом изменения настроек.",
			);
		}
		const actor = actorFrom(context);
		let urlSafe: { ok: boolean; error?: string; host?: string } = {
			ok: true,
		};
		if (args.targetUrl) {
			const validated = await validateExternalHttpUrl(args.targetUrl, {
				allowPrivateLan: args.allowPrivateLan,
			});
			if (!validated.valid || !validated.normalizedUrl) {
				urlSafe = { ok: false, error: validated.error ?? "Некорректный URL" };
			} else {
				const parsedUrl = new URL(validated.normalizedUrl);
				urlSafe = { ok: true, host: parsedUrl.hostname.toLowerCase() };
			}
		}

		let secretPresent = false;
		let allowedHosts: string[] = [];
		if (args.secretKey) {
			const secrets = await listClinicSecretMetadata(actor.organizationId);
			const found = secrets.find((s) => s.secretKey === args.secretKey);
			if (found) {
				secretPresent = true;
				allowedHosts = found.allowedEgressHosts;
			}
		}

		const hostAllowed =
			!args.secretKey ||
			!urlSafe.host ||
			allowedHosts.includes(urlSafe.host);

		return {
			urlCheck: urlSafe,
			secretConfigured: secretPresent,
			secretAllowedEgressHosts: allowedHosts,
			egressHostPinValid: hostAllowed,
		};
	},
};
