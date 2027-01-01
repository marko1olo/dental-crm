import { dashboardSchema } from "@dental/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { createAppointmentInDb } from "../../db/appointmentsQuery.js";
import { getDashboardFromDb } from "../../db/dashboardQuery.js";
import { onTenantTxCommit } from "../../db/rls.js";
import { parseReservationInstant } from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import {
	appointments,
	chairs,
	patients,
	scheduleClipboardItems,
	users,
} from "../../db/schema.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	appointmentNotFoundMessage,
	appointmentRejectionResponse,
	sendAppointmentRejection,
} from "../appointmentErrors.js";

const clipboardItemMissingMessage =
	"Запись в буфере не найдена. Обновите список буфера и выберите актуальную строку.";
const clipboardAppointmentMissingMessage =
	"Исходная запись расписания не найдена. Скопируйте приём заново из актуальной карточки.";
const clipboardPasteValidationMessage =
	"Вставка не выполнена: укажите дату и время начала приёма.";
const clipboardCopyValidationMessage =
	"В буфер не скопировано: выберите запись расписания.";
const clipboardPasteResourcesMissingMessage =
	"Вставка не выполнена: у исходной записи не назначен врач или кресло.";

class ClipboardPasteAppointmentError extends Error {
	constructor(
		readonly causeError: unknown,
		readonly conflictContext: {
			orgId: string;
			doctorUserId: string;
			chairId: string;
			startsAt: string;
			endsAt: string;
		},
	) {
		super("ClipboardPasteAppointmentError");
	}
}

const clipboardCopySchema = z
	.object({
		appointmentId: z.string().uuid({ message: clipboardCopyValidationMessage }),
	})
	.strict();

const clipboardParamsSchema = z
	.object({
		id: z.string().uuid({ message: clipboardItemMissingMessage }),
	})
	.strict();

const clipboardPasteSchema = z
	.object({
		startsAt: z.string().min(1, clipboardPasteValidationMessage),
		doctorUserId: z.string().uuid().optional().nullable(),
		chairId: z.string().uuid().optional().nullable(),
	})
	.strict();

/**
 * Операции с буфером обмена расписания (копирование, вставка приёма в 1 клик,
 * строгая валидация ресурсов без блокировки интерфейса по Мандату 8e).
 */
const scheduleClipboardAuthOptions = {
	allowClinicTokenWithoutStaff: false,
	requireStaffToken: true,
} as const;

export async function registerScheduleClipboardRoutes(app: FastifyInstance) {
	/**
	 * Буфер обмена расписания — быстрый перенос приёма на другое время.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/schedule/clipboard-items",
		permission: "schedule.read",
		authOptions: scheduleClipboardAuthOptions,
		handler: async ({ tx, organizationId: orgId }) => {
			const items = await tx
				.select({
					id: scheduleClipboardItems.id,
					appointmentId: scheduleClipboardItems.appointmentId,
					patientName: scheduleClipboardItems.patientName,
					doctorName: scheduleClipboardItems.doctorName,
					serviceTitle: scheduleClipboardItems.serviceTitle,
					durationMinutes: scheduleClipboardItems.durationMinutes,
					clipboardStatus: scheduleClipboardItems.clipboardStatus,
					copiedAt: scheduleClipboardItems.copiedAt,
				})
				.from(scheduleClipboardItems)
				.where(
					and(
						eq(scheduleClipboardItems.organizationId, orgId),
						eq(scheduleClipboardItems.clipboardStatus, "copied"),
					),
				)
				.orderBy(desc(scheduleClipboardItems.copiedAt))
				.limit(20);

			return items.map((item) => ({
				...item,
				copiedAt:
					item.copiedAt instanceof Date
						? item.copiedAt.toISOString()
						: String(item.copiedAt),
			}));
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/schedule/clipboard-items",
		permission: "schedule.write",
		authOptions: scheduleClipboardAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedBody = clipboardCopySchema.safeParse(request.body);
			if (!parsedBody.success) {
				reply.code(400);
				return {
					code: "ClipboardValidationError",
					message: clipboardCopyValidationMessage,
				};
			}
			const appointmentId = parsedBody.data.appointmentId.trim();

			const [source] = await tx
				.select({
					id: appointments.id,
					startsAt: appointments.startsAt,
					endsAt: appointments.endsAt,
					reason: appointments.reason,
					patientName: patients.fullName,
					doctorName: users.fullName,
				})
				.from(appointments)
				.leftJoin(
					patients,
					and(
						eq(patients.id, appointments.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.leftJoin(
					users,
					and(
						eq(users.id, appointments.doctorUserId),
						eq(users.organizationId, orgId),
					),
				)
				.where(
					and(
						eq(appointments.id, appointmentId),
						eq(appointments.organizationId, orgId),
					),
				)
				.limit(1);

			if (!source) {
				reply.code(404);
				return {
					code: "AppointmentNotFound",
					message: appointmentNotFoundMessage,
				};
			}

			const startsMs =
				source.startsAt instanceof Date
					? source.startsAt.getTime()
					: Date.parse(String(source.startsAt));
			const endsMs =
				source.endsAt instanceof Date
					? source.endsAt.getTime()
					: Date.parse(String(source.endsAt));
			const durationMinutes =
				Number.isFinite(startsMs) && Number.isFinite(endsMs) && endsMs > startsMs
					? Math.max(5, Math.round((endsMs - startsMs) / 60_000))
					: 30;

			const serviceTitle =
				typeof source.reason === "string" && source.reason.trim()
					? source.reason.trim()
					: "Приём";

			const [createdItem] = await tx
				.insert(scheduleClipboardItems)
				.values({
					organizationId: orgId,
					appointmentId: source.id,
					patientName: source.patientName?.trim() || "",
					doctorName: source.doctorName?.trim() || "",
					serviceTitle,
					durationMinutes,
					clipboardStatus: "copied",
				})
				.returning({
					id: scheduleClipboardItems.id,
					appointmentId: scheduleClipboardItems.appointmentId,
					patientName: scheduleClipboardItems.patientName,
					doctorName: scheduleClipboardItems.doctorName,
					serviceTitle: scheduleClipboardItems.serviceTitle,
					durationMinutes: scheduleClipboardItems.durationMinutes,
					clipboardStatus: scheduleClipboardItems.clipboardStatus,
					copiedAt: scheduleClipboardItems.copiedAt,
				});

			if (!createdItem) {
				reply.code(500);
				return {
					error: "InternalServerError",
					message: "Не удалось сохранить элемент в буфер обмена расписания.",
				};
			}

			reply.code(201);
			return {
				...createdItem,
				copiedAt:
					createdItem.copiedAt instanceof Date
						? createdItem.copiedAt.toISOString()
						: String(createdItem.copiedAt),
			};
		},
	});

	defineTenantMutation(app, {
		method: "DELETE",
		path: "/api/schedule/clipboard-items/:id",
		permission: "schedule.write",
		authOptions: scheduleClipboardAuthOptions,
		idempotency: "optional_header",
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsedParams = clipboardParamsSchema.safeParse(request.params);
			if (!parsedParams.success) {
				reply.code(400);
				return {
					code: "ClipboardRouteValidationError",
					message: clipboardItemMissingMessage,
				};
			}
			const itemId = parsedParams.data.id.trim();

			const [updated] = await tx
				.update(scheduleClipboardItems)
				.set({ clipboardStatus: "cleared" })
				.where(
					and(
						eq(scheduleClipboardItems.id, itemId),
						eq(scheduleClipboardItems.organizationId, orgId),
						eq(scheduleClipboardItems.clipboardStatus, "copied"),
					),
				)
				.returning({ id: scheduleClipboardItems.id });

			if (!updated) {
				reply.code(404);
				return {
					code: "ClipboardItemNotFound",
					message: clipboardItemMissingMessage,
				};
			}

			reply.code(200);
			return { id: updated.id, clipboardStatus: "cleared" };
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/schedule/clipboard-items/:id/paste",
		permission: "schedule.write",
		idempotency: "optional_header",
		authOptions: scheduleClipboardAuthOptions,
		onHandlerError: async (error, reply) => {
			if (error instanceof ClipboardPasteAppointmentError) {
				await sendAppointmentRejection(
					reply,
					await appointmentRejectionResponse(
						"create",
						error.causeError,
						error.conflictContext,
					),
				);
				return true;
			}
			return false;
		},
		handler: async ({ organizationId, tx, req, reply }) => {
			if (!organizationId) {
				return reply.code(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
			}
			const orgId = organizationId;
			const parsedParams = clipboardParamsSchema.safeParse(req.params);
			if (!parsedParams.success) {
				return reply.code(400).send({
					code: "ClipboardRouteValidationError",
					message: clipboardItemMissingMessage,
				});
			}
			const itemId = parsedParams.data.id.trim();

			const parsedBody = clipboardPasteSchema.safeParse(req.body);
			if (!parsedBody.success) {
				return reply.code(400).send({
					code: "ClipboardValidationError",
					message: clipboardPasteValidationMessage,
				});
			}
			const { startsAt: startsAtRaw, doctorUserId: rawDoctorUserId, chairId: rawChairId } = parsedBody.data;
			const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_CLINIC_TIME_ZONE;
			const startsMs = parseReservationInstant(startsAtRaw, zone);
			if (startsMs === null) {
				return reply.code(400).send({
					code: "ClipboardValidationError",
					message: clipboardPasteValidationMessage,
				});
			}

			const [clipItem] = await tx
				.select({
					id: scheduleClipboardItems.id,
					appointmentId: scheduleClipboardItems.appointmentId,
					durationMinutes: scheduleClipboardItems.durationMinutes,
					clipboardStatus: scheduleClipboardItems.clipboardStatus,
				})
				.from(scheduleClipboardItems)
				.where(
					and(
						eq(scheduleClipboardItems.id, itemId),
						eq(scheduleClipboardItems.organizationId, orgId),
						eq(scheduleClipboardItems.clipboardStatus, "copied"),
					),
				)
				.limit(1);

			if (!clipItem) {
				return reply.code(404).send({
					code: "ClipboardItemNotFound",
					message: clipboardItemMissingMessage,
				});
			}

			const [original] = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
					assistantUserId: appointments.assistantUserId,
					chairId: appointments.chairId,
					reason: appointments.reason,
					comment: appointments.comment,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.id, clipItem.appointmentId),
						eq(appointments.organizationId, orgId),
					),
				)
				.limit(1);

			if (!original) {
				return reply.code(404).send({
					code: "AppointmentNotFound",
					message: clipboardAppointmentMissingMessage,
				});
			}

			let resolvedChairId =
				typeof rawChairId === "string" && rawChairId.trim()
					? rawChairId.trim()
					: original.chairId;

			if (resolvedChairId) {
				const [selectedChair] = await tx
					.select({ id: chairs.id, isActive: chairs.isActive })
					.from(chairs)
					.where(
						and(
							eq(chairs.organizationId, orgId),
							eq(chairs.id, resolvedChairId),
						),
					)
					.limit(1);
				if (!selectedChair || !selectedChair.isActive) {
					return reply.code(409).send({
						code: "ClipboardChairUnavailable",
						message: "Выбранный кабинет не найден или отключён. Выберите активный кабинет.",
					});
				}
			} else {
				const activeChairs = await tx
					.select({ id: chairs.id })
					.from(chairs)
					.where(
						and(
							eq(chairs.organizationId, orgId),
							eq(chairs.isActive, true),
						),
					)
					.orderBy(asc(chairs.id))
					.limit(2);
				if (activeChairs.length > 1) {
					return reply.code(409).send({
						code: "ChairSelectionRequired",
						message: "В клинике несколько активных кабинетов — укажите кабинет для вставки записи.",
					});
				}
				resolvedChairId = activeChairs[0]?.id ?? null;
			}

			const doctorUserId =
				typeof rawDoctorUserId === "string" && rawDoctorUserId.trim()
					? rawDoctorUserId.trim()
					: original.doctorUserId;
			const chairId = resolvedChairId;

			const patientId = original.patientId ?? null;
			if (!doctorUserId || !chairId) {
				return reply.code(409).send({
					code: "ClipboardPasteRejected",
					message: clipboardPasteResourcesMissingMessage,
				});
			}

			const durationMinutes =
				typeof clipItem.durationMinutes === "number" &&
				clipItem.durationMinutes > 0
					? clipItem.durationMinutes
					: 30;
			const endsAt = new Date(
				startsMs + durationMinutes * 60_000,
			).toISOString();
			const startsAt = new Date(startsMs).toISOString();

			let created: Awaited<ReturnType<typeof createAppointmentInDb>>;
			try {
				created = await createAppointmentInDb(
					orgId,
					{
						patientId,
						doctorUserId,
						assistantUserId: original.assistantUserId ?? null,
						chairId,
						status: "planned",
						startsAt,
						endsAt,
						reason: original.reason ?? undefined,
						comment: original.comment ?? undefined,
					},
					tx,
				);

				await tx
					.update(scheduleClipboardItems)
					.set({ clipboardStatus: "pasted" })
					.where(
						and(
							eq(scheduleClipboardItems.id, clipItem.id),
							eq(scheduleClipboardItems.organizationId, orgId),
						),
					);
			} catch (error) {
				throw new ClipboardPasteAppointmentError(error, {
					orgId,
					doctorUserId,
					chairId,
					startsAt,
					endsAt,
				});
			}

			const dashboard = await getDashboardFromDb(orgId, tx);
			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "APPOINTMENT_CREATED",
					payload: {
						appointmentId: created?.id ?? null,
						startsAt: created?.startsAt ?? null,
					},
				});
			});
			const parsed = dashboardSchema.safeParse(dashboard);
			if (!parsed.success) {
				req.log.warn(
					{ appointmentId: created?.id, orgId, errors: parsed.error.errors },
					"[Schedule/Clipboard] Приём создан, но сводка расписания не прошла валидацию контракта",
				);
				return reply.code(201).send({
					success: true,
					appointmentId: created?.id ?? null,
					startsAt: created?.startsAt ?? null,
					message:
						"Запись создана из буфера обмена. Сводка обновляется — перезагрузите страницу при необходимости.",
				});
			}
			return reply.code(201).send(parsed.data);
		},
	});
}
