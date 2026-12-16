import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import {
	DEFAULT_MESSAGE_TEMPLATES,
	interpolateTemplateText,
} from "@dental/shared";
import { decideQuietHours } from "../../services/communications/deliveryPolicy.js";
import { safeLogError } from "../../observability/logger.js";
import type { FastifyInstance } from "fastify";
import { defineTenantMutation } from "../../core/routeFactories.js";
import {
	appointments,
	chairs,
	clinics,
	communicationTemplates,
	denteTelegramChatLinks,
	patients,
	users,
} from "../../db/schema.js";
import { addressableName } from "../../services/communications/appointmentReminders.js";
import {
	enqueueMessage,
	resolveCommunicationSettings,
} from "../../services/communications/dispatcher.js";
import { issueAppointmentActionLinks } from "../../services/communications/appointmentActionLinks.js";
import { renderTemplate } from "../../services/communications/templateEngine/templateRenderer.js";
import { doctorRoleLabel } from "../../services/communications/templateEngine/templateContextResolver.js";
import { decryptTelegramChatId } from "../../utils/telegramChatRef.js";
import {
	batchDispatchSchema,
	dayBoundsInTimeZone,
	tomorrowInTimeZone,
} from "./timezoneAndTypes.js";

export function registerDayConfirmationDispatchRoutes(
	app: FastifyInstance,
): void {
	const dispatchSpec = {
		method: "POST" as const,
		permission: "schedule.write" as const,
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
		},
		idempotency: "optional_header" as const,
		bodySchema: batchDispatchSchema,
		validationErrorMessage: "Неверные параметры запроса",
		handler: async ({
			tx,
			organizationId,
			body,
			request,
			reply,
		}: {
			tx: import("../../db/rls.js").TenantDb;
			organizationId: string;
			body: import("zod").infer<typeof batchDispatchSchema>;
			request: import("fastify").FastifyRequest;
			reply: import("fastify").FastifyReply;
		}) => {
			const parsed = body;
			try {
				/*
				 * Тихие часы и часовой пояс — из канонических настроек коммуникаций
				 * (P1-2): resolveCommunicationSettings сам ставит контекст, читает
				 * пояс клиники и настройки тихих часов, выставленные администратором.
				 * Хардкод «Europe/Moscow» и «21:00–08:00» отсюда удалён.
				 */
				const settings = await resolveCommunicationSettings(organizationId, tx);
				const timeZone = settings.timezone;

				const date =
					parsed.date ??
					tomorrowInTimeZone(timeZone, new Date(), request.log);
				const bounds = dayBoundsInTimeZone(date, timeZone, request.log);
				if (!bounds) {
					return reply.status(400).send({
						error: "InvalidDate",
						message: "Не удалось определить границы дня в часовом поясе клиники",
					});
				}

				const quietDecision = decideQuietHours(
					new Date(),
					"service",
					settings,
				);
				const isQuietHours = quietDecision.action !== "send";

				const apptConditions = [
					eq(appointments.organizationId, organizationId),
					gte(appointments.startsAt, bounds.from),
					lte(appointments.startsAt, bounds.to),
					inArray(appointments.status, ["planned", "confirmed"]),
				];
				if (parsed.appointmentIds && parsed.appointmentIds.length > 0) {
					apptConditions.push(inArray(appointments.id, parsed.appointmentIds));
				}

				const targetAppointments = await tx
					.select()
					.from(appointments)
					.where(and(...apptConditions))
					.orderBy(asc(appointments.startsAt));

				const patientIds = targetAppointments
					.map((a) => a.patientId)
					.filter((id): id is string => typeof id === "string");
				const doctorIds = [
					...new Set(
						targetAppointments
							.map((a) => a.doctorUserId)
							.filter((id): id is string => typeof id === "string"),
					),
				];
				const chairIds = [
					...new Set(
						targetAppointments
							.map((a) => a.chairId)
							.filter((id): id is string => typeof id === "string"),
					),
				];

				const clinicList = await tx
					.select({
						id: clinics.id,
						timezone: clinics.timezone,
						address: clinics.address,
						name: clinics.name,
						phone: clinics.phone,
					})
					.from(clinics)
					.where(eq(clinics.organizationId, organizationId))
					// Выбор клиники обязан быть определённым, а не зависеть от
					// порядка выдачи строк (сиблинг P3-4 в appointmentReminders).
					.orderBy(asc(clinics.createdAt));
				const clinic = clinicList[0];

				const patientMap = new Map<string, typeof patients.$inferSelect>();
				const telegramChatMap = new Map<string, string>();
				const doctorByUser = new Map<
					string,
					{ id: string; fullName: string; role: string }
				>();
				const chairById = new Map<string, { id: string; name: string }>();
				if (
					patientIds.length > 0 ||
					doctorIds.length > 0 ||
					chairIds.length > 0
				) {
					const [foundPatients, foundTgLinks, foundDoctors, foundChairs] =
						await Promise.all([
							patientIds.length > 0
								? tx
									.select()
									.from(patients)
									.where(
										and(
											eq(patients.organizationId, organizationId),
											inArray(patients.id, patientIds),
										),
									)
								: Promise.resolve([]),
							patientIds.length > 0
								? tx
									.select({
										subjectId: denteTelegramChatLinks.subjectId,
										chatTransportRef: denteTelegramChatLinks.chatTransportRef,
									})
									.from(denteTelegramChatLinks)
									.where(
										and(
											eq(denteTelegramChatLinks.organizationId, organizationId),
											eq(denteTelegramChatLinks.subjectType, "patient"),
											eq(denteTelegramChatLinks.status, "active"),
											inArray(denteTelegramChatLinks.subjectId, patientIds),
										),
									)
								: Promise.resolve([]),
							doctorIds.length > 0
								? tx
									.select({
										id: users.id,
										fullName: users.fullName,
										role: users.role,
									})
									.from(users)
									.where(
										and(
											eq(users.organizationId, organizationId),
											inArray(users.id, doctorIds),
										),
									)
								: Promise.resolve([]),
							chairIds.length > 0
								? tx
									.select({ id: chairs.id, name: chairs.name })
									.from(chairs)
									.where(
										and(
											eq(chairs.organizationId, organizationId),
											inArray(chairs.id, chairIds),
										),
									)
								: Promise.resolve([]),
						]);
					for (const p of foundPatients) patientMap.set(p.id, p);
					for (const l of foundTgLinks) {
						if (l.chatTransportRef) {
							const decrypted = decryptTelegramChatId(l.chatTransportRef);
							const raw =
								decrypted ||
								(!l.chatTransportRef.startsWith("v1.") &&
								!l.chatTransportRef.includes("aes256")
									? l.chatTransportRef
									: null);
							if (raw) telegramChatMap.set(l.subjectId, raw);
						}
					}
					for (const d of foundDoctors) doctorByUser.set(d.id, d);
					for (const c of foundChairs) chairById.set(c.id, c);
				}

				let skippedQuietHours = 0;
				let skippedNoContact = 0;
				let skippedNoTemplate = 0;
				const prefilteredResults: Array<{
					appointmentId: string;
					patientName: string;
					channel: string;
					status:
						| "dispatched"
						| "skipped_quiet_hours"
						| "skipped_no_contact"
						| "error"
						| "already_queued";
					reason: string;
					details: string;
				}> = [];

				const activeTemplates = await tx
					.select()
					.from(communicationTemplates)
					.where(
						and(
							eq(communicationTemplates.organizationId, organizationId),
							eq(communicationTemplates.isActive, true),
						),
					);
				const templateByChannel = new Map(
					activeTemplates.map((t) => [`${t.channel}:${t.intent}`, t]),
				);

				/*
				 * Фолбэк-текст (P2-5) — сеянный шаблон из справочника
				 * DEFAULT_MESSAGE_TEMPLATES по каналу, а не строка, вшитая в роут:
				 * редактирование шаблонов администратором обязано влиять и на фолбэк.
				 */
				const seedTemplateForChannel = (
					channel: "telegram" | "whatsapp" | "sms",
				) =>
					DEFAULT_MESSAGE_TEMPLATES.find(
						(seed) =>
							seed.channel === channel &&
							(seed.intent === "appointment_reminder_24h" ||
								seed.intent === "appointment_confirmation"),
					);

				for (const appt of targetAppointments) {
					const pat = appt.patientId ? patientMap.get(appt.patientId) : null;
					const patName = pat?.fullName || "Пациент";
					const phone = pat?.phone?.trim() || null;
					const telegram =
						(appt.patientId ? telegramChatMap.get(appt.patientId) : null) ||
						null;

					if (!phone && !telegram) {
						skippedNoContact++;
						const reasonText = "У пациента нет номера телефона или Telegram";
						prefilteredResults.push({
							appointmentId: appt.id,
							patientName: patName,
							channel: "none",
							status: "skipped_no_contact",
							reason: reasonText,
							details: reasonText,
						});
						continue;
					}

					if (isQuietHours && !parsed.allowQuietHoursOverride) {
						skippedQuietHours++;
						const reasonText =
							quietDecision.action === "suppress"
								? quietDecision.reason
								: "Тихий час по настройкам клиники. Отправка отложена, чтобы не беспокоить пациента.";
						prefilteredResults.push({
							appointmentId: appt.id,
							patientName: patName,
							channel: telegram ? "telegram" : "whatsapp",
							status: "skipped_quiet_hours",
							reason: reasonText,
							details: reasonText,
						});
						continue;
					}

					let preferredChannel: "telegram" | "whatsapp" | "sms" = "whatsapp";
					if (parsed.channelOverride && parsed.channelOverride !== "auto") {
						preferredChannel = parsed.channelOverride;
					} else if (telegram) {
						preferredChannel = "telegram";
					} else if (phone) {
						preferredChannel = "whatsapp";
					}

					let recipientAddress = "";
					if (preferredChannel === "telegram") {
						if (telegram) {
							if (/^-?\d+$/.test(telegram.trim())) {
								recipientAddress = telegram.trim();
							} else {
								const cleanUsername = telegram.replace(/^@+/, "").trim();
								recipientAddress = cleanUsername ? `@${cleanUsername}` : "";
							}
						}
						if (!recipientAddress) {
							request.log.warn(
								{ appointmentId: appt.id, patientId: appt.patientId },
								"Пропуск отправки через Telegram: отсутствует Telegram Chat ID",
							);
							skippedNoContact++;
							const reasonText = "У пациента не привязан Telegram аккаунт";
							prefilteredResults.push({
								appointmentId: appt.id,
								patientName: patName,
								channel: "telegram",
								status: "skipped_no_contact",
								reason: reasonText,
								details: reasonText,
							});
							continue;
						}
					} else {
						recipientAddress = phone || "";
					}

					const dedupeKey = `reminder:appointment:${appt.id}:batch`;

					const appointmentDateHuman = new Intl.DateTimeFormat("ru-RU", {
						timeZone,
						day: "numeric",
						month: "long",
					}).format(appt.startsAt);
					const appointmentTime = new Intl.DateTimeFormat("ru-RU", {
						timeZone,
						hour: "2-digit",
						minute: "2-digit",
					}).format(appt.startsAt);

					const actionLinks = await issueAppointmentActionLinks(
						{
							organizationId,
							appointmentId: appt.id,
							startsAt: appt.startsAt,
						},
						new Date(),
						process.env,
						tx,
					);

					const doctor = appt.doctorUserId
						? doctorByUser.get(appt.doctorUserId)
						: undefined;
					const chair = appt.chairId ? chairById.get(appt.chairId) : undefined;
					const addressable = addressableName(patName);
					const clinicName = clinic?.name ?? "Клиника";
					const nameParts = patName.trim().split(/\s+/).filter(Boolean);

					// Оба словаря макросов (P1-1): канонический справочник
					// @dental/shared и краткий словарь templateEngine.
					const values: Record<string, string> = {
						patient_name: addressable,
						patient_first_name: nameParts[1] ?? nameParts[0] ?? patName,
						patientFullName: patName,
						clinic_name: clinicName,
						appointment_date: appointmentDateHuman,
						appointment_time: appointmentTime,
						patient: addressable,
						clinic: clinicName,
						date: appointmentDateHuman,
						time: appointmentTime,
					};
					if (clinic?.phone) {
						values.clinicPhone = clinic.phone;
						values.clinic_phone = clinic.phone;
					}
					if (clinic?.address) {
						values.clinicAddress = clinic.address;
						values.clinic_address = clinic.address;
					}
					if (doctor?.fullName) {
						const doctorName = doctor.fullName.trim();
						values.doctor = doctorName;
						values.doctor_name = doctorName;
						if (doctor.role) values.doctor_role = doctorRoleLabel(doctor.role);
					}
					if (chair?.name) {
						values.cabinet = chair.name;
						values.chair = chair.name;
						values.chair_number = chair.name;
					}
					if (actionLinks) {
						values.confirmLink = actionLinks.confirmLink;
						values.cancelLink = actionLinks.cancelLink;
						if (actionLinks.rescheduleLink) {
							values.rescheduleLink = actionLinks.rescheduleLink;
						}
						// {portal_link} в сеянных шаблонах — ссылка подтверждения визита.
						values.portal_link = actionLinks.confirmLink;
					}

					const template =
						templateByChannel.get(
							`${preferredChannel}:appointment_confirmation`,
						) ??
						templateByChannel.get(`${preferredChannel}:appointment_reminder`);

					let bodyText = "";
					let renderProblem: string | null = null;
					if (template?.body) {
						const rendered = renderTemplate(template.body, values, {
							allowPhi: true,
						});
						if (rendered.ok) {
							bodyText = rendered.text;
						} else {
							renderProblem = rendered.problems.join(" ");
						}
					}

					if (!bodyText) {
						const seed = seedTemplateForChannel(preferredChannel);
						if (seed) {
							const fallback = interpolateTemplateText(
								seed.templateText,
								values,
							);
							if (fallback.missingMacros.length === 0) {
								bodyText = fallback.text;
								renderProblem = null;
							} else {
								renderProblem =
									renderProblem ??
									`В сеянном шаблоне не заполнены макросы: ${fallback.missingMacros.map((m) => `{${m}}`).join(", ")}`;
							}
						}
					}

					if (!bodyText) {
						/*
						 * Ни шаблон клиники, ни сеянный шаблон не отрисовались —
						 * честный пропуск вместо текста, вшитого в код (P2-5).
						 */
						skippedNoTemplate++;
						const reasonText =
							renderProblem ??
							"Нет активного шаблона напоминания для канала.";
						prefilteredResults.push({
							appointmentId: appt.id,
							patientName: patName,
							channel: preferredChannel,
							status: "error",
							reason: reasonText,
							details: reasonText,
						});
						continue;
					}

					/*
					 * Постановка в очередь только через канонический гейт
					 * enqueueMessage (P1-3): проверка врачебной тайны, лимиты канала,
					 * немашинные каналы и семантика дублей — как у всех сообщений.
					 */
					const enqueueResult = await enqueueMessage(
						{
							organizationId,
							clinicId: clinic?.id ?? null,
							patientId: pat?.id ?? null,
							templateId: template?.id ?? null,
							channel: preferredChannel,
							intent: "appointment_confirmation",
							scope: "service",
							recipientAddress,
							subject: "Напоминание о приёме на завтра",
							body: bodyText,
							dedupeKey,
							scheduledAt: new Date(),
						},
						tx,
					);

					if (!enqueueResult.ok) {
						skippedNoTemplate++;
						prefilteredResults.push({
							appointmentId: appt.id,
							patientName: patName,
							channel: preferredChannel,
							status: "error",
							reason: enqueueResult.reason,
							details: enqueueResult.reason,
						});
						continue;
					}

					prefilteredResults.push({
						appointmentId: appt.id,
						patientName: patName,
						channel: preferredChannel,
						status: enqueueResult.duplicate ? "already_queued" : "dispatched",
						reason: enqueueResult.duplicate
							? "Напоминание уже сформировано и находится в очереди"
							: "Успешно поставлено в очередь рассылки",
						details: enqueueResult.duplicate
							? "Напоминание уже сформировано и находится в очереди"
							: "Успешно поставлено в очередь рассылки",
					});
				}

				let dispatched = 0;
				let alreadyQueued = 0;
				for (const r of prefilteredResults) {
					if (r.status === "dispatched") dispatched += 1;
					else if (r.status === "already_queued") alreadyQueued += 1;
				}
				const results = prefilteredResults;

				return reply.send({
					success: true,
					date,
					timeZone,
					totalAppointments: targetAppointments.length,
					dispatched,
					alreadyQueued,
					skippedQuietHours,
					skippedNoContact,
					skippedNoTemplate,
					isQuietHours,
					results,
					message: `Пакетная обработка напоминаний завершена: новых в очереди ${dispatched}, ранее создано ${alreadyQueued}, пропущено тихих часов ${skippedQuietHours}, без контакта ${skippedNoContact}, без шаблона ${skippedNoTemplate}.`,
				});
			} catch (err: unknown) {
				request.log.error({ err: safeLogError(err) }, "Ошибка пакетной отправки напоминаний на завтра");
				const message =
					err instanceof Error
						? err.message
						: "Внутренняя ошибка пакетной рассылки";
				return reply.status(500).send({
					error: "BatchDispatchError",
					message,
				});
			}
		},
	};

	defineTenantMutation(app, {
		...dispatchSpec,
		path: "/api/schedule/day-confirmations/dispatch",
	});
	defineTenantMutation(app, {
		...dispatchSpec,
		path: "/api/schedule/tomorrow-reminders/dispatch",
	});
}
