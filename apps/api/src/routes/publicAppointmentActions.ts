import { escapeHtml } from "@dental/shared";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { definePublicRoute } from "../core/routeFactories.js";
import { type TenantDb, onTenantTxCommit, withSavepoint, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import {
	appointments,
	chairs,
	clinics,
	communicationTasks,
	organizations,
	patients,
} from "../db/schema.js";
import {
	markActionCodeUsed,
	resolveActionCode,
} from "../services/communications/appointmentActionLinks.js";
import { invalidateAppointmentReminders } from "../services/communications/appointmentReminders.js";
import { scheduleOnAppointmentSlotFreedInTx } from "../services/revenue/gapFiller/onAppointmentSlotFreed.js";
import { wsBroker } from "../services/websocketBroker.js";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const requestCounts = new BoundedTtlMap<string, { count: number; resetAt: number }>({
	maxEntries: 5000,
	ttlMs: RATE_LIMIT_WINDOW_MS,
	touchOnGet: false,
});

function isRateLimited(ip: string, now = Date.now()): boolean {
	const entry = requestCounts.get(ip);
	if (!entry || entry.resetAt <= now) {
		requestCounts.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
		return false;
	}
	entry.count += 1;
	return entry.count > RATE_LIMIT_MAX_REQUESTS;
}

function renderPage(
	title: string,
	message: string,
	tone: "ok" | "warn" | "error",
	confirmForm?: { readonly actionPath: string; readonly buttonLabel: string } | undefined,
): string {
	const accent =
		tone === "ok" ? "#0f766e" : tone === "warn" ? "#b45309" : "#b91c1c";
	const accentDark =
		tone === "ok" ? "#5eead4" : tone === "warn" ? "#fbbf24" : "#f87171";
	const formHtml = confirmForm
		? `<form method="POST" action="${escapeHtml(confirmForm.actionPath)}" enctype="text/plain" style="margin-top: 20px;">
<button type="submit" class="action-btn">${escapeHtml(confirmForm.buttonLabel)}</button>
</form>`
		: "";
	return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --bg: #f8fafc;
    --surface: #ffffff;
    --text: #0f172a;
    --line: #e2e8f0;
    --shadow: 0 2px 12px rgba(15, 23, 42, 0.08);
    --accent: ${accent};
    --btn-bg: #0f766e;
    --btn-text: #ffffff;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f1419;
      --surface: #161d24;
      --text: #f3f6f9;
      --line: #2a3542;
      --shadow: 0 2px 16px rgba(0, 0, 0, 0.4);
      --accent: ${accentDark};
      --btn-bg: #0d9488;
      --btn-text: #ffffff;
    }
  }
  body { margin: 0; padding: 32px 20px; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         background: var(--bg); color: var(--text); line-height: 1.5; }
  main { max-width: 480px; margin: 0 auto; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 28px 24px;
         box-shadow: var(--shadow); }
  h1 { margin: 0 0 12px; font-size: 20px; color: var(--accent); }
  p { margin: 0; font-size: 16px; }
  .action-btn { width: 100%; min-height: 48px; border: 0; border-radius: 12px; background: var(--btn-bg); color: var(--btn-text); font-size: 16px; font-weight: 600; cursor: pointer; }
</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${formHtml}</main></body>
</html>`;
}

function sendPage(
	reply: FastifyReply,
	statusCode: number,
	title: string,
	message: string,
	tone: "ok" | "warn" | "error",
	confirmForm?: { readonly actionPath: string; readonly buttonLabel: string } | undefined,
) {
	return reply
		.code(statusCode)
		.type("text/html; charset=utf-8")
		.send(renderPage(title, message, tone, confirmForm));
}

async function resolveClinicMeta(
	tx: TenantDb,
	organizationId: string,
	chairId?: string | null,
): Promise<{ title: string; timezone: string }> {
	let targetClinicId: string | null = null;
	if (chairId) {
		const [chair] = await tx
			.select({ clinicId: chairs.clinicId })
			.from(chairs)
			.where(and(eq(chairs.organizationId, organizationId), eq(chairs.id, chairId)))
			.limit(1);
		targetClinicId = chair?.clinicId ?? null;
	}
	const [clinic] = targetClinicId
		? await tx
				.select({ name: clinics.name, timezone: clinics.timezone })
				.from(clinics)
				.where(and(eq(clinics.organizationId, organizationId), eq(clinics.id, targetClinicId)))
				.limit(1)
		: await tx
				.select({ name: clinics.name, timezone: clinics.timezone })
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.limit(1);
	const resolvedClinic =
		clinic ??
		(targetClinicId
			? (
					await tx
						.select({ name: clinics.name, timezone: clinics.timezone })
						.from(clinics)
						.where(eq(clinics.organizationId, organizationId))
						.limit(1)
				)[0]
			: undefined);
	if (resolvedClinic?.name) {
		return {
			title: resolvedClinic.name,
			timezone: resolveClinicTimeZone(resolvedClinic.timezone),
		};
	}

	const [organization] = await tx
		.select({ name: organizations.name })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	return {
		title: organization?.name?.trim() ?? "",
		timezone: resolveClinicTimeZone(resolvedClinic?.timezone),
	};
}

function formatAppointmentMoment(
	startsAt: Date,
	timezone: string,
	logger?: FastifyBaseLogger,
): string {
	const safeZone = resolveClinicTimeZone(timezone);
	try {
		return new Intl.DateTimeFormat("ru-RU", {
			timeZone: safeZone,
			day: "numeric",
			month: "long",
			hour: "2-digit",
			minute: "2-digit",
		}).format(startsAt);
	} catch (err) {
		const fallbackZone = resolveClinicTimeZone(undefined);
		logger?.warn(
			{ err, timezone },
			`[publicAppointmentActions] formatAppointmentMoment failed, using ${fallbackZone}`,
		);
		return new Intl.DateTimeFormat("ru-RU", {
			timeZone: fallbackZone,
			day: "numeric",
			month: "long",
			hour: "2-digit",
			minute: "2-digit",
		}).format(startsAt);
	}
}

export async function registerPublicAppointmentActionRoutes(
	app: FastifyInstance,
) {
	const handle = async (request: FastifyRequest, reply: FastifyReply) => {
		if (isRateLimited(request.ip)) {
			return sendPage(
				reply,
				429,
				"Слишком много запросов",
				"Попробуйте открыть ссылку через минуту.",
				"warn",
			);
		}

		const rawCode =
			request.params &&
			typeof request.params === "object" &&
			"code" in request.params &&
			typeof request.params.code === "string"
				? request.params.code
				: "";
		const resolved = await resolveActionCode(rawCode);
		if (!resolved || resolved.expired) {
			return sendPage(
				reply,
				400,
				"Ссылка недействительна",
				"Срок действия ссылки истёк или она неполная. Позвоните в клинику, чтобы подтвердить или отменить приём.",
				"error",
			);
		}

		const payload = {
			organizationId: resolved.organizationId,
			appointmentId: resolved.appointmentId,
		};
		const expectedAction = resolved.action;

		const outcome = await withTenantWriteCtx<{
			statusCode: number;
			title: string;
			message: string;
			tone: "ok" | "warn" | "error";
		}>(payload.organizationId, async (tx) => {
			const [appointment] = await tx
				.select({
					id: appointments.id,
					chairId: appointments.chairId,
					status: appointments.status,
					startsAt: appointments.startsAt,
					patientId: appointments.patientId,
					comment: appointments.comment,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.id, payload.appointmentId),
						eq(appointments.organizationId, payload.organizationId),
					),
				)
				.limit(1);

			const clinicMeta = await resolveClinicMeta(
				tx,
				payload.organizationId,
				appointment?.chairId,
			);
			const title = clinicMeta.title;
			if (!appointment) {
				return {
					statusCode: 404,
					title,
					message: "Запись не найдена. Возможно, её уже отменили. Позвоните в клинику.",
					tone: "error",
				};
			}

			const moment = formatAppointmentMoment(
				appointment.startsAt,
				clinicMeta.timezone,
				request.log,
			);

			if (appointment.startsAt.getTime() < Date.now()) {
				return {
					statusCode: 409,
					title,
					message: `Приём ${moment} уже прошёл. Чтобы записаться снова, позвоните в клинику.`,
					tone: "warn",
				};
			}

			if (expectedAction === "confirm") {
				if (appointment.status === "confirmed") {
					return {
						statusCode: 200,
						title,
						message: `Приём ${moment} уже подтверждён. Ждём вас.`,
						tone: "ok",
					};
				}
				if (appointment.status !== "planned") {
					return {
						statusCode: 409,
						title,
						message: `Приём ${moment} уже нельзя подтвердить: его статус изменила клиника. Позвоните нам.`,
						tone: "warn",
					};
				}

				const [confirmed] = await tx
					.update(appointments)
					.set({ status: "confirmed" })
					.where(
						and(
							eq(appointments.id, appointment.id),
							eq(appointments.organizationId, payload.organizationId),
							eq(appointments.status, "planned"),
						),
					)
					.returning({ id: appointments.id });
				if (!confirmed) {
					return {
						statusCode: 409,
						title,
						message: `Приём ${moment} уже нельзя подтвердить: его статус изменила клиника. Позвоните нам.`,
						tone: "warn",
					};
				}
				await markActionCodeUsed(
					resolved.code,
					new Date(),
					payload.organizationId,
					tx,
				);
				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(payload.organizationId, {
						type: "APPOINTMENT_UPDATED",
						payload: {
							appointmentId: appointment.id,
							source: "patient_confirmation",
						},
					});
				});
				return {
					statusCode: 200,
					title,
					message: `Спасибо! Приём ${moment} подтверждён. Ждём вас.`,
					tone: "ok",
				};
			}

			if (expectedAction === "reschedule") {
				if (appointment.status === "cancelled") {
					return {
						statusCode: 200,
						title,
						message: `Приём ${moment} уже отменён. Чтобы записаться снова, позвоните в клинику.`,
						tone: "ok",
					};
				}

				const consumed = await markActionCodeUsed(
					resolved.code,
					new Date(),
					payload.organizationId,
					tx,
				);
				if (!consumed) {
					return {
						statusCode: 200,
						title,
						message: `Запрос на перенос приёма ${moment} уже принят. Администратор свяжется с вами для согласования нового удобного времени.`,
						tone: "ok",
					};
				}

				const updatedComment = appointment.comment
					? `${appointment.comment}\n[Запрос переноса пациентом]`
					: "[Запрос переноса пациентом]";

				await withSavepoint(tx, async (spTx) => {
					await spTx
						.update(appointments)
						.set({ comment: updatedComment })
						.where(
							and(
								eq(appointments.id, appointment.id),
								eq(appointments.organizationId, payload.organizationId),
							),
						);

					if (appointment.patientId) {
						const [patient] = await spTx
							.select({ fullName: patients.fullName })
							.from(patients)
							.where(
								and(
									eq(patients.id, appointment.patientId),
									eq(patients.organizationId, payload.organizationId),
								),
							)
							.limit(1);

						await spTx.insert(communicationTasks).values({
							organizationId: payload.organizationId,
							patientId: appointment.patientId,
							appointmentId: appointment.id,
							assignedRole: "administrator",
							channel: "phone",
							intent: "appointment_confirmation",
							status: "queued",
							priority: "high",
							dueAt: new Date(),
							title: "Запрос переноса приёма по ссылке",
							body:
								`${patient?.fullName?.trim() ? `${patient.fullName.trim()} запросил` : "Запрошен"} перенос приёма ${moment} через ссылку в сообщении. ` +
								"Свяжитесь с пациентом для выбора удобного времени.",
							workflowCode: "appointment_reschedule_followup",
						});
					}
				});

				onTenantTxCommit(() => {
					wsBroker.broadcastToOrganization(payload.organizationId, {
						type: "APPOINTMENT_UPDATED",
						payload: {
							appointmentId: appointment.id,
							source: "patient_reschedule_request",
						},
					});
				});

				return {
					statusCode: 200,
					title,
					message: `Запрос на перенос приёма ${moment} принят. Администратор свяжется с вами для согласования нового удобного времени.`,
					tone: "ok",
				};
			}

			if (appointment.status === "cancelled") {
				return {
					statusCode: 200,
					title,
					message: `Приём ${moment} уже отменён. Чтобы записаться снова, позвоните в клинику.`,
					tone: "ok",
				};
			}
			if (
				appointment.status !== "planned" &&
				appointment.status !== "confirmed"
			) {
				return {
					statusCode: 409,
					title,
					message: `Приём ${moment} уже нельзя отменить по ссылке. Позвоните в клинику.`,
					tone: "warn",
				};
			}

			const cancelled = await withSavepoint(tx, async (spTx) => {
				const [res] = await spTx
					.update(appointments)
					.set({ status: "cancelled" })
					.where(
						and(
							eq(appointments.id, appointment.id),
							eq(appointments.organizationId, payload.organizationId),
							inArray(appointments.status, ["planned", "confirmed"]),
						),
					)
					.returning({ id: appointments.id });

				if (!res) return null;

				if (appointment.patientId) {
					const [patient] = await spTx
						.select({ fullName: patients.fullName })
						.from(patients)
						.where(
							and(
								eq(patients.id, appointment.patientId),
								eq(patients.organizationId, payload.organizationId),
							),
						)
						.limit(1);

					await spTx.insert(communicationTasks).values({
						organizationId: payload.organizationId,
						patientId: appointment.patientId,
						appointmentId: appointment.id,
						assignedRole: "administrator",
						channel: "phone",
						intent: "appointment_confirmation",
						status: "queued",
						priority: "high",
						dueAt: new Date(),
						title: "Пациент отменил приём по ссылке",
						body:
							`${patient?.fullName?.trim() ? `${patient.fullName.trim()} отменил` : "Отменён"} приём ${moment} через ссылку в сообщении. ` +
							"Слот освободился: предложите время другому пациенту из листа ожидания и уточните, нужен ли перенос.",
						workflowCode: "appointment_reschedule_followup",
					});
				}

				return res;
			});

			if (!cancelled) {
				return {
					statusCode: 200,
					title,
					message: `Приём ${moment} уже отменён. Чтобы записаться снова, позвоните в клинику.`,
					tone: "ok",
				};
			}
			await markActionCodeUsed(
				resolved.code,
				new Date(),
				payload.organizationId,
				tx,
			);

			await invalidateAppointmentReminders(
				payload.organizationId,
				appointment.id,
				"Приём отменён пациентом по ссылке",
				tx,
			);

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(payload.organizationId, {
					type: "APPOINTMENT_UPDATED",
					payload: {
						appointmentId: appointment.id,
						source: "patient_cancellation",
					},
				});
			});

			scheduleOnAppointmentSlotFreedInTx({
				organizationId: payload.organizationId,
				appointmentId: appointment.id,
				previousStatus: appointment.status,
				nextStatus: "cancelled",
				source: "public_action",
			});

			return {
				statusCode: 200,
				title,
				message: `Приём ${moment} отменён. Мы получили ваш отказ; при необходимости администратор свяжется с вами для переноса.`,
				tone: "ok",
			};
		});

		return sendPage(
			reply,
			outcome.statusCode,
			outcome.title,
			outcome.message,
			outcome.tone,
		);
	};

	const previewGetHandler = async (request: FastifyRequest, reply: FastifyReply) => {
		if (isRateLimited(request.ip)) {
			return sendPage(
				reply,
				429,
				"Слишком много запросов",
				"Попробуйте открыть ссылку через минуту.",
				"warn",
			);
		}

		const rawCode =
			request.params &&
			typeof request.params === "object" &&
			"code" in request.params &&
			typeof request.params.code === "string"
				? request.params.code
				: "";
		const resolved = await resolveActionCode(rawCode);
		if (!resolved || resolved.expired) {
			return sendPage(
				reply,
				400,
				"Ссылка недействительна",
				"Срок действия ссылки истёк или она неполная. Позвоните в клинику, чтобы подтвердить или отменить приём.",
				"error",
			);
		}

		// Strictly read-only preview on GET so link-preview bots (Telegram/WhatsApp/SMS) never mutate appointment status.
		const preview = await withTenantReadCtx<{
			statusCode: number;
			title: string;
			message: string;
			tone: "ok" | "warn" | "error";
			confirmForm?: { readonly actionPath: string; readonly buttonLabel: string } | undefined;
		}>(resolved.organizationId, async (tx) => {
			const [appointment] = await tx
				.select({
					id: appointments.id,
					chairId: appointments.chairId,
					status: appointments.status,
					startsAt: appointments.startsAt,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.id, resolved.appointmentId),
						eq(appointments.organizationId, resolved.organizationId),
					),
				)
				.limit(1);

			const clinicMeta = await resolveClinicMeta(
				tx,
				resolved.organizationId,
				appointment?.chairId,
			);
			const title = clinicMeta.title;
			if (!appointment) {
				return {
					statusCode: 404,
					title,
					message: "Запись не найдена. Возможно, её уже отменили. Позвоните в клинику.",
					tone: "error",
				};
			}

			const moment = formatAppointmentMoment(
				appointment.startsAt,
				clinicMeta.timezone,
				request.log,
			);

			if (appointment.startsAt.getTime() < Date.now()) {
				return {
					statusCode: 409,
					title,
					message: `Приём ${moment} уже прошёл. Чтобы записаться снова, позвоните в клинику.`,
					tone: "warn",
				};
			}

			if (resolved.action === "confirm") {
				if (appointment.status === "confirmed") {
					return {
						statusCode: 200,
						title,
						message: `Приём ${moment} уже подтверждён. Ждём вас.`,
						tone: "ok",
					};
				}
				if (appointment.status !== "planned") {
					return {
						statusCode: 409,
						title,
						message: `Приём ${moment} уже нельзя подтвердить: его статус изменила клиника. Позвоните нам.`,
						tone: "warn",
					};
				}
				return {
					statusCode: 200,
					title,
					message: `Подтвердите запись на приём ${moment}.`,
					tone: "ok",
					confirmForm: {
						actionPath: `/api/p/${resolved.code}`,
						buttonLabel: "Подтвердить запись",
					},
				};
			}

			if (resolved.action === "reschedule") {
				if (appointment.status === "cancelled") {
					return {
						statusCode: 200,
						title,
						message: `Приём ${moment} уже отменён. Чтобы записаться снова, позвоните в клинику.`,
						tone: "ok",
					};
				}
				return {
					statusCode: 200,
					title,
					message: `Подтвердите запрос на перенос приёма ${moment}.`,
					tone: "ok",
					confirmForm: {
						actionPath: `/api/p/${resolved.code}`,
						buttonLabel: "Запросить перенос приёма",
					},
				};
			}

			if (appointment.status === "cancelled") {
				return {
					statusCode: 200,
					title,
					message: `Приём ${moment} уже отменён. Чтобы записаться снова, позвоните в клинику.`,
					tone: "ok",
				};
			}
			if (appointment.status !== "planned" && appointment.status !== "confirmed") {
				return {
					statusCode: 409,
					title,
					message: `Приём ${moment} уже нельзя отменить по ссылке. Позвоните в клинику.`,
					tone: "warn",
				};
			}
			return {
				statusCode: 200,
				title,
				message: `Подтвердите отмену приёма ${moment}.`,
				tone: "warn",
				confirmForm: {
					actionPath: `/api/p/${resolved.code}`,
					buttonLabel: "Отменить запись",
				},
			};
		});

		return sendPage(
			reply,
			preview.statusCode,
			preview.title,
			preview.message,
			preview.tone,
			preview.confirmForm,
		);
	};

	definePublicRoute(app, {
		method: "GET",
		path: "/api/p/:code",
		handler: async ({ request, reply }) => previewGetHandler(request, reply),
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/p/:code",
		handler: async ({ request, reply }) => handle(request, reply),
	});
}
