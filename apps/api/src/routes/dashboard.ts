import {
	formatLoungeDoctorDisplay,
	formatLoungeDoctorRoleRu,
	type LoungeQueueItemDto,
	type LoungeQueueResponseDto,
	type LoungeQueueStatus,
	maskLoungePatientName,
	resolveLoungeCabinetMeta,
} from "@dental/shared";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../core/routeFactories.js";
import {
	ClinicOrganizationMissingError,
	getDashboardFromDb,
} from "../db/dashboardQuery.js";
import { appointments, chairs, clinics, organizations, patients, users } from "../db/schema.js";
import { requireOrganizationId } from "../security/identity.js";
import {
	DEMO_SHOWCASE_ORG_ID,
	ensureDemoShowcaseTenant,
} from "../services/demo/deepDemoSeeder.js";

const loungeQueueQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
	})
	.strict();

export async function registerDashboardRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dashboard",
		permission: {
			anyOf: [
				"analytics.read",
				"clinical.read",
				"patients.read",
				"schedule.read",
				"finance.read",
				"settings.read",
			],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ request, reply, runReadTx, runWriteTx }) => {
			// БЫЛО: без токена orgId молча становился "00000000-...-0001", и любой
			// анонимный запрос получал финансовую сводку демо-организации. Плюс секрет
			// подписи имел публичный фолбэк "dente_jwt_secret_demo" — токен можно было
			// подделать для любой клиники.
			// СТАЛО: организация только из подписанного токена, иначе 401.
			const orgId = requireOrganizationId(request, reply);
			if (!orgId) return reply;

			try {
				// `hydrationQueryExecutor` lazily seeds tasks/events/labOrders for DEMO_SHOWCASE_ORG_ID only;
				// all real clinic tenants stay strictly on PG18 READ ONLY.
				return orgId === DEMO_SHOWCASE_ORG_ID
					? await runWriteTx((tx) => getDashboardFromDb(orgId, tx))
					: await runReadTx((tx) => getDashboardFromDb(orgId, tx));
			} catch (error) {
				/*
				 * КЛИНИКИ ИЗ СЕССИИ В БАЗЕ НЕТ — ЭТО ОТКАЗ ПО ДОСТУПУ, А НЕ СБОЙ БАЗЫ.
				 *
				 * БЫЛО: такой сессии отдавалась пустая сводка с кодом 200, и в программу
				 * становилось невозможно войти — экран разблокировки смены сообщал «в
				 * клинике нет ни одного действующего сотрудника», хотя сотрудники есть, а
				 * не найдена сама клиника. Ниже стоящая ветка ответила бы 500 «Повторите
				 * позже»: сервер при этом исправен, и повтор не поможет никогда.
				 *
				 * 401 выбран сознательно: ключ входа указывает на клинику, которой нет, то
				 * есть непригоден, и единственный путь дальше — войти заново. Текст
				 * начинается словами «Требуется авторизация рабочего кабинета клиники» —
				 * той же формулировкой, что и отказ без токена (security/identity.ts), —
				 * потому что это одна и та же беда для человека за стойкой: сессия не
				 * годится. Клиника и её идентификатор в ответ не попадают.
				 */
				if (error instanceof ClinicOrganizationMissingError) {
					if (orgId === DEMO_SHOWCASE_ORG_ID) {
						request.log.info(
							{ organizationId: orgId },
							"[Dashboard] Изолированный демо-тенант ещё не засеян в БД: выполняем идемпотентный авто-засев",
						);
						try {
							await ensureDemoShowcaseTenant(undefined, { forceReset: false });
							return await runWriteTx((tx) => getDashboardFromDb(orgId, tx));
						} catch (seedErr) {
							request.log.error(
								{ err: seedErr },
								"[Dashboard] Ошибка авто-засева изолированного демо-тенанта",
							);
						}
					}
					request.log.warn(
						{ organizationId: orgId },
						"[Dashboard] Клиника из сессии отсутствует в базе: отдан отказ вместо пустой сводки",
					);
					return reply.code(401).send({
						error: "ClinicSessionOrganizationMissing",
						message:
							"Требуется авторизация рабочего кабинета клиники: клиника из вашей сессии не найдена в базе. " +
							"Войдите в кабинет клиники заново. Если это повторится, сообщите администратору: " +
							"ключ входа выдан для прежней или для другой установки программы.",
					});
				}
				// Раньше текст ошибки БД уходил клиенту (details: e.message) — это
				// раскрывало структуру базы и пути на сервере.
				request.log.error(
					{ err: error },
					"[Dashboard] Ошибка получения данных из БД",
				);
				return reply.code(500).send({
					error: "DatabaseError",
					message: "Не удалось загрузить сводные данные клиники.",
				});
			}
		},
	});

	/**
	 * 152-ФЗ / 323-ФЗ ст. 13: Специализированная обезличенная выдача для ТВ-табло зоны ожидания.
	 * Полные ФИО, телефоны, даты рождения, диагнозы, причины визита и финансы НИКОГДА не
	 * сериализуются в HTTP JSON — маскирование выполняется строго на сервере.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/dashboard/lounge-queue",
		permission: {
			anyOf: [
				"schedule.read",
				"patients.read",
				"clinical.read",
				"analytics.read",
				"settings.read",
			],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		querySchema: loungeQueueQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }): Promise<LoungeQueueResponseDto> => {
			const [orgRow] = await tx
				.select({
					name: organizations.name,
				})
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

			const requestedClinicId = query?.clinicId;
			const [clinicRow] = await tx
				.select({
					id: clinics.id,
					name: clinics.name,
					phone: clinics.phone,
					timezone: clinics.timezone,
				})
				.from(clinics)
				.where(
					requestedClinicId
						? and(
								eq(clinics.organizationId, organizationId),
								eq(clinics.id, requestedClinicId),
							)
						: eq(clinics.organizationId, organizationId),
				)
				.orderBy(asc(clinics.createdAt), asc(clinics.id))
				.limit(1);

			if (requestedClinicId && !clinicRow) {
				return reply.code(404).send({
					error: "ClinicNotFound",
					message: "Выбранный филиал не найден в текущей клинике.",
				});
			}

			const isPrePinClinicToken = principal.authMode === "clinic_token";
			const scopedClinicChairs = clinicRow
				? await tx
						.select({ id: chairs.id, name: chairs.name })
						.from(chairs)
						.where(
							and(
								eq(chairs.organizationId, organizationId),
								eq(chairs.clinicId, clinicRow.id),
							),
						)
				: [];
			const scopedChairIds = scopedClinicChairs.map((row) => row.id);
			const scopedChairNameById = new Map(scopedClinicChairs.map((row) => [row.id, row.name]));

			const timezone = resolveClinicTimeZone(clinicRow?.timezone);
			const now = new Date();
			const dateYmd = getClinicTodayYmd(timezone, now);
			const { startUtc, endUtc } = getClinicDayBoundsUtc(dateYmd, timezone);

			const plannedGraceCutoff = new Date(now.getTime() - 30 * 60_000);
			const todayAppointments =
				scopedChairIds.length > 0
					? await tx
							.select({
								id: appointments.id,
								startsAt: appointments.startsAt,
								status: appointments.status,
								chairId: appointments.chairId,
								doctorUserId: appointments.doctorUserId,
								patientId: appointments.patientId,
							})
							.from(appointments)
							.where(
								and(
									eq(appointments.organizationId, organizationId),
									inArray(appointments.chairId, scopedChairIds),
									gte(appointments.startsAt, startUtc),
									lt(appointments.startsAt, endUtc),
									or(
										inArray(appointments.status, ["arrived", "in_treatment"]),
										and(
											inArray(appointments.status, ["planned", "confirmed"]),
											gte(appointments.endsAt, plannedGraceCutoff),
										),
									),
								),
							)
							.orderBy(
								sql`CASE ${appointments.status} WHEN 'arrived' THEN 0 WHEN 'in_treatment' THEN 1 WHEN 'confirmed' THEN 2 WHEN 'planned' THEN 3 ELSE 4 END`,
								asc(appointments.startsAt),
								asc(appointments.id),
							)
							.limit(12)
					: [];

			const doctorIds = [
				...new Set(
					todayAppointments
						.map((row) => row.doctorUserId)
						.filter((id): id is string => typeof id === "string" && id.length > 0),
				),
			];
			const patientIds = [
				...new Set(
					todayAppointments
						.map((row) => row.patientId)
						.filter((id): id is string => typeof id === "string" && id.length > 0),
				),
			];

			const doctorRows =
				doctorIds.length > 0
					? await tx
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
					: [];
			const doctorById = new Map(doctorRows.map((row) => [row.id, row]));

			// ФИО читается в памяти сервера исключительно для немедленного 152-ФЗ маскирования.
			const patientRows =
				patientIds.length > 0
					? await tx
							.select({
								id: patients.id,
								fullName: patients.fullName,
							})
							.from(patients)
							.where(
								and(
									eq(patients.organizationId, organizationId),
									inArray(patients.id, patientIds),
								),
							)
					: [];
			const patientNameById = new Map(patientRows.map((row) => [row.id, row.fullName]));

			const items: LoungeQueueItemDto[] = todayAppointments.slice(0, 6).map((appt, index) => {
				const chairName = appt.chairId ? scopedChairNameById.get(appt.chairId) : undefined;
				const doctor = appt.doctorUserId ? doctorById.get(appt.doctorUserId) : undefined;
				const rawPatientName = appt.patientId ? patientNameById.get(appt.patientId) : undefined;
				const cabinet = resolveLoungeCabinetMeta(chairName, index);

				let status: LoungeQueueStatus = "waiting";
				if (appt.status === "arrived") status = "calling";
				else if (appt.status === "in_treatment") status = "in_treatment";

				const scheduledTime = formatInClinicTz(appt.startsAt, timezone, "HH:mm");
				return {
					id: isPrePinClinicToken ? `slot-${index + 1}-${scheduledTime}` : appt.id,
					cabinetNumber: cabinet.cabinetNumber,
					cabinetName: cabinet.cabinetName,
					doctorName: formatLoungeDoctorDisplay(doctor?.fullName),
					doctorRole: formatLoungeDoctorRoleRu(doctor?.role),
					patientDisplay: maskLoungePatientName(rawPatientName),
					status,
					scheduledTime,
				};
			});

			const clinicName = clinicRow?.name?.trim() || orgRow?.name?.trim() || null;
			const clinicPhone = isPrePinClinicToken ? null : (clinicRow?.phone?.trim() || null);

			return {
				clinic: {
					name: clinicName,
					phone: clinicPhone,
					guestWifiSsid: null,
					timezone,
				},
				dateYmd,
				items,
			};
		},
	});
}
