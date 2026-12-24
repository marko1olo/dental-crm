import { resolveValidIanaTimeZone, shiftCalendarDay, todayDateKeyInTimeZone } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	getClinicDayBoundsUtc,
} from "@dental/shared/time/clinicTime";
import { and, eq, sql } from "drizzle-orm";
import { withTenantReadCtx } from "../../../db/rls.js";
import { appointments, chairs } from "../../../db/schema.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import type { BuildScheduleParams, BuildScheduleResult } from "./types.js";

/**
 * Модуль формирования защищенного расписания персонала клиники для Telegram (Layer 2).
 * Обеспечивает отображение графика приемов без разглашения ПДн пациентов (ст. 13 323-ФЗ).
 */
export class TelegramStaffScheduleFormatter {
	/**
	 * Формирование ответа с расписанием врача на сегодня или завтра.
	 */
	static async buildStaffScheduleReply(
		params: BuildScheduleParams,
	): Promise<BuildScheduleResult> {
		const now = new Date();

		// Выбираем часовой пояс клиники, приёмы врача и названия кресел из PostgreSQL внутри withTenantReadCtx (FORCE RLS)
		const { appts, chairRows, resolvedTz, dateTitle } = await withTenantReadCtx(
			params.organizationId,
			async (tx) => {
				const resolvedTz = resolveValidIanaTimeZone(
					await clinicTimeZone(params.organizationId, tx),
					DEFAULT_CLINIC_TIMEZONE,
				);
				const todayYmd = todayDateKeyInTimeZone(resolvedTz, now);
				const targetYmd = shiftCalendarDay(todayYmd, params.dayOffset || 0);
				const { startUtc, endUtc } = getClinicDayBoundsUtc(targetYmd, resolvedTz);

				const dateTitle =
					params.dayOffset === 1
						? "завтра"
						: startUtc.toLocaleDateString("ru-RU", {
								day: "numeric",
								month: "long",
								weekday: "short",
								timeZone: resolvedTz,
							});

				const loadedAppts = await tx
					.select({
						id: appointments.id,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
						status: appointments.status,
						chairId: appointments.chairId,
						reason: appointments.reason,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, params.organizationId),
							eq(appointments.doctorUserId, params.staffUserId),
							sql`${appointments.startsAt} >= ${startUtc} AND ${appointments.startsAt} < ${endUtc}`,
						),
					)
					.orderBy(sql`${appointments.startsAt} ASC`);

				if (loadedAppts.length === 0) {
					return { appts: loadedAppts, chairRows: [], resolvedTz, dateTitle };
				}

				const loadedChairs = await tx
					.select({ id: chairs.id, name: chairs.name })
					.from(chairs)
					.where(eq(chairs.organizationId, params.organizationId));

				return { appts: loadedAppts, chairRows: loadedChairs, resolvedTz, dateTitle };
			},
		);

		if (appts.length === 0) {
			return {
				text: `DENTE: Расписание на ${dateTitle} свободно. Запланированных приёмов нет.`,
				appointmentCount: 0,
			};
		}

		const chairMap = new Map(chairRows.map((c) => [c.id, c.name]));

		const statusIcons: Record<string, string> = {
			confirmed: "✅ Подтверждён",
			planned: "⏳ Запланирован",
			in_progress: "🩺 На приёме",
			completed: "🏁 Завершён",
			cancelled: "❌ Отменён",
			no_show: "⚠️ Не явился",
		};

		const lines: string[] = [
			`📅 Расписание приёмов на ${dateTitle}:`,
			`Всего визитов: ${appts.length}`,
			"━━━━━━━━━━━━━━━━━━",
		];

		for (const apt of appts) {
			const timeStr = formatInClinicTz(apt.startsAt, resolvedTz, "HH:mm");
			const endTimeStr = formatInClinicTz(apt.endsAt, resolvedTz, "HH:mm");
			const chairName = (apt.chairId && chairMap.get(apt.chairId)) || "Кабинет";
			const statusLabel = statusIcons[apt.status] || apt.status;

			lines.push(`⏰ ${timeStr}–${endTimeStr} · ${chairName}`);
			lines.push(`   Статус: ${statusLabel}`);
			lines.push("");
		}

		lines.push(
			"🔒 Внимание: в соответствии со ст. 13 323-ФЗ ФИО пациентов и диагнозы доступны только в защищённой CRM.",
		);

		return {
			text: lines.join("\n"),
			appointmentCount: appts.length,
		};
	}
}
