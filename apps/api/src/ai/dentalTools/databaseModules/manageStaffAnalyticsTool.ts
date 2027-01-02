/**
 * manageStaffAnalyticsTool.ts — Domain multiplexer for staff, chairs, shift rosters,
 * internal staff chat, executive KPI/PnL, chair utilization, no-show heatmap,
 * curator queue, marketing leads summary, and doctor payroll (IDENT model).
 *
 * Strict RBAC (Mandate 8n):
 * - `get_executive_kpi_pnl` & `get_marketing_leads_summary`: requires `analytics.pnl`
 *   (owner/head_doctor/manager/accountant, or solo_doctor for own practice).
 *   Strictly denies non-solo doctor, admin, administrator, registrar, curator.
 * - `get_doctor_payroll`: hidden in `solo_doctor`. For team mode, requires `payroll.read`
 *   for other doctors or `payroll.read.own` strictly scoped to `context.userId`.
 *   ZERO hardcoded `30%` / `0.4%` rates — uses `resolveDoctorCommissionContext` + `calculateDoctorPeriodPayroll`.
 */

import { randomUUID } from "node:crypto";
import { calculateDoctorPeriodPayroll } from "@dental/shared";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	chairs,
	crmLeads,
	doctorShiftRosters,
	staffChatChannels,
	staffChatMessages,
	users,
} from "../../../db/schema.js";
import { fetchCuratorAnalyticsPayload } from "../../../routes/analytics/curatorQuery.js";
import {
	queryExecutiveKpiAndFunnel,
	resolveExecutiveDateRange,
} from "../../../routes/analytics/executiveKpiQuery.js";
import { calculateNoShowHeatmap } from "../../../routes/analytics/noShowHeatmapCalculator.js";
import { calculateChairUtilization } from "../../../routes/analytics/utilizationRoutes.js";
import { fetchDoctorPayrollDataset } from "../../../routes/payrollModules/payrollDatasetQuery.js";
import { closeSettlementPeriodInDb } from "../../../routes/payrollSettlementDbQueries.js";
import {
	computePayrollPeriodKey,
	fetchActiveDoctorProfiles,
	formatDateIsoInTimeZone,
	resolveClinicTimeZone,
	resolveDoctorCommissionContext,
	resolvePeriodDateBoundsInTimeZone,
} from "../../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	createOpenAIToolDefinition,
	type DentalToolContext,
	type DentalToolEntry,
} from "../types.js";
import {
	buildForbiddenOutcome,
	buildNotFoundOutcome,
	buildSoloHiddenOutcome,
	checkCashboxStaffAllowed,
	checkExecutivePnlPermissionWithOverrides,
	checkToolPermissionWithOverrides,
	checkTwoPhaseConfirmation,
	createMutationIdempotencyKey,
	effectiveUserRole,
	formatMoney,
	isSoloDoctorMode,
	readActionName,
} from "./domainToolGuards.js";
import {
	fetchRoleMatrixOverrides,
	roleHasPermissionWithOverrides,
} from "../../../security/permissions.js";

const HARD_LOCK_ACTIONS = new Set([
	"send_staff_chat_message",
	"accrue_payroll",
	"payout_payroll",
	"upsert_shift_roster",
	"create_staff_member",
	"deactivate_staff_member",
]);

const READ_ACTIONS = new Set([
	"list_staff_and_chairs",
	"list_shift_rosters",
	"list_staff_chat",
	"get_executive_kpi_pnl",
	"get_chair_utilization",
	"get_noshow_heatmap",
	"get_curator_queue",
	"get_marketing_leads_summary",
	"get_doctor_payroll",
]);

export const manageStaffAnalyticsSchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("list_staff_and_chairs") }).strict(),
	z.object({
		action: z.literal("list_shift_rosters"),
		dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		limit: z.number().int().min(1).max(60).default(30),
	}).strict(),
	z.object({
		action: z.literal("list_staff_chat"),
		channelSlug: z.string().trim().max(60).optional(),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("send_staff_chat_message"),
		channelSlug: z.string().trim().max(60).default("general"),
		content: z.string().trim().min(1).max(2000),
		urgency: z.enum(["normal", "urgent", "critical"]).default("normal"),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("get_executive_kpi_pnl"),
		period: z.enum(["day", "yesterday", "week", "month", "quarter", "year"]).default("month"),
	}).strict(),
	z.object({
		action: z.literal("get_chair_utilization"),
		period: z.enum(["day", "week", "month", "quarter"]).default("month"),
	}).strict(),
	z.object({
		action: z.literal("get_noshow_heatmap"),
		daysBack: z.number().int().min(7).max(365).default(30),
	}).strict(),
	z.object({
		action: z.literal("get_curator_queue"),
		limit: z.number().int().min(1).max(50).default(20),
	}).strict(),
	z.object({
		action: z.literal("get_marketing_leads_summary"),
	}).strict(),
	z.object({
		action: z.literal("get_doctor_payroll"),
		doctorId: z.string().uuid().optional(),
		fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
	}).strict(),
	z.object({
		action: z.literal("accrue_payroll"),
		doctorId: z.string().uuid(),
		fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		advancePayoutKopecks: z.number().int().min(0).optional(),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("payout_payroll"),
		doctorId: z.string().uuid(),
		fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
		advancePayoutKopecks: z.number().int().min(0).optional(),
		idempotencyKey: z.string().uuid().optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("upsert_shift_roster"),
		rosterId: z.string().trim().max(80).optional(),
		doctorId: z.string().uuid(),
		doctorName: z.string().trim().min(2).max(160).optional(),
		chairId: z.string().uuid().optional(),
		dateIso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		startTime: z.string().regex(/^\d{2}:\d{2}$/),
		endTime: z.string().regex(/^\d{2}:\d{2}$/),
		role: z.string().trim().max(40).optional(),
		specialty: z.string().trim().max(80).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("create_staff_member"),
		fullName: z.string().trim().min(2).max(160),
		role: z.enum([
			"doctor",
			"assistant",
			"senior_nurse",
			"registrar",
			"admin",
			"senior_admin",
			"curator",
			"head_doctor",
			"accountant",
			"call_center",
			"marketer",
		]).default("doctor"),
		phone: z.string().trim().max(40).optional(),
		email: z.string().trim().max(160).optional(),
		specialties: z.array(z.string().trim().max(80)).max(10).optional(),
		confirmed: z.boolean().optional(),
	}).strict(),
	z.object({
		action: z.literal("deactivate_staff_member"),
		staffId: z.string().uuid(),
		confirmed: z.boolean().optional(),
	}).strict(),
]);

export type ManageStaffAnalyticsInput = z.infer<typeof manageStaffAnalyticsSchema>;

export async function handleManageStaffAnalytics(
	args: ManageStaffAnalyticsInput,
	context: DentalToolContext,
): Promise<unknown> {
	const orgId = context.organizationId;

	switch (args.action) {
		case "list_staff_and_chairs": {
			const permDenied = await checkToolPermissionWithOverrides(context, "schedule.read");
			if (permDenied) return permDenied;
			return withTenantReadCtx(orgId, async (tx) => {
				const staffRows = await tx
					.select({
						id: users.id,
						fullName: users.fullName,
						role: users.role,
						isActive: users.isActive,
						specialties: users.specialties,
					})
					.from(users)
					.where(eq(users.organizationId, orgId))
					.orderBy(asc(users.fullName))
					.limit(100);
				const chairRows = await tx
					.select({
						id: chairs.id,
						name: chairs.name,
						room: chairs.room,
						isActive: chairs.isActive,
					})
					.from(chairs)
					.where(eq(chairs.organizationId, orgId))
					.orderBy(asc(chairs.name))
					.limit(50);
				return {
					success: true,
					staffCount: staffRows.length,
					chairsCount: chairRows.length,
					staff: staffRows,
					chairs: chairRows,
					message: `Сотрудников: ${staffRows.length}, кресел: ${chairRows.length}.`,
				};
			});
		}

		case "list_shift_rosters": {
			const permDenied = await checkToolPermissionWithOverrides(context, "schedule.read");
			if (permDenied) return permDenied;
			return withTenantReadCtx(orgId, async (tx) => {
				const conds = [eq(doctorShiftRosters.organizationId, orgId)];
				if (args.dateFrom) conds.push(gte(doctorShiftRosters.dateIso, args.dateFrom));
				if (args.dateTo) conds.push(lte(doctorShiftRosters.dateIso, args.dateTo));
				const rows = await tx
					.select()
					.from(doctorShiftRosters)
					.where(and(...conds))
					.orderBy(asc(doctorShiftRosters.dateIso))
					.limit(args.limit);
				return {
					success: true,
					count: rows.length,
					rosters: rows,
					message: `Найдено смен врачей в графике: ${rows.length}.`,
				};
			});
		}

		case "list_staff_chat": {
			const permDenied = await checkToolPermissionWithOverrides(context, "schedule.read");
			if (permDenied) return permDenied;
			return withTenantReadCtx(orgId, async (tx) => {
				const channels = await tx
					.select()
					.from(staffChatChannels)
					.where(eq(staffChatChannels.organizationId, orgId))
					.orderBy(asc(staffChatChannels.name))
					.limit(20);
				const targetChannel = args.channelSlug
					? channels.find((c) => c.slug === args.channelSlug)
					: channels[0];
				const messages = targetChannel
					? await tx
							.select()
							.from(staffChatMessages)
							.where(
								and(
									eq(staffChatMessages.organizationId, orgId),
									eq(staffChatMessages.channelId, targetChannel.id),
								),
							)
							.orderBy(desc(staffChatMessages.createdAt))
							.limit(args.limit)
					: [];
				return {
					success: true,
					channels: channels.map((c) => ({ id: c.id, slug: c.slug, name: c.name })),
					activeChannel: targetChannel ? { id: targetChannel.id, slug: targetChannel.slug, name: targetChannel.name } : null,
					messages: messages.reverse(),
					message: `Каналов: ${channels.length}, сообщений: ${messages.length}.`,
				};
			});
		}

		case "send_staff_chat_message": {
			const role = effectiveUserRole(context);
			if (!role) {
				return buildForbiddenOutcome("Роль сотрудника не определена.");
			}
			const chatOverrides = await fetchRoleMatrixOverrides(orgId);
			const canWriteStaffChat =
				roleHasPermissionWithOverrides(role, "schedule.write", chatOverrides) ||
				roleHasPermissionWithOverrides(role, "communications.write", chatOverrides);
			if (!canWriteStaffChat) {
				return buildForbiddenOutcome(
					"Недостаточно прав для отправки сообщений во внутренний чат сотрудников.",
				);
			}
			if (!context.userId) {
				return buildForbiddenOutcome(
					"Для отправки сообщения требуется личная авторизация сотрудника.",
				);
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`отправка сообщения в чат сотрудников (#${args.channelSlug})`,
			);
			if (guard) return guard;
			const senderUserId = context.userId;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [channel] = await tx
					.select()
					.from(staffChatChannels)
					.where(
						and(
							eq(staffChatChannels.organizationId, orgId),
							eq(staffChatChannels.slug, args.channelSlug),
						),
					)
					.limit(1);
				if (!channel) {
					return buildNotFoundOutcome(
						`Канал чата сотрудников «#${args.channelSlug}» не найден.`,
					);
				}
				const [senderUser] = await tx
					.select({ fullName: users.fullName, isActive: users.isActive })
					.from(users)
					.where(and(eq(users.id, senderUserId), eq(users.organizationId, orgId)))
					.limit(1);
				if (!senderUser || !senderUser.isActive || !senderUser.fullName.trim()) {
					return buildForbiddenOutcome(
						"Не удалось подтвердить активную учётную запись отправителя.",
					);
				}
				const [msg] = await tx
					.insert(staffChatMessages)
					.values({
						organizationId: orgId,
						channelId: channel.id,
						senderUserId,
						senderName: senderUser.fullName.trim(),
						senderRole: role,
						messageType: "text",
						content: args.content,
						urgency: args.urgency,
					})
					.returning();
				return {
					success: true,
					channelSlug: channel.slug,
					messageId: msg?.id,
					message: `Сообщение отправлено в чат сотрудников (#${channel.slug}).`,
				};
			});
		}

		case "get_executive_kpi_pnl": {
			const denied = await checkExecutivePnlPermissionWithOverrides(context);
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const tz = await resolveClinicTimeZone(tx, orgId);
				const range = resolveExecutiveDateRange(args.period, undefined, undefined, tz);
				const docs = await tx
					.select({ id: users.id })
					.from(users)
					.where(and(eq(users.organizationId, orgId), eq(users.isActive, true)));
				const result = await queryExecutiveKpiAndFunnel(orgId, range, Math.max(1, docs.length), tx);
				return {
					success: true,
					period: args.period,
					timezone: tz,
					totalRevenueKopecks: String(result.totalRevenueKopecks),
					totalRevenueFormatted: formatMoney(result.totalRevenueKopecks).formatted,
					totalAppointments: result.totalAppointments,
					plansPresentedCount: result.plansPresentedCount,
					kpis: result.kpis,
					funnelStages: result.funnelStages,
					message: `Финансовая сводка за период (${args.period}): выручка ${formatMoney(result.totalRevenueKopecks).formatted}, записей ${result.totalAppointments}.`,
				};
			});
		}

		case "get_chair_utilization": {
			const denied = await checkToolPermissionWithOverrides(context, "analytics.read", { allowSoloDoctorOverride: true });
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const tz = await resolveClinicTimeZone(tx, orgId);
				const range = resolveExecutiveDateRange(args.period, undefined, undefined, tz);
				const util = await calculateChairUtilization(orgId, range.startDate, range.endDate, undefined, tx);
				return {
					success: true,
					period: args.period,
					chairOccupancyRate: util.chairOccupancyRate,
					chairs: util.chairUtilizationJson,
					message: `Загрузка кресел за период (${args.period}): ${util.chairOccupancyRate}%.`,
				};
			});
		}

		case "get_noshow_heatmap": {
			const denied = await checkToolPermissionWithOverrides(context, "analytics.read", { allowSoloDoctorOverride: true });
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const tz = await resolveClinicTimeZone(tx, orgId);
				const startDate = new Date(Date.now() - args.daysBack * 86_400_000);
				const heatmap = await calculateNoShowHeatmap(orgId, startDate, tz, tx);
				return {
					success: true,
					daysBack: args.daysBack,
					totalCancelled: heatmap.totalCancelled,
					totalNoShow: heatmap.totalNoShow,
					peakDay: heatmap.peakDay,
					peakHour: heatmap.peakHour,
					message: `Отмен: ${heatmap.totalCancelled}, неявок: ${heatmap.totalNoShow}. Пик потерь: ${heatmap.peakDay ?? "нет"} ${heatmap.peakHour ?? ""}:00.`,
				};
			});
		}

		case "get_curator_queue": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("Очередь куратора");
			}
			const denied = await checkToolPermissionWithOverrides(context, "analytics.read");
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const payload = await fetchCuratorAnalyticsPayload(orgId, { queueLimit: args.limit, queueOffset: 0 }, tx);
				return {
					success: true,
					metrics: payload.overallMetrics,
					queueCount: payload.queue.length,
					queue: payload.queue.slice(0, args.limit),
					message: `В очереди куратора планов: ${payload.queue.length}.`,
				};
			});
		}

		case "get_marketing_leads_summary": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("Маркетинг и сквозная воронка заявок");
			}
			const denied = await checkExecutivePnlPermissionWithOverrides(context);
			if (denied) return denied;
			return withTenantReadCtx(orgId, async (tx) => {
				const leads = await tx
					.select({
						status: crmLeads.status,
						source: crmLeads.source,
						expectedRevenueKopecks: crmLeads.expectedRevenueKopecks,
					})
					.from(crmLeads)
					.where(eq(crmLeads.organizationId, orgId))
					.limit(500);
				const byStatus: Record<string, number> = {};
				const bySource: Record<string, number> = {};
				let pipelineKop = 0n;
				for (const l of leads) {
					byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
					const src = l.source || "unknown";
					bySource[src] = (bySource[src] ?? 0) + 1;
					if (l.expectedRevenueKopecks !== null) {
						pipelineKop += l.expectedRevenueKopecks;
					}
				}
				return {
					success: true,
					totalLeads: leads.length,
					byStatus,
					bySource,
					pipelineKopecks: pipelineKop.toString(),
					pipelineFormatted: formatMoney(pipelineKop).formatted,
					message: `Всего обращений: ${leads.length}, ожидаемая выручка: ${formatMoney(pipelineKop).formatted}.`,
				};
			});
		}

		case "get_doctor_payroll": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("Зарплатная ведомость");
			}
			const role = effectiveUserRole(context);
			if (!role) {
				return buildForbiddenOutcome("Роль сотрудника не определена.");
			}
			const payrollOverrides = await fetchRoleMatrixOverrides(orgId);
			const canReadAll = roleHasPermissionWithOverrides(role, "payroll.read", payrollOverrides);
			const canReadOwn = roleHasPermissionWithOverrides(role, "payroll.read.own", payrollOverrides);
			if (!canReadAll && !canReadOwn) {
				return buildForbiddenOutcome("У текущей роли нет доступа к расчёту зарплаты врачей.");
			}
			const callerUserId = context.userId ?? context.doctorId;
			let targetDoctorId = args.doctorId;
			if (!canReadAll) {
				if (targetDoctorId && targetDoctorId !== callerUserId) {
					return buildForbiddenOutcome("Доступ к начислениям других врачей запрещён.");
				}
				targetDoctorId = callerUserId;
			}
			return withTenantReadCtx(orgId, async (tx) => {
				const tz = await resolveClinicTimeZone(tx, orgId);
				const fromStr = args.fromDate ?? formatDateIsoInTimeZone(new Date(Date.now() - 30 * 86_400_000), tz);
				const toStr = args.toDate ?? formatDateIsoInTimeZone(new Date(), tz);
				const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(fromStr, toStr, tz);
				const docs = await fetchActiveDoctorProfiles(orgId, tx);
				const selected = targetDoctorId
					? docs.filter((d) => d.id === targetDoctorId)
					: docs;
				const summaries: Array<Record<string, unknown>> = [];
				for (const doc of selected) {
					const commCtx = await resolveDoctorCommissionContext(tx, orgId, doc.id, undefined, {
						effectiveAsOfDate: toDate,
					});
					const dataset = await fetchDoctorPayrollDataset({
						orgId,
						resolvedDocId: doc.id,
						fromStr,
						toStr,
						fromDate,
						toDate,
						tx,
					});
					const enriched = dataset.completedServices.map((cs) => ({
						...cs,
						customCommissionPercent: commCtx.resolveServiceCommissionPercent(
							cs.category,
							cs.serviceNameRu,
							cs.serviceCode,
						),
					}));
					const isRental = doc.payoutModel === "chair_rental";
					const result = calculateDoctorPeriodPayroll({
						doctorId: doc.id,
						doctorName: doc.name,
						specialtyId: doc.specialtyId,
						periodStartIso: fromStr.slice(0, 10),
						periodEndIso: toStr.slice(0, 10),
						clinicTimezone: tz,
						services: enriched,
						customBasePercentage: commCtx.basePercent ?? doc.commissionPercent,
						categoryRates: commCtx.categoryRatesMap,
						payoutModel: isRental ? "chair_rental" : "percentage",
						chairRentalKop: isRental ? dataset.shiftsCount * doc.defaultShiftRateKop : 0,
						advancePayoutKop: 0,
						taxRegime: doc.taxRegime,
						refundDeductions: dataset.refundDeductions,
						unallocatedLabKop: dataset.unallocatedLabKop,
						priorDebtCarryOverKop:
							(dataset.priorDebtCarryOverKop ?? 0) + (dataset.pendingClawbackKop ?? 0),
						cumulativeYtdGrossKop: dataset.cumulativeYtdGrossKop ?? 0,
					});
					summaries.push({
						doctorId: doc.id,
						doctorName: doc.name,
						shiftsCount: dataset.shiftsCount,
						totalGrossRevenueKopecks: String(result.totalGrossRevenueKop),
						totalLabDeductionsKopecks: String(result.totalLabDeductionsKop),
						totalMaterialDeductionsKopecks: String(result.totalMaterialDeductionsKop),
						totalNetBaseKopecks: String(result.totalNetBaseKop),
						priorDebtCarryOverKopecks: String(result.priorDebtDeductedKop ?? 0),
						negativeCarryOverKopecks: String(result.negativeCarryOverKop ?? 0),
						netPayoutKopecks: String(result.mainPayoutKop ?? result.netPayoutToDoctorKop),
						netPayoutFormatted: formatMoney(result.mainPayoutKop ?? result.netPayoutToDoctorKop).formatted,
					});
				}
				return {
					success: true,
					period: { from: fromStr, to: toStr },
					doctorsCount: summaries.length,
					summaries,
					message: `Расчёт начислений выполнен для ${summaries.length} врачей за период ${fromStr} — ${toStr}.`,
				};
			});
		}

		case "accrue_payroll":
		case "payout_payroll": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("Зарплатная ведомость");
			}
			const isPayout = args.action === "payout_payroll";
			const payrollDenied = await checkToolPermissionWithOverrides(context, "payroll.read");
			if (payrollDenied) return payrollDenied;
			// PERMISSIONS не содержит payroll.write — требуем связку payroll.read + finance.write для начисления и выплаты.
			const finDenied = await checkToolPermissionWithOverrides(context, "finance.write");
			if (finDenied) return finDenied;
			if (isPayout) {
				const staffDenied = checkCashboxStaffAllowed(context, "выплата зарплаты");
				if (staffDenied) return staffDenied;
			}
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				isPayout
					? `выплата зарплаты сотруднику ${args.doctorId}`
					: `начисление зарплаты сотруднику ${args.doctorId}`,
			);
			if (guard) return guard;
			const idemKey = createMutationIdempotencyKey(args.idempotencyKey);
			return withTenantWriteCtx(orgId, async (tx) => {
				const tz = await resolveClinicTimeZone(tx, orgId);
				const fromStr = args.fromDate ?? formatDateIsoInTimeZone(new Date(Date.now() - 30 * 86_400_000), tz);
				const toStr = args.toDate ?? formatDateIsoInTimeZone(new Date(), tz);
				const periodKey = computePayrollPeriodKey(fromStr, toStr);
				const { fromDate, toDate } = resolvePeriodDateBoundsInTimeZone(fromStr, toStr, tz);
				const docs = await fetchActiveDoctorProfiles(orgId, tx);
				const doc = docs.find((d) => d.id === args.doctorId);
				if (!doc) {
					return buildNotFoundOutcome("Врач не найден или неактивен в текущей клинике.");
				}
				const commCtx = await resolveDoctorCommissionContext(tx, orgId, doc.id, undefined, {
					effectiveAsOfDate: toDate,
				});
				const dataset = await fetchDoctorPayrollDataset({
					orgId,
					resolvedDocId: doc.id,
					fromStr,
					toStr,
					fromDate,
					toDate,
					tx,
				});
				const enriched = dataset.completedServices.map((cs) => ({
					...cs,
					customCommissionPercent: commCtx.resolveServiceCommissionPercent(
						cs.category,
						cs.serviceNameRu,
						cs.serviceCode,
					),
				}));
				const isRental = doc.payoutModel === "chair_rental";
				// В PG18 отсутствует отдельная таблица выданных авансов ЗП (см. staffOffboardingSummary.ts:12);
				// учитывается явно переданный advancePayoutKopecks + реальный долг/pendingClawbackKop из БД.
				const advancePayoutKop = args.advancePayoutKopecks ?? 0;
				const calc = calculateDoctorPeriodPayroll({
					doctorId: doc.id,
					doctorName: doc.name,
					specialtyId: doc.specialtyId,
					periodStartIso: fromStr.slice(0, 10),
					periodEndIso: toStr.slice(0, 10),
					clinicTimezone: tz,
					services: enriched,
					customBasePercentage: commCtx.basePercent ?? doc.commissionPercent,
					categoryRates: commCtx.categoryRatesMap,
					payoutModel: isRental ? "chair_rental" : "percentage",
					chairRentalKop: isRental ? dataset.shiftsCount * doc.defaultShiftRateKop : 0,
					advancePayoutKop,
					taxRegime: doc.taxRegime,
					refundDeductions: dataset.refundDeductions,
					unallocatedLabKop: dataset.unallocatedLabKop,
					priorDebtCarryOverKop:
						(dataset.priorDebtCarryOverKop ?? 0) + (dataset.pendingClawbackKop ?? 0),
					cumulativeYtdGrossKop: dataset.cumulativeYtdGrossKop ?? 0,
				});
				const totalAccruedKop = calc.grossPayoutBeforeTaxKop;
				const ndflKop = calc.ndflTaxKop ?? calc.ndfl13TaxKop ?? 0;
				const chairRentalKop = calc.chairRentalKop || 0;
				const serviceSalaryKop = calc.serviceSalaryPriceKop ?? 0;
				const priorDebtDeductedKop = calc.priorDebtDeductedKop ?? 0;
				const payoutKop = calc.mainPayoutKop ?? calc.netPayoutToDoctorKop;
				const closed = await closeSettlementPeriodInDb(
					{
						organizationId: orgId,
						doctorId: doc.id,
						periodKey,
						periodEndMonth: toStr.slice(0, 7),
						fromDate,
						toDate,
						payoutModel: isRental ? "chair_rental" : "percentage",
						grossRevenueKopecks: calc.totalGrossRevenueKop,
						labCostKopecks: calc.totalLabDeductionsKop,
						materialsCostKopecks: calc.totalMaterialDeductionsKop,
						netBaseRevenueKopecks: calc.totalNetBaseKop,
						categoryPercent: commCtx.basePercent ?? doc.commissionPercent,
						calculatedPieceworkKopecks: totalAccruedKop,
						fixedSalaryKopecks: chairRentalKop,
						serviceSalaryPriceKopecks: serviceSalaryKop,
						penaltiesTotalKopecks: priorDebtDeductedKop,
						totalAccruedKopecks: totalAccruedKop,
						ndfl13Kopecks: ndflKop,
						netPayoutKopecks: payoutKop,
						laborCode137DeferredKopecks: calc.laborCode137DeferredKop ?? 0,
						negativeCarryOverKopecks: calc.negativeCarryOverKop ?? 0,
						includedClawbackIds: dataset.pendingClawbackIds ?? [],
						markPaid: payoutKop > 0 ? isPayout : false,
						idempotencyKey: idemKey,
						actorUserId: context.userId ?? null,
					},
					tx,
				);
				return {
					success: true,
					statementId: closed.statementId,
					doctorId: doc.id,
					doctorName: doc.name,
					periodKey,
					markPaid: isPayout,
					advancePayoutKopecks: advancePayoutKop,
					netPayoutKopecks: String(payoutKop),
					netPayoutFormatted: formatMoney(payoutKop).formatted,
					replayed: closed.replayed === true,
					message: isPayout
						? `Зарплата врачу ${doc.name} за ${periodKey} выплачена: ${formatMoney(payoutKop).formatted}.`
						: `Ведомость врачу ${doc.name} за ${periodKey} начислена: ${formatMoney(payoutKop).formatted}.`,
				};
			});
		}

		case "upsert_shift_roster": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("График смен команды");
			}
			const permDenied = await checkToolPermissionWithOverrides(context, "schedule.write");
			if (permDenied) return permDenied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`сохранение смены врача на ${args.dateIso} (${args.startTime}–${args.endTime})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [doc] = await tx
					.select({ id: users.id, fullName: users.fullName, role: users.role })
					.from(users)
					.where(and(eq(users.id, args.doctorId), eq(users.organizationId, orgId)))
					.limit(1);
				if (!doc) return buildNotFoundOutcome("Сотрудник не найден в текущей клинике.");
				const rosterId = args.rosterId ?? `roster-${randomUUID()}`;
				const resolvedName = args.doctorName ?? doc.fullName;
				const [existing] = await tx
					.select({ id: doctorShiftRosters.id })
					.from(doctorShiftRosters)
					.where(
						and(
							eq(doctorShiftRosters.organizationId, orgId),
							eq(doctorShiftRosters.id, rosterId),
						),
					)
					.limit(1);
				if (existing) {
					const [updated] = await tx
						.update(doctorShiftRosters)
						.set({
							doctorId: doc.id,
							doctorName: resolvedName,
							chairId: args.chairId ?? null,
							dateIso: args.dateIso,
							startTime: args.startTime,
							endTime: args.endTime,
							role: args.role ?? doc.role,
							specialty: args.specialty ?? null,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(doctorShiftRosters.id, existing.id),
								eq(doctorShiftRosters.organizationId, orgId),
							),
						)
						.returning();
					return {
						success: true,
						operation: "updated",
						roster: updated,
						message: `Смена врача ${resolvedName} на ${args.dateIso} обновлена (${args.startTime}–${args.endTime}).`,
					};
				}
				const [created] = await tx
					.insert(doctorShiftRosters)
					.values({
						id: rosterId,
						organizationId: orgId,
						doctorId: doc.id,
						doctorName: resolvedName,
						chairId: args.chairId ?? null,
						dateIso: args.dateIso,
						startTime: args.startTime,
						endTime: args.endTime,
						role: args.role ?? doc.role,
						specialty: args.specialty ?? null,
					})
					.returning();
				return {
					success: true,
					operation: "created",
					roster: created,
					message: `Смена врача ${resolvedName} на ${args.dateIso} добавлена (${args.startTime}–${args.endTime}).`,
				};
			});
		}

		case "create_staff_member": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("Управление штатом сотрудников");
			}
			const permDenied = await checkToolPermissionWithOverrides(context, "settings.write");
			if (permDenied) return permDenied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`добавление сотрудника «${args.fullName}» (${args.role})`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [created] = await tx
					.insert(users)
					.values({
						organizationId: orgId,
						fullName: args.fullName,
						role: args.role,
						phone: args.phone ?? null,
						email: args.email ?? null,
						specialties: args.specialties ?? null,
						isActive: true,
					})
					.returning({
						id: users.id,
						fullName: users.fullName,
						role: users.role,
						isActive: users.isActive,
					});
				return {
					success: true,
					staff: created,
					message: `Сотрудник «${args.fullName}» (${args.role}) добавлен в клинику.`,
				};
			});
		}

		case "deactivate_staff_member": {
			if (isSoloDoctorMode(context)) {
				return buildSoloHiddenOutcome("Управление штатом сотрудников");
			}
			const permDenied = await checkToolPermissionWithOverrides(context, "settings.write");
			if (permDenied) return permDenied;
			const guard = checkTwoPhaseConfirmation(
				args.confirmed,
				context,
				`деактивация сотрудника ${args.staffId}`,
			);
			if (guard) return guard;
			return withTenantWriteCtx(orgId, async (tx) => {
				const [updated] = await tx
					.update(users)
					.set({ isActive: false, currentSessionId: null })
					.where(and(eq(users.id, args.staffId), eq(users.organizationId, orgId)))
					.returning({
						id: users.id,
						fullName: users.fullName,
						role: users.role,
						isActive: users.isActive,
					});
				if (!updated) return buildNotFoundOutcome("Сотрудник не найден в текущей клинике.");
				return {
					success: true,
					staff: updated,
					message: `Сотрудник «${updated.fullName}» деактивирован.`,
				};
			});
		}
	}
}

export const manageStaffAnalyticsTool: DentalToolEntry<typeof manageStaffAnalyticsSchema> = {
	name: "manage_staff_and_analytics",
	description:
		"Сотрудники, графики смен, внутренний чат, финансовая аналитика и KPI, загрузка кресел, тепловая карта неявок, очередь куратора, воронка маркетинга и расчёт зарплаты врачей (строго по ролям).",
	titleRu: "Сотрудники, аналитика, KPI и расчёт зарплаты",
	schema: manageStaffAnalyticsSchema,
	destructive: true,
	isDestructiveForArgs: (raw) => !READ_ACTIONS.has(readActionName(raw)),
	isHardLockedForArgs: (raw) => HARD_LOCK_ACTIONS.has(readActionName(raw)),
	supportedModes: ["web_browser", "desktop_native", "android_capacitor"],
	definition: createOpenAIToolDefinition(
		"manage_staff_and_analytics",
		"Сотрудники, кресла, графики, чат, финансовая аналитика, загрузка, неявки, очередь куратора, маркетинг и расчёт зарплаты.",
		manageStaffAnalyticsSchema,
	),
	handler: handleManageStaffAnalytics,
};
