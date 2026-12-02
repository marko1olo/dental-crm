/**
 * Кому предложить окно, освободившееся после отмены.
 *
 * ЧТО БЫЛО. Лист ожидания заполнялся (POST /api/waitlist) и читался списком, но
 * с отменами не был связан вообще: слово waitlist во всём сервере встречалось
 * только в собственном маршруте. Приём отменяли — окно пропадало, а люди в
 * очереди продолжали ждать звонка, которого никто не делал.
 *
 * ДОСТУП: чтение расписания и картотеки, право schedule.read. Подбор ничего не
 * меняет — он отвечает на вопрос «кому звонить», и записывает потом человек.
 */

import { and, eq, gt, inArray, lte } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../core/routeFactories.js";
import { withTenantReadCtx } from "../db/rls.js";
import { appointments, clinics, users } from "../db/schema.js";
import { replyBadRequest } from "./routeErrors.js";
import {
	findWaitlistMatches,
	loadActiveWaitlistRows,
	matchWaitlistRowsToSlot,
	type WaitlistMatch,
} from "../services/schedule/waitlistMatching.js";

const waitlistMatchParamsSchema = z
	.object({
		appointmentId: z.string().uuid("Идентификатор приёма должен быть валидным UUID"),
	})
	.strict();

function badRequest(reply: FastifyReply, message: string) {
	return replyBadRequest(reply, "WaitlistMatchValidationError", message);
}

export async function registerWaitlistMatchRoutes(app: FastifyInstance) {
	/**
	 * Освободившиеся окна: будущие приёмы, которые отменили или на которые не
	 * пришли.
	 *
	 * ЗАЧЕМ ОТДЕЛЬНЫЙ СПИСОК. Подбор по одному приёму отвечает на вопрос «кому
	 * позвонить», но чтобы этот вопрос возник, администратор должен сначала
	 * заметить отмену. В расписании отменённый приём выглядит как пустое место,
	 * то есть не выглядит никак: заметить его можно только пролистав день
	 * глазами. Здесь окна собраны в один список, и у каждого сразу видно, есть
	 * ли кому предложить.
	 *
	 * Неявка (no_show) считается тем же освободившимся окном: время потеряно
	 * одинаково, независимо от того, предупредил пациент или нет.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/freed-slots",
		permission: "schedule.read",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			allowUnverifiedHeaderRead: true,
		},
		handler: async ({ tx, organizationId, request, reply }) => {
			try {
				const now = new Date();
				const horizonDays = 30;
				const horizon = new Date(
					now.getTime() + horizonDays * 24 * 60 * 60 * 1000,
				);

				const [clinic] = await tx
					.select({ timezone: clinics.timezone })
					.from(clinics)
					.where(eq(clinics.organizationId, organizationId))
					.limit(1);
				const timeZone = clinic?.timezone ?? "Europe/Samara";

				const rows = await tx
					.select({
						appointmentId: appointments.id,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
						status: appointments.status,
						doctorUserId: appointments.doctorUserId,
						doctorName: users.fullName,
					})
					.from(appointments)
					.leftJoin(users, eq(users.id, appointments.doctorUserId))
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							inArray(appointments.status, ["cancelled", "no_show"]),
							// Только будущее: прошедшее окно предлагать некому.
							gt(appointments.startsAt, now),
							lte(appointments.startsAt, horizon),
						),
					)
					.orderBy(appointments.startsAt)
					.limit(200);

				const waitlistRows =
					rows.length > 0
						? await loadActiveWaitlistRows(tx, organizationId)
						: [];

				/*
				 * Кандидаты считаются сразу для каждого окна на одном наборе записей листа ожидания.
				 */
				const slots: {
					appointmentId: string;
					startsAt: Date;
					endsAt: Date;
					status: string;
					doctorName: string | null;
					freedBecause: string;
					topMatches: WaitlistMatch[];
					candidatesTotal: number;
				}[] = [];
				for (const row of rows) {
					const report = matchWaitlistRowsToSlot(
						waitlistRows,
						{
							organizationId,
							startsAt: row.startsAt,
							endsAt: row.endsAt,
							doctorUserId: row.doctorUserId,
							doctorName: row.doctorName ?? null,
							timezone: timeZone,
						},
						3,
					);
					slots.push({
						appointmentId: row.appointmentId,
						startsAt: row.startsAt,
						endsAt: row.endsAt,
						status: row.status,
						doctorName: row.doctorName ?? null,
						// Причина освобождения человеческими словами.
						freedBecause:
							row.status === "no_show" ? "пациент не пришёл" : "приём отменён",
						topMatches: report.matches,
						candidatesTotal: report.examinedEntries,
					});
				}

				return {
					slots,
					horizonDays,
					note:
						"Показаны будущие приёмы, которые отменили или на которые не пришли: время потеряно одинаково. " +
						"Система никого не записывает сама — она подсказывает, кому позвонить.",
				};
			} catch (error: unknown) {
				const msg = error instanceof Error ? error.message : String(error);
				request.log.error({ error: msg }, "Ошибка при получении списка освободившихся окон расписания");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при получении списка освободившихся окон расписания.",
				});
			}
		},
	});

	/**
	 * Подбор по конкретному приёму. Приём берётся из базы, а не из параметров
	 * запроса: время и врач должны быть настоящими, иначе подбор сделан под
	 * выдуманное окно.
	 */
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/appointments/:appointmentId/waitlist-matches",
		permission: "schedule.read",
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			allowUnverifiedHeaderRead: true,
		},
		handler: async ({ organizationId, request, reply }) => {
			try {
				const parsedParams = waitlistMatchParamsSchema.safeParse(request.params);
				if (!parsedParams.success) {
					return badRequest(reply, "Некорректный идентификатор приёма (ожидается UUID).");
				}
				const { appointmentId } = parsedParams.data;

				const { appointment, timeZone } = await withTenantReadCtx(
					organizationId,
					async (tx) => {
						const [apptRow] = await tx
							.select({
								id: appointments.id,
								startsAt: appointments.startsAt,
								endsAt: appointments.endsAt,
								status: appointments.status,
								doctorUserId: appointments.doctorUserId,
								doctorName: users.fullName,
							})
							.from(appointments)
							.leftJoin(users, eq(users.id, appointments.doctorUserId))
							.where(
								and(
									eq(appointments.id, appointmentId),
									eq(appointments.organizationId, organizationId),
								),
							)
							.limit(1);

						const [clinic] = await tx
							.select({ timezone: clinics.timezone })
							.from(clinics)
							.where(eq(clinics.organizationId, organizationId))
							.limit(1);

						return {
							appointment: apptRow,
							timeZone: clinic?.timezone ?? "Europe/Samara",
						};
					},
				);

				if (!appointment) {
					return reply.code(404).send({
						error: "AppointmentNotFound",
						message: "Приём не найден в этой клинике.",
					});
				}

				/*
				 * Подбор имеет смысл только для освободившегося окна. Для приёма, который
				 * идёт своим ходом, это была бы прямая подсказка отдать чужое время —
				 * поэтому отказ, и отказ объяснённый.
				 */
				if (
					appointment.status !== "cancelled" &&
					appointment.status !== "no_show"
				) {
					return badRequest(
						reply,
						"Это время ещё занято: приём не отменён и пациент не помечен как неявившийся. Подбор нужен для освободившегося окна.",
					);
				}

				if (appointment.startsAt.getTime() < Date.now()) {
					return badRequest(
						reply,
						"Это окно уже в прошлом — предлагать его некому.",
					);
				}

				const report = await findWaitlistMatches({
					organizationId,
					startsAt: appointment.startsAt,
					endsAt: appointment.endsAt,
					doctorUserId: appointment.doctorUserId,
					doctorName: appointment.doctorName ?? null,
					timezone: timeZone,
				});

				return { appointmentId: appointment.id, ...report };
			} catch (error: unknown) {
				const msg = error instanceof Error ? error.message : String(error);
				request.log.error({ error: msg }, "Ошибка при подборе кандидатов из листа ожидания");
				return reply.status(500).send({
					error: "InternalServerError",
					message: "Ошибка при подборе кандидатов из листа ожидания.",
				});
			}
		},
	});
}
