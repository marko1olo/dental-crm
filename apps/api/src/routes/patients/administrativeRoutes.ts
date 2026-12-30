import {
	patientSchema,
	updatePatientAdministrativeProfileSchema,
} from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, sql } from "drizzle-orm";
import {
	defineTenantMutation,
	defineTenantQuery,
	type TenantMutationContext,
} from "../../core/routeFactories.js";
import { recordAuditWithMetaInTx } from "../../db/auditQuery.js";
import { patients } from "../../db/schema.js";
import {
	getPatientByIdFromDb,
	updatePatientAdministrativeProfileInDb,
} from "../../db/patientsQuery.js";
import {
	PATIENT_CLINIC_AUTH_OPTIONS,
	PATIENT_ID_UUID_PATTERN,
	hasIncompleteRepresentativeIdentity,
	normalizePatientNameForDuplicate,
	parsePatientPayload,
	patientAdministrativeValidationMessage,
	patientMissingRouteMessage,
	patientNotFoundMessage,
	patientRepresentativeValidationMessage,
	readPatientRouteParam,
	sendPatientNotFound,
	sendPatientRouteValidationError,
} from "./helpers.js";
import {
	type PatientArchiveRowLike,
	patientArchiveBodySchema,
	patientArchiveStatusBodySchema,
} from "./types.js";

/**
 * Оставляет из строк архива и черного списка клиники только те, что относятся к
 * указанному пациенту.
 *
 * БЫЛО: GET /api/patients/:patientId/archive-status отдавал строки ВСЕЙ клиники.
 * db/patientArchiveReasonsAndBlacklistsQuery.ts:7 принимает пациента под именем
 * `_patientId` и не использует его вовсе, а маршрут отправлял результат как есть.
 * Оба виджета карточки читают ответ как статус выбранного пациента:
 * components/patients/PatientArchiveAndBlacklistWidget.tsx:86 берёт
 * reasons[0].isBookingBlocked, а components/crm/PatientArchiveReasonsAndBlacklistsWidget.tsx:106
 * печатает каждую строку с ФИО и причиной. Достаточно одного человека в черном
 * списке, чтобы карточка КАЖДОГО пациента клиники показала «Запись на прием
 * заблокирована», предложила кнопку «Восстановить из черного списка» — и заодно
 * показала ФИО и причину блокировки посторонних людей. Это ровно тот же дефект,
 * что уже был исправлен ниже для communication-timelines.
 *
 * Связь по имени применяется ТОЛЬКО к строкам без patient_id. Строку с чужим
 * patient_id тезка не забирает: иначе снятие блокировки у однофамильца снимало
 * бы её у настоящего нарушителя.
 */
export function selectPatientArchiveRows<T extends PatientArchiveRowLike>(
	rows: readonly T[],
	patientId: string,
	patientFullName: string | null | undefined,
): T[] {
	const normalizedPatientName =
		normalizePatientNameForDuplicate(patientFullName);
	return rows.filter((row) => {
		if (row.patientId) return row.patientId === patientId;
		if (!normalizedPatientName) return false;
		return (
			normalizePatientNameForDuplicate(row.patientName) ===
			normalizedPatientName
		);
	});
}

/**
 * Запрещена ли пациенту запись по его строкам архива. Учитывается флаг
 * is_booking_blocked, а не сам факт наличия строки — так же, как в
 * db/patientArchiveReasonsAndBlacklistsQuery.ts:isPatientBookingBlocked,
 * который решает запрет при записи на приём. Иначе карточка утверждала бы одно,
 * а расписание делало другое.
 */
export function patientArchiveRowsBlockBooking(
	rows: readonly PatientArchiveRowLike[],
): boolean {
	return rows.some((row) => row.isBookingBlocked === true);
}

class PatientArchiveStatusSaveError extends Error {
	readonly kind: "block" | "unblock";
	constructor(kind: "block" | "unblock") {
		super(
			kind === "block"
				? "PATIENT_ARCHIVE_STATUS_NOT_SAVED_BLOCK"
				: "PATIENT_ARCHIVE_STATUS_NOT_SAVED_UNBLOCK",
		);
		this.name = "PatientArchiveStatusSaveError";
		this.kind = kind;
	}
}

export function registerPatientAdministrativeRoutes(app: FastifyInstance) {
	defineTenantMutation(app, {
		method: "PUT",
		path: "/api/patients/:patientId/administrative-profile",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: async (e, reply) => {
			reply.log.error(
				{ err: e },
				"[Patients] Ошибка обновления профиля пациента",
			);
			await reply.code(500).send({
				error: "PatientProfileUpdateFailed",
				message:
					"Не удалось сохранить профиль — изменения отменены. Повторите попытку.",
			});
			return true;
		},
		handler: async ({ organizationId: orgId, tx, req, reply }) => {
			const patientId = readPatientRouteParam(req.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId)) {
				return sendPatientRouteValidationError(reply);
			}
			const input = parsePatientPayload(
				updatePatientAdministrativeProfileSchema,
				req.body,
			);
			if (!input) {
				return reply.code(400).send({
					error: "PatientValidationError",
					message: patientAdministrativeValidationMessage,
				});
			}

			const sanitizeDigitsAndSpaces = (
				val?: string | null,
				maxLen: number = 80,
			) => {
				if (val === undefined) return undefined;
				if (val === null) return null;
				const cleaned = val.trim().replace(/[^\d\s\-.]/g, "");
				return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
			};

			if (input.snils !== undefined && input.snils !== null) {
				input.snils = sanitizeDigitsAndSpaces(input.snils, 20);
			}
			if (
				input.identityDocument !== undefined &&
				input.identityDocument !== null
			) {
				input.identityDocument = input.identityDocument.trim().slice(0, 240);
			}

			const existingPatient = await getPatientByIdFromDb(
				orgId,
				patientId,
				tx,
			);
			if (!existingPatient) return sendPatientNotFound(reply);
			const rawProfile = existingPatient.administrativeProfile;
			const existingProfile =
				typeof rawProfile === "object" && rawProfile !== null && !Array.isArray(rawProfile)
					? rawProfile
					: {};
			const mergedProfile = { ...existingProfile, ...input };

			if (hasIncompleteRepresentativeIdentity(mergedProfile)) {
				return reply.code(400).send({
					error: "PatientValidationError",
					message: patientRepresentativeValidationMessage,
				});
			}

			const isAnonProfile =
				mergedProfile.isAnonymous === true ||
				Boolean(existingPatient.fullName?.startsWith("UUID_ANON")) ||
				Boolean(existingPatient.fullName?.toLowerCase().includes("аноним"));
			const rawPolicy = Reflect.get(mergedProfile, "insurancePolicyNumber");
			const policyProfile =
				typeof rawPolicy === "string"
					? rawPolicy.trim()
					: "";
			if (isAnonProfile && policyProfile.length > 0) {
				return reply.code(422).send({
					error: "PatientValidationError",
					message:
						"Привязка полиса ОМС к анонимной карте не допускается. Для использования полиса ОМС требуется деанонимизация пациента с указанием паспортных данных и СНИЛС.",
				});
			}

			const patient = await updatePatientAdministrativeProfileInDb(
				orgId,
				patientId,
				mergedProfile,
				tx,
			);
			if (!patient) return sendPatientNotFound(reply);
			return patientSchema.parse(patient);
		},
	});

	// COMPETITOR FEATURE #20: пациенты::архив_причин_и_черный_список
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/:patientId/archive-status",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, tx, request, reply }) => {
			const patientId = readPatientRouteParam(request.params, "patientId");
			if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId)) {
				reply.code(400);
				return {
					error: "PatientRouteValidationError",
					message: patientMissingRouteMessage,
				};
			}

			try {
				const { getPatientArchiveReasonsAndBlacklistsFromDb } = await import(
					"../../db/patientArchiveReasonsAndBlacklistsQuery.js"
				);
				const patient = await getPatientByIdFromDb(orgId, patientId, tx);
				if (!patient) {
					reply.code(404);
					return {
						error: "PatientNotFound",
						message: patientNotFoundMessage,
					};
				}
				const clinicRows = await getPatientArchiveReasonsAndBlacklistsFromDb(
					orgId,
					patientId,
					tx,
				);
				return selectPatientArchiveRows(
					clinicRows,
					patientId,
					patient.fullName,
				);
			} catch (e: unknown) {
				request.log.error(
					{ err: e },
					"[Patients] Ошибка чтения архива и черного списка",
				);
				reply.code(500);
				return {
					error: "PatientArchiveStatusUnavailable",
					message:
						"Не удалось прочитать запрет записи по этой карте. Не считайте пациента разрешённым к записи: повторите чтение перед записью на приём.",
				};
			}
		},
	});

	const handleArchiveStatus = async ({
		principal,
		organizationId: orgId,
		tx,
		req,
		reply,
	}: TenantMutationContext) => {
		const patientId = readPatientRouteParam(req.params, "patientId");
		if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId)) {
			return sendPatientRouteValidationError(reply);
		}

		const parsedBody = patientArchiveStatusBodySchema.safeParse(
			req.body ?? {},
		);
		if (
			!parsedBody.success ||
			typeof parsedBody.data.isBlacklisted !== "boolean"
		) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					"Не указано действие: запретить пациенту запись на приём или снять запрет.",
			});
		}
		const requestedBlacklisted = parsedBody.data.isBlacklisted;

		const {
			getPatientArchiveReasonsAndBlacklistsFromDb,
			setPatientArchiveStatusInDb,
		} = await import("../../db/patientArchiveReasonsAndBlacklistsQuery.js");

		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${`${orgId}:patient_archive_status:${patientId}`}))`,
		);
		const [patient] = await tx
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
			.orderBy(asc(patients.id))
			.for("no key update")
			.limit(1);

		if (!patient) {
			return sendPatientNotFound(reply);
		}

		const rowsBefore = selectPatientArchiveRows(
			await getPatientArchiveReasonsAndBlacklistsFromDb(orgId, patientId, tx),
			patientId,
			patient.fullName,
		);
		const wasBlacklisted = patientArchiveRowsBlockBooking(rowsBefore);
		if (wasBlacklisted === requestedBlacklisted) {
			if (!requestedBlacklisted) {
				await tx
					.update(patients)
					.set({ status: "active", updatedAt: new Date() })
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)));
			}
			return reply
				.status(200)
				.send({ success: true, isBlacklisted: requestedBlacklisted });
		}

		await setPatientArchiveStatusInDb(
			orgId,
			patientId,
			requestedBlacklisted,
			patient.fullName,
			tx,
		);

		const rowsAfter = selectPatientArchiveRows(
			await getPatientArchiveReasonsAndBlacklistsFromDb(orgId, patientId, tx),
			patientId,
			patient.fullName,
		);
		if (patientArchiveRowsBlockBooking(rowsAfter) !== requestedBlacklisted) {
			throw new PatientArchiveStatusSaveError(
				requestedBlacklisted ? "block" : "unblock",
			);
		}

		await recordAuditWithMetaInTx(tx, orgId, {
			entityType: "patient",
			entityId: patientId,
			patientId,
			action: "patient_blacklist_update",
			actorUserId: principal?.userId ?? null,
			ipAddress: req.ip ?? null,
			reason: requestedBlacklisted
				? "Внесение пациента в чёрный список"
				: "Снятие запрета записи пациента",
			meta: {
				oldState: { isBlacklisted: wasBlacklisted },
				newState: { isBlacklisted: requestedBlacklisted },
			},
		});

		return reply
			.status(200)
			.send({ success: true, isBlacklisted: requestedBlacklisted });
	};

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/archive-status",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: async (e, reply) => {
			if (e instanceof PatientArchiveStatusSaveError) {
				await reply.code(500).send({
					error: "PatientArchiveStatusNotSaved",
					message:
						e.kind === "block"
							? "Запрет записи не сохранён в базе. Пациент по-прежнему доступен для записи на приём — повторите действие."
							: "Снятие запрета не сохранено в базе. Пациенту по-прежнему запрещена запись на приём — повторите действие.",
				});
				return true;
			}
			reply.log.error(
				{ err: e },
				"[Patients] Ошибка сохранения запрета записи",
			);
			await reply.code(500).send({
				error: "PatientArchiveStatusNotSaved",
				message:
					"Не удалось сохранить запрет записи — изменения отменены. Повторите попытку.",
			});
			return true;
		},
		handler: handleArchiveStatus,
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/archive",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		onHandlerError: async (e, reply) => {
			const {
				PatientArchiveBalanceUnverifiedError,
				PatientArchiveNotFoundError,
				PatientArchivePreconditionError,
			} = await import(
				"../../services/patients/PatientArchiveReasonService.js"
			);
			if (e instanceof PatientArchiveBalanceUnverifiedError) {
				await reply.code(409).send({
					error: e.code,
					message: e.message,
					canForceArchive: false,
				});
				return true;
			}
			if (e instanceof PatientArchivePreconditionError) {
				await reply.code(409).send({
					error: e.code,
					message: e.message,
					blockers: e.preconditions,
					canForceArchive: true,
				});
				return true;
			}
			if (e instanceof PatientArchiveNotFoundError) {
				await sendPatientNotFound(reply);
				return true;
			}
			reply.log.error({ err: e }, "[Patients] Ошибка при архивации пациента");
			await reply.code(500).send({
				error: "PatientArchiveError",
				message: "Не удалось архивировать пациента. Повторите попытку.",
			});
			return true;
		},
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
		if (!principal?.userId) {
			return reply.code(401).send({
				error: "StaffAuthRequired",
				message:
					"Требуется авторизация сотрудника клиники (staff token) для архивации пациента.",
			});
		}

		const staffRole = principal.role ?? null;
		const allowedArchiveRoles = new Set([
			"admin",
			"administrator",
			"owner",
			"chief_doctor",
			"chiefdoctor",
			"head_doctor",
		]);

		if (!staffRole || !allowedArchiveRoles.has(staffRole)) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "patients.archive",
				role: staffRole,
				message:
					"Архивация и внесение пациентов в черный список разрешены только администраторам или руководству клиники.",
			});
		}

		const patientId = readPatientRouteParam(req.params, "patientId");
		if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId)) {
			return sendPatientRouteValidationError(reply);
		}

		const parsedBody = patientArchiveBodySchema.safeParse(req.body ?? {});
		if (!parsedBody.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Проверьте правильность заполнения формы архивации.",
				issues: parsedBody.error.issues,
			});
		}
		const {
			archiveReason,
			reasonCode,
			isBlacklisted,
			blacklistReason,
			notes,
			forceArchive,
		} = parsedBody.data;

		const userId = principal.userId;

		const { PatientArchiveReasonService } = await import(
			"../../services/patients/PatientArchiveReasonService.js"
		);
		const [patientBefore] = await tx
			.select({ status: patients.status })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
			.limit(1);
		const result = await PatientArchiveReasonService.archivePatient(
			orgId,
			{
				patientId,
				reasonCode: reasonCode ?? undefined,
				archiveReason: archiveReason ?? undefined,
				isBlacklisted,
				blacklistReason: blacklistReason ?? undefined,
				notes: notes ?? undefined,
				forceArchive,
				actorUserId: userId ?? null,
				tx,
			},
		);
		await recordAuditWithMetaInTx(tx, orgId, {
			entityType: "patient",
			entityId: patientId,
			patientId,
			action: "patient_archive",
			actorUserId: userId ?? null,
			ipAddress: req.ip ?? null,
			reason: result.reasonName,
			meta: {
				oldState: patientBefore ? { status: patientBefore.status } : null,
				newState: {
					status: "archived",
					isBlacklisted: Boolean(isBlacklisted),
					isBookingBlocked: result.isBookingBlocked,
					reasonCode: reasonCode ?? "OTHER",
				},
			},
		});

		return reply.status(200).send({
			success: true,
			isBookingBlocked: result.isBookingBlocked,
			legalBasis: result.legalBasis,
			reasonName: result.reasonName,
			preconditions: result.preconditions,
		});
		},
	});

	/**
	 * GET /api/patients/archive-reasons
	 * Справочник нормативных причин списания в архив (чистый READ ONLY, без ПДн).
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/patients/archive-reasons",
		permission: "patients.read",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ organizationId: orgId, tx, reply }) => {
			const { PatientArchiveReasonService } = await import(
				"../../services/patients/PatientArchiveReasonService.js"
			);
			const reasons = await PatientArchiveReasonService.listReasonsReadOnly(orgId, tx);
			return reply.send({ success: true, reasons });
		},
	});

	/**
	 * POST /api/patients/:patientId/unarchive
	 * Восстановление пациента из архива (разархивация).
	 */
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/patients/:patientId/unarchive",
		permission: "patients.write",
		idempotency: "optional_header",
		authOptions: PATIENT_CLINIC_AUTH_OPTIONS,
		handler: async ({ principal, organizationId: orgId, tx, req, reply }) => {
		if (!principal?.userId) {
			return reply.code(401).send({
				error: "StaffAuthRequired",
				message:
					"Требуется авторизация сотрудника клиники (staff token) для разархивации пациента.",
			});
		}

		const staffRole = principal.role ?? null;
		const allowedArchiveRoles = new Set([
			"admin",
			"administrator",
			"owner",
			"chief_doctor",
			"chiefdoctor",
			"head_doctor",
			"doctor",
		]);

		if (!staffRole || !allowedArchiveRoles.has(staffRole)) {
			return reply.code(403).send({
				error: "PermissionDenied",
				permission: "patients.archive",
				role: staffRole,
				message:
					"Разархивация пациентов разрешена администраторам, врачам или руководству клиники.",
			});
		}

		const patientId = readPatientRouteParam(req.params, "patientId");
		if (!patientId || !PATIENT_ID_UUID_PATTERN.test(patientId)) {
			return sendPatientRouteValidationError(reply);
		}

		const { PatientArchiveReasonService } = await import(
			"../../services/patients/PatientArchiveReasonService.js"
		);
		const { getPatientArchiveReasonsAndBlacklistsFromDb } = await import(
			"../../db/patientArchiveReasonsAndBlacklistsQuery.js"
		);
		const [patientBefore] = await tx
			.select({ status: patients.status, fullName: patients.fullName })
			.from(patients)
			.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)))
			.limit(1);
		const prevBlocked = patientBefore
			? patientArchiveRowsBlockBooking(
					selectPatientArchiveRows(
						await getPatientArchiveReasonsAndBlacklistsFromDb(orgId, patientId, tx),
						patientId,
						patientBefore.fullName,
					),
				)
			: false;
		await PatientArchiveReasonService.unarchivePatient(orgId, patientId, tx);
		await recordAuditWithMetaInTx(tx, orgId, {
			entityType: "patient",
			entityId: patientId,
			patientId,
			action: "patient_unarchive",
			actorUserId: principal.userId ?? null,
			ipAddress: req.ip ?? null,
			reason: "Восстановление карты пациента из архива",
			meta: {
				oldState: patientBefore
					? { status: patientBefore.status, isBookingBlocked: prevBlocked }
					: null,
				newState: {
					status: "active",
					isBookingBlocked: false,
					isBlacklisted: false,
				},
			},
		});
		return reply.send({ success: true });
		},
	});
}
