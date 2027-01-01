/**
 * apps/api/src/routes/shifts/index.ts
 *
 * Fastify route group for Doctor Shift Cockpit & Auto-Close Synchronization (Mandates 8e, 8n).
 * - POST /api/shifts/auto-close-check: Runs on-demand inspection and closes expired shifts.
 * - POST /api/shifts/send-shift-summary: Dispatches doctor shift summary report.
 */

import { formatDateRu, kopecksToRub } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineStreamRoute,
	defineTenantMutation,
} from "../../core/routeFactories.js";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { appointments, payments, users } from "../../db/schema.js";
import { CASHBOX_WRITE_PERMISSION } from "../../security/cashboxAccessGuard.js";
import { clinicTimeZone } from "../../services/reports/managerReports/timezone.js";
import { resolveSingleOrganizationId } from "../../security/publicTokenResolver.js";
import { sendTelegramTextMessage } from "../../telegramTransport.js";
import { resolveScheduleDateBounds } from "../appointments/appointmentsQueryRoutes.js";
import { resolveTelegramRuntimeContextWithDb } from "../telegram/telegramRuntimeResolver.js";
import {
	checkAndAutoCloseExpiredShifts,
	type AutoCloseExpiredShiftsOptions,
} from "./shiftAutoCloseService.js";

export * from "./shiftAutoCloseService.js";

const autoCloseCheckSchema = z
	.object({
		maxHours: z.number().min(1).max(24).optional(),
		bufferMinutes: z.number().min(0).max(180).optional(),
		force: z.boolean().optional(),
	})
	.strict();

const sendShiftSummarySchema = z
	.object({
		doctorFullName: z.string().trim().min(1).max(200).optional(),
		doctorSpecialtyRu: z.string().trim().max(200).optional(),
		shiftDateLabel: z.string().trim().max(100).optional(),
		totalRevenueRub: z.number().finite().min(0).max(100_000_000).optional(),
		calculatedPayoutRub: z.number().finite().min(0).max(100_000_000).optional(),
		completedCount: z.number().int().min(0).max(10_000).optional(),
		channel: z.enum(["telegram", "journal", "email"]).default("telegram"),
	})
	.strict();

const SHIFTS_AUTH = {
	requireStaffToken: true,
} as const;

export async function registerShiftRoutes(app: FastifyInstance): Promise<void> {
	/**
	 * 1. POST /api/shifts/auto-close-check
	 * Triggers inspection of open shifts in the organization and automatically closes
	 * shifts that have expired by schedule (+ 30 min buffer), duration (> 12h) or midnight rollover.
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/shifts/auto-close-check",
		// R2-06: «finance.write» попадал в DEMO_FORBIDDEN_WRITE_PERMISSIONS, из-за чего в Демо-Туре
		// POST /api/shifts/auto-close-check всегда падал 403 DemoWriteForbidden при открытии #shift.
		// Автозакрытие просроченных смен — операционная синхронизация расписания/клиники.
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: SHIFTS_AUTH,
		idempotency: "optional_header",
		execute: async ({ organizationId: orgId, tx, request, reply }) => {
			const parsed = autoCloseCheckSchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры проверки закрытия смен.",
					details: parsed.error.issues,
				});
			}
			const options: AutoCloseExpiredShiftsOptions = {};
			if (typeof parsed.data.maxHours === "number") options.maxHours = parsed.data.maxHours;
			if (typeof parsed.data.bufferMinutes === "number") options.bufferMinutesAfterSchedule = parsed.data.bufferMinutes;
			if (typeof parsed.data.force === "boolean") options.force = parsed.data.force;

			const result = await checkAndAutoCloseExpiredShifts(tx, orgId, options);

			return reply.send({
				success: true,
				hasExpiredShifts: result.hasExpiredShifts,
				closedShiftsCount: result.closedShifts.length,
				closedShifts: result.closedShifts,
				message: result.hasExpiredShifts
					? `Автоматически закрыто ${result.closedShifts.length} просроченных смен без блокировки кассы.`
					: "Активные смены в норме, просроченных смен не обнаружено.",
			});
		},
	});

	/**
	 * 2. POST /api/shifts/send-shift-summary
	 * Dispatches doctor shift summary report to clinic management / chief doctor (Telegram / Email)
	 * Mandates 8e, 8n (1-click shift handover).
	 */
	defineStreamRoute(app, {
		method: "POST",
		path: "/api/shifts/send-shift-summary",
		permission: { anyOf: ["schedule.write", "clinical.write", "communications.write"] },
		authOptions: SHIFTS_AUTH,
		handler: async ({ organizationId: orgId, principal, runReadTx, request, reply }) => {

			const parsed = sendShiftSummarySchema.safeParse(request.body ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные данные сводки смены.",
					details: parsed.error.issues,
				});
			}

			const channel = parsed.data.channel;
			if (channel === "journal" || channel === "email") {
				return reply.code(501).send({
					success: false,
					delivered: false,
					configured: false,
					channel,
					error: "ChannelNotImplemented",
					message:
						channel === "email"
							? "Отправка сводки смены по электронной почте пока не подключена."
							: "Сохранение текстовой сводки смены в серверный журнал пока не подключено.",
				});
			}

			// Compute authoritative shift figures from PG18 (never trust client-spoofed revenue/counts)
			const dbSummary = await runReadTx(async (tx) => {
				const tz = (await clinicTimeZone(orgId, tx)) ?? DEFAULT_CLINIC_TIMEZONE;
				const todayYmd = new Intl.DateTimeFormat("en-CA", {
					timeZone: tz,
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
				}).format(new Date());
				const { dayStart, dayEnd } = resolveScheduleDateBounds(todayYmd, tz);

				let resolvedDoctorName = "";
				if (principal?.userId) {
					const [u] = await tx
						.select({ fullName: users.fullName })
						.from(users)
						.where(and(eq(users.id, principal.userId), eq(users.organizationId, orgId)))
						.limit(1);
					resolvedDoctorName = u?.fullName?.trim() || "";
				}

				const completedConds = [
					eq(appointments.organizationId, orgId),
					eq(appointments.status, "completed"),
					gte(appointments.startsAt, dayStart),
					lte(appointments.startsAt, dayEnd),
					...(principal?.userId ? [eq(appointments.doctorUserId, principal.userId)] : []),
				];
				const [apptAgg] = await tx
					.select({ cnt: sql<number>`count(*)::int` })
					.from(appointments)
					.where(and(...completedConds));

				const [payAgg] = await tx
					.select({
						totalKop: sql<string>`coalesce(sum(${payments.amountKopecks})::bigint, 0)::text`,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							gte(payments.paidAt, dayStart),
							lte(payments.paidAt, dayEnd),
							sql`${payments.status} IN ('paid', 'refunded')`,
						),
					);

				const totalRevenueKop = requireSafeKopecksNumber(
					BigInt(payAgg?.totalKop ?? "0"),
					"shift_summary.total_revenue_kopecks",
				);
				return {
					doctorFullName: resolvedDoctorName || parsed.data.doctorFullName?.trim() || "",
					shiftDateLabel: formatDateRu(new Date(), tz),
					completedCount: apptAgg?.cnt ?? 0,
					totalRevenueRub: kopecksToRub(totalRevenueKop),
				};
			});

			const { doctorFullName, shiftDateLabel, completedCount, totalRevenueRub } = dbSummary;
			const calculatedPayoutRub: number | null = null;

			if (channel === "telegram") {
				const runtimeResult = await resolveTelegramRuntimeContextWithDb(orgId);
				const botToken = runtimeResult.ok ? runtimeResult.context.botToken : null;
				const rawManagementChatId =
					process.env.TELEGRAM_MANAGEMENT_CHAT_ID?.trim() ||
					process.env.TELEGRAM_CLINIC_CHAT_ID?.trim() ||
					null;
				let targetChatId: string | null = null;
				if (rawManagementChatId) {
					const singleOrg = await resolveSingleOrganizationId();
					if (singleOrg.status === "found" && singleOrg.organizationId === orgId) {
						targetChatId = rawManagementChatId;
					}
				}

				if (botToken && targetChatId) {
					const summaryText = [
						"Сводка смены врача",
						`Врач: ${doctorFullName}`,
						`Дата: ${shiftDateLabel}`,
						`Принято пациентов: ${completedCount}`,
						`Выручка за смену: ${totalRevenueRub}`,
					].join("\n");

					try {
						const sendResult = await sendTelegramTextMessage({
							botToken,
							chatId: targetChatId,
							text: summaryText,
						});

						if (sendResult.ok) {
							return reply.send({
								success: true,
								delivered: true,
								configured: true,
								channel: "telegram",
								telegramMessageId: sendResult.telegramMessageId,
								doctorFullName,
								shiftDateLabel,
								completedCount,
								totalRevenueRub,
								calculatedPayoutRub,
								message: "Сводка смены передана руководству в Telegram-канал клиники.",
							});
						}

						return reply.send({
							success: false,
							delivered: false,
							configured: true,
							channel: "telegram",
							error: sendResult.errorClass,
							details: sendResult.details,
							doctorFullName,
							shiftDateLabel,
							completedCount,
							totalRevenueRub,
							calculatedPayoutRub,
							message: `Не удалось доставить сводку в Telegram: ${sendResult.details || "ошибка шлюза"}.`,
						});
					} catch (err: unknown) {
						const errMsg = err instanceof Error ? err.message : String(err);
						return reply.send({
							success: false,
							delivered: false,
							configured: true,
							channel: "telegram",
							doctorFullName,
							shiftDateLabel,
							completedCount,
							totalRevenueRub,
							calculatedPayoutRub,
							message: `Ошибка отправки в Telegram: ${errMsg}.`,
						});
					}
				}

				return reply.send({
					success: false,
					delivered: false,
					configured: false,
					channel: "telegram",
					doctorFullName,
					shiftDateLabel,
					completedCount,
					totalRevenueRub,
					calculatedPayoutRub,
					message: "Telegram-канал клиники не настроен: подключите бота и укажите чат руководства в настройках.",
				});
			}
		},
	});
}
