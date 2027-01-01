import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { defineTenantMutation, defineTenantQuery } from "../../core/routeFactories.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import {
	createAppointmentInDb,
	getAppointmentByIdInDb,
	updateAppointmentInDb,
} from "../../db/appointmentsQuery.js";
import { useInMemory } from "../../db/appointmentsQueryModules/emergencyBookingCheck.js";
import {
	recordAuditEventInDb,
	recordAuditWithMetaInTx,
} from "../../db/auditQuery.js";
import {
	onTenantTxCommit,
	runDetachedInTenantCtx,
	withSavepoint,
	withTenantWriteCtx,
	type TenantDb,
} from "../../db/rls.js";
import { labOrders } from "../../db/schema/clinical/clinicalRulesModules/clinicalProtocolsTables.js";
import { getRequestIdentity } from "../../security/identity.js";
import { invalidateAppointmentReminders } from "../../services/communications/appointmentReminders.js";
import { enqueuePushSlotDelta } from "../../services/bookingHub/slotLeaseAndBookingService.js";
import { scheduleOnAppointmentSlotFreedInTx } from "../../services/revenue/gapFiller/onAppointmentSlotFreed.js";
import { reverseAbonementUsageOnVisitCancel } from "../../services/loyalty/abonementService.js";
import { syncRecallOnAppointmentCreated } from "../../services/patients/recallSyncService.js";
import { wsBroker } from "../../services/websocketBroker.js";
import {
	DEFAULT_CLINIC_TIME_ZONE,
	clinicTimeZone,
} from "../../services/reports/managerReports/timezone.js";
import { requireScheduleMutationContext } from "../scheduleAuthGuard.js";
import {
	DEFAULT_SCHEDULE_TIMEZONE,
	buildConflictContext,
	buildNextStageCreatePayload,
	isMissingOrDefaultChairId,
	normalizeAppointmentUpdateRawBody,
	resolveUpdateAuditAction,
} from "./appointmentsHelpers.js";
import {
	buildDashboardResponseAfterUpdate,
	fetchDashboardAfterNextStage,
	handleGetAppointments,
	handleGetAppointmentById,
	prepareCreateAppointmentRawBody,
	prepareUpdateAppointmentRawBody,
	sendDashboardResponseAfterCreate,
} from "./appointmentsQueryRoutes.js";
import { handleGetNextFreeSlots } from "./appointmentsNextFreeSlotsRoutes.js";
import {
	APPOINTMENT_ID_UUID_PATTERN,
	appointmentCreateValidationMessage,
	appointmentRejectionResponse,
	appointmentUpdateValidationMessage,
	createAppointmentSchema,
	parseSchedulePayload,
	sendAppointmentRejection,
	updateAppointmentSchema,
} from "./appointmentsSchemas.js";
import { classifyAppointmentRejection } from "../appointmentErrors.js";
import {
	applyAppointmentStatusTransitions,
	dispatchPatientArrivedIntercom,
	registerAppointmentStatusRoutes,
} from "./appointmentsStatusRoutes.js";
import {
	InvalidAppointmentStatusError,
	assertAppointmentStatusTransition,
	AppointmentStatusTransitionError,
} from "./appointmentStatusTransitions.js";

class AppointmentRouteOutcomeError extends Error {
	readonly statusCode: number;
	readonly payload: Record<string, unknown>;

	constructor(statusCode: number, payload: Record<string, unknown>) {
		super(typeof payload.message === "string" ? payload.message : "Appointment mutation rejected");
		this.name = "AppointmentRouteOutcomeError";
		this.statusCode = statusCode;
		this.payload = payload;
	}
}

interface AppointmentRejectionCtx {
	readonly operation: "create" | "update";
	readonly conflictContext: ReturnType<typeof buildConflictContext> | undefined;
}

const appointmentRejectionCtxByReply = new WeakMap<FastifyReply, AppointmentRejectionCtx>();

async function handleAppointmentMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	const rejectionCtx = appointmentRejectionCtxByReply.get(reply);
	appointmentRejectionCtxByReply.delete(reply);

	if (err instanceof AppointmentRouteOutcomeError) {
		await reply.code(err.statusCode).send(err.payload);
		return true;
	}
	if (err instanceof InvalidAppointmentStatusError) {
		await reply.code(400).send({
			code: "AppointmentStatusUnknown",
			message: `Неизвестный статус приёма: «${err.rawStatus}» не входит в перечень статусов расписания. Приём не изменён.`,
		});
		return true;
	}
	if (err instanceof AppointmentStatusTransitionError) {
		await reply.code(409).send({
			code: "AppointmentStatusTransitionForbidden",
			message: err.message,
			fromStatus: err.from,
			toStatus: err.to,
			...(err.reasonRequired ? { reasonRequired: true } : {}),
		});
		return true;
	}
	if (rejectionCtx) {
		const pgCode = getPgErrorCode(err);
		// Не маскируем системные PG-ошибки (23503/23505/22P02/...) под доменный 409;
		// только exclusion constraint 23P01 является конфликтом расписания.
		if (pgCode && pgCode !== "23P01") {
			return false;
		}
		if (classifyAppointmentRejection(err) === "mutation_rejected") {
			return false;
		}
		const rejection = await appointmentRejectionResponse(
			rejectionCtx.operation,
			err,
			rejectionCtx.conflictContext,
		);
		sendAppointmentRejection(reply, rejection);
		return true;
	}
	return false;
}

function schedulePostCommitRecallSync(
	request: FastifyRequest,
	orgId: string,
	appointment: {
		id: string;
		patientId: string | null;
		doctorUserId?: string | null | undefined;
		reason?: string | null | undefined;
	},
): void {
	onTenantTxCommit(() => {
		void runDetachedInTenantCtx(orgId, async () =>
			syncRecallOnAppointmentCreated(orgId, appointment),
		).catch((recallErr: unknown) => {
			request.log.warn(
				{ err: recallErr, appointmentId: appointment.id, orgId },
				"[appointments] Не удалось синхронизировать recall после создания приёма",
			);
		});
	});
}

async function checkLabOrderScheduleCollision(
	orgId: string,
	patientId: string | null | undefined,
	startsAtStr: string,
	allowOverride: boolean | undefined,
	log?: FastifyRequest["log"] | undefined,
	tx?: TenantDb,
): Promise<{
	hasCollision: boolean;
	conflictingOrder?: { id: string; dueDate: Date | null } | undefined;
}> {
	if (useInMemory() || !tx || !patientId || !startsAtStr || allowOverride) {
		return { hasCollision: false };
	}
	const startsAtDate = new Date(startsAtStr);
	if (Number.isNaN(startsAtDate.getTime())) {
		return { hasCollision: false };
	}

	try {
		const activeOrders = await withSavepoint(tx, async (spTx) =>
			spTx
				.select({
					id: labOrders.id,
					dueDate: labOrders.dueDate,
					status: labOrders.status,
				})
				.from(labOrders)
				.where(
					and(
						eq(labOrders.organizationId, orgId),
						eq(labOrders.patientId, patientId),
						notInArray(labOrders.status, [
							"ready_in_clinic",
							"received",
							"delivered",
							"completed",
							"cancelled",
							"installed",
						]),
					),
				),
		);

		const conflict = activeOrders.find((order) => {
			if (!order.dueDate) return false;
			return startsAtDate.getTime() < new Date(order.dueDate).getTime();
		});

		if (conflict && conflict.dueDate) {
			return { hasCollision: true, conflictingOrder: conflict };
		}
	} catch (_err) {
		const pgCode = getPgErrorCode(_err);
		if (pgCode === "42P01" || pgCode === "42703") {
			// Non-blocking only when schema object is missing in minimal environments
			log?.warn(
				{ err: _err, pgCode },
				"[appointments] Lab order schedule collision check skipped due to missing schema object",
			);
			return { hasCollision: false };
		}
		log?.warn(
			{ err: _err, pgCode },
			"[appointments] Lab order schedule collision check failed",
		);
		throw _err;
	}
	return { hasCollision: false };
}

export const createAppointmentHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) => {
	const context =
		externalCtx ??
		(await requireScheduleMutationContext(
			request,
			reply,
			"schedule appointment create",
		));
	if (!context) return reply;
	const orgId = context.organizationId;

	type CreateOutcome =
		| { kind: "validation_error" }
		| { kind: "no_active_chair" }
		| { kind: "lab_conflict"; dueIso: string | undefined; dueRu: string | undefined; orderId: string }
		| { kind: "created"; created: Awaited<ReturnType<typeof createAppointmentInDb>> };

	const runWrite = async (tx: TenantDb): Promise<CreateOutcome> => {
		const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_SCHEDULE_TIMEZONE;
		const rawBody = await prepareCreateAppointmentRawBody(
			orgId,
			request.body,
			tx,
			zone,
		);

		const input = parseSchedulePayload(
			createAppointmentSchema,
			rawBody ?? request.body,
		);
		if (!input) {
			if (
				rawBody &&
				(rawBody.patientId !== undefined || rawBody.startsAt !== undefined) &&
				isMissingOrDefaultChairId(rawBody.chairId)
			) {
				return { kind: "no_active_chair" as const };
			}
			return {
				kind: "validation_error" as const,
			};
		}
		if (
			rawBody &&
			isMissingOrDefaultChairId(input.chairId) &&
			isMissingOrDefaultChairId(rawBody.chairId)
		) {
			return { kind: "no_active_chair" as const };
		}

		const allowOverride = Boolean(
			input.allowLabCollisionOverride ||
				input.allowEmergencyOverride ||
				input.allowOverbooking,
		);
		const labCollisionCheck = await checkLabOrderScheduleCollision(
			orgId,
			input.patientId,
			input.startsAt,
			allowOverride,
			request.log,
			tx,
		);
		if (labCollisionCheck.hasCollision && labCollisionCheck.conflictingOrder) {
			const dueIso = labCollisionCheck.conflictingOrder.dueDate?.toISOString();
			const dueRu = labCollisionCheck.conflictingOrder.dueDate?.toLocaleDateString("ru-RU", {
				timeZone: zone,
			});
			return {
				kind: "lab_conflict" as const,
				dueIso,
				dueRu,
				orderId: labCollisionCheck.conflictingOrder.id,
			};
		}

		const identity = getRequestIdentity(request);
		const conflictContext =
			input && orgId ? buildConflictContext(orgId, input) : undefined;
		appointmentRejectionCtxByReply.set(reply, {
			operation: "create",
			conflictContext,
		});
		const created = await createAppointmentInDb(
			orgId,
			{
				...input,
				creatorUserId: identity.userId ?? null,
			},
			tx,
		);
		appointmentRejectionCtxByReply.delete(reply);

		try {
			await withSavepoint(tx, async (auditTx) => {
				await recordAuditEventInDb(
					orgId,
					{
						entityType: "appointment",
						entityId: created.id,
						action: "appointment_create",
						reason: input.reason ?? null,
						actorUserId: identity.userId ?? created.doctorUserId ?? null,
					},
					auditTx,
				);
			});
		} catch (auditErr) {
			request.log.warn(
				{ err: auditErr, appointmentId: created.id, orgId },
				"[appointments] Не удалось записать событие создания приёма в журнал аудита",
			);
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "APPOINTMENT_CREATED",
				payload: {
					appointmentId: created.id,
					patientId: created.patientId,
					doctorUserId: created.doctorUserId,
					chairId: created.chairId,
					startsAt: created.startsAt,
					endsAt: created.endsAt,
					status: created.status,
					treatmentPlanId: created.treatmentPlanId ?? undefined,
					stageId: created.stageId ?? undefined,
				},
			});
			void enqueuePushSlotDelta(orgId, {
				appointmentId: created.id,
				doctorUserId: created.doctorUserId ?? null,
				chairId: created.chairId ?? null,
				startsAt: created.startsAt,
				endsAt: created.endsAt,
				event: "booked",
			});
		});

		schedulePostCommitRecallSync(request, orgId, {
			id: created.id,
			patientId: created.patientId,
			doctorUserId: created.doctorUserId,
			reason: input.reason,
		});

		return { kind: "created" as const, created };
	};

	const txOutcome = externalCtx
		? await runWrite(externalCtx.tx)
		: await withTenantWriteCtx(orgId, runWrite);

	if (txOutcome.kind === "no_active_chair") {
		throw new AppointmentRouteOutcomeError(409, {
			code: "NoActiveChair",
			message: "В клинике не настроены активные кабинеты. Добавьте кабинет в настройках.",
		});
	}
	if (txOutcome.kind === "validation_error") {
		throw new AppointmentRouteOutcomeError(400, {
			code: "AppointmentValidationError",
			message: appointmentCreateValidationMessage,
		});
	}
	if (txOutcome.kind === "lab_conflict") {
		throw new AppointmentRouteOutcomeError(409, {
			code: "AppointmentLabOrderConflict",
			conflictType: "lab_order_not_ready",
			message: `Заказ-наряд ЗТЛ еще не готов: плановый срок сдачи ${txOutcome.dueRu}. Выберите время позже готовности или подтвердите приём с наложением.`,
			suggestedStartsAt: txOutcome.dueIso,
			orderId: txOutcome.orderId,
		});
	}

	return await sendDashboardResponseAfterCreate(
		request,
		reply,
		orgId,
		txOutcome.created.id,
		txOutcome.created,
		externalCtx?.tx,
	);
};

function readAppointmentIdFromParams(raw: unknown): string | undefined {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
	const appointmentId: unknown = Reflect.get(raw, "appointmentId");
	if (typeof appointmentId === "string" && appointmentId.length > 0) return appointmentId;
	const id: unknown = Reflect.get(raw, "id");
	return typeof id === "string" && id.length > 0 ? id : undefined;
}

export const updateAppointmentHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) => {
	const appointmentId = readAppointmentIdFromParams(request.params);
	if (!appointmentId || !APPOINTMENT_ID_UUID_PATTERN.test(appointmentId)) {
		return reply.code(400).send({
			code: "AppointmentValidationError",
			message: "Запись не выбрана.",
		});
	}
	if (
		!request.body ||
		typeof request.body !== "object" ||
		Array.isArray(request.body)
	) {
		return reply.code(400).send({
			code: "AppointmentValidationError",
			message: appointmentUpdateValidationMessage,
		});
	}
	const context =
		externalCtx ??
		(await requireScheduleMutationContext(
			request,
			reply,
			"schedule appointment update",
		));
	if (!context) return reply;
	const orgId = context.organizationId;

	type UpdateOutcome =
		| { kind: "validation_error" }
		| { kind: "not_found" }
		| { kind: "lab_conflict"; dueIso: string | undefined; dueRu: string | undefined; orderId: string }
		| { kind: "updated"; updatedAppt: Awaited<ReturnType<typeof updateAppointmentInDb>> };

	const runWrite = async (tx: TenantDb): Promise<UpdateOutcome> => {
		const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_SCHEDULE_TIMEZONE;
		const bodyVal: unknown = request.body;
		const isPlainBody =
			typeof bodyVal === "object" && bodyVal !== null && !Array.isArray(bodyVal);
		const rawCancelReasonVal: unknown = isPlainBody
			? Reflect.get(bodyVal, "cancelReason")
			: undefined;
		const rawCancelReason =
			typeof rawCancelReasonVal === "string" && rawCancelReasonVal.trim().length > 0
				? rawCancelReasonVal.trim()
				: null;
		let sanitisedBody: unknown = request.body;
		if (isPlainBody && Object.prototype.hasOwnProperty.call(bodyVal, "cancelReason")) {
			const copy: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(bodyVal)) {
				if (k !== "cancelReason") copy[k] = v;
			}
			sanitisedBody = copy;
		}
		const rawBody =
			(await prepareUpdateAppointmentRawBody(orgId, sanitisedBody, tx, zone)) ??
			normalizeAppointmentUpdateRawBody(sanitisedBody, zone);

		const input = parseSchedulePayload(
			updateAppointmentSchema,
			rawBody ?? sanitisedBody,
		);
		if (!input) {
			return { kind: "validation_error" as const };
		}

		const existingAppt = await getAppointmentByIdInDb(orgId, appointmentId, tx, {
			forUpdate: true,
		});
		if (!existingAppt) {
			return { kind: "not_found" as const };
		}
		const previousStatus = existingAppt.status;

		// Матрица переходов (досье R16, P0): без неё PATCH принимал любой
		// переход (completed → planned, cancelled → in_treatment) молча, а
		// неизвестный статус записи коэрсировался в "planned". Back-переход
		// разрешён только с явным reason — его же записывает аудит ниже.
		if (input.status && input.status !== previousStatus) {
			assertAppointmentStatusTransition(
				previousStatus,
				input.status,
				input.reason ?? rawCancelReason ?? null,
			);
		}

		if (input.startsAt) {
			const effectivePatientId = input.patientId ?? existingAppt.patientId;
			const allowOverride = Boolean(
				input.allowLabCollisionOverride ||
					input.allowEmergencyOverride ||
					input.allowOverbooking,
			);
			const labCollisionCheck = await checkLabOrderScheduleCollision(
				orgId,
				effectivePatientId,
				input.startsAt,
				allowOverride,
				request.log,
				tx,
			);
			if (labCollisionCheck.hasCollision && labCollisionCheck.conflictingOrder) {
				const dueIso = labCollisionCheck.conflictingOrder.dueDate?.toISOString();
				const dueRu = labCollisionCheck.conflictingOrder.dueDate?.toLocaleDateString("ru-RU", {
					timeZone: zone,
				});
				return {
					kind: "lab_conflict" as const,
					dueIso,
					dueRu,
					orderId: labCollisionCheck.conflictingOrder.id,
				};
			}
		}

		const conflictContext =
			input && orgId ? buildConflictContext(orgId, input) : undefined;
		const identity = getRequestIdentity(request);
		appointmentRejectionCtxByReply.set(reply, {
			operation: "update",
			conflictContext,
		});
		const updatedAppt = await updateAppointmentInDb(
			orgId,
			appointmentId,
			{
				...input,
				actorUserId: identity.userId ?? null,
			},
			tx,
		);
		appointmentRejectionCtxByReply.delete(reply);

		await applyAppointmentStatusTransitions(
			tx,
			request,
			orgId,
			appointmentId,
			input.status,
			previousStatus,
		);
		const reasonStr =
			"reason" in input && typeof input.reason === "string"
				? input.reason
				: rawCancelReason;

		try {
			const auditAction = resolveUpdateAuditAction(input);
			const doctorUserIdStr =
				"doctorUserId" in input && typeof input.doctorUserId === "string"
					? input.doctorUserId
					: null;
			await recordAuditWithMetaInTx(tx, orgId, {
				entityType: "appointment",
				entityId: appointmentId,
				action: auditAction,
				reason: reasonStr,
				actorUserId: identity.userId ?? doctorUserIdStr,
				patientId: updatedAppt?.patientId ?? existingAppt.patientId ?? null,
				ipAddress: request.ip ?? null,
				meta: {
					oldState: {
						startsAt:
							existingAppt.startsAt instanceof Date
								? existingAppt.startsAt.toISOString()
								: existingAppt.startsAt ?? null,
						endsAt:
							existingAppt.endsAt instanceof Date
								? existingAppt.endsAt.toISOString()
								: existingAppt.endsAt ?? null,
						doctorUserId: existingAppt.doctorUserId ?? null,
						chairId: existingAppt.chairId ?? null,
						status: existingAppt.status,
					},
					newState: updatedAppt
						? {
								startsAt: updatedAppt.startsAt ?? null,
								endsAt: updatedAppt.endsAt ?? null,
								doctorUserId: updatedAppt.doctorUserId ?? null,
								chairId: updatedAppt.chairId ?? null,
								status: updatedAppt.status,
							}
						: null,
				},
			});
		} catch (auditErr) {
			request.log.warn(
				{ err: auditErr, appointmentId, orgId },
				"[appointments] Не удалось записать событие обновления приёма в журнал аудита",
			);
		}

		// Realtime Schedule Bar: при прибытии пациента ("arrived") шлем сигнал в #ресепшен и #интерком-ассистенты
		// только при ПЕРВИЧНОМ переходе в статус arrived, исключая спам-шторм интеркома
		if (input.status === "arrived" && previousStatus !== "arrived") {
			try {
				await withSavepoint(tx, async (spTx) => {
					await dispatchPatientArrivedIntercom(
						spTx,
						request,
						orgId,
						appointmentId,
						updatedAppt,
						identity,
					);
				});
			} catch (intercomErr: unknown) {
				request.log.warn(
					{ err: intercomErr, appointmentId, orgId },
					"[appointments] Не удалось разослать интерком-сигнал о прибытии пациента",
				);
			}
		}

		const reminderInvalidationReason =
			reasonStr?.trim() ||
			(input.status === "cancelled" ? "Приём отменён" : "Приём изменён");

		try {
			await withSavepoint(tx, async (spTx) => {
				await invalidateAppointmentReminders(
					orgId,
					appointmentId,
					reminderInvalidationReason,
					spTx,
				);
			});
		} catch (error: unknown) {
			request.log.error(
				{ err: error },
				"Не удалось снять устаревшие напоминания о приёме",
			);
		}

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(orgId, {
				type: "APPOINTMENT_UPDATED",
				payload: {
					appointmentId,
					...(input.status ? { status: input.status } : {}),
				},
			});
			if (updatedAppt) {
				const deltaEvent =
					input.status === "cancelled" || input.status === "no_show"
						? "cancelled"
						: "rescheduled";
				void enqueuePushSlotDelta(orgId, {
					appointmentId,
					doctorUserId: updatedAppt.doctorUserId ?? null,
					chairId: updatedAppt.chairId ?? null,
					startsAt: updatedAppt.startsAt,
					endsAt: updatedAppt.endsAt,
					event: deltaEvent,
				});
			}
		});

		if (
			(input.status === "cancelled" || input.status === "no_show") &&
			previousStatus !== input.status
		) {
			scheduleOnAppointmentSlotFreedInTx({
				organizationId: orgId,
				appointmentId,
				previousStatus,
				nextStatus: input.status,
				source: "crm_mutation",
			});
			await reverseAbonementUsageOnVisitCancel(tx, orgId, {
				appointmentId,
				reason: `appointment_${input.status}`,
			});
		}

		return { kind: "updated" as const, updatedAppt };
	};

	const txOutcome = externalCtx
		? await runWrite(externalCtx.tx)
		: await withTenantWriteCtx(orgId, runWrite);

	if (txOutcome.kind === "validation_error") {
		throw new AppointmentRouteOutcomeError(400, {
			code: "AppointmentValidationError",
			message: appointmentUpdateValidationMessage,
		});
	}
	if (txOutcome.kind === "not_found") {
		throw new AppointmentRouteOutcomeError(404, {
			code: "AppointmentNotFound",
			message: "Запись расписания не найдена.",
		});
	}
	if (txOutcome.kind === "lab_conflict") {
		throw new AppointmentRouteOutcomeError(409, {
			code: "AppointmentLabOrderConflict",
			conflictType: "lab_order_not_ready",
			message: `Заказ-наряд ЗТЛ еще не готов: плановый срок сдачи ${txOutcome.dueRu}. Выберите время позже готовности или подтвердите приём с наложением.`,
			suggestedStartsAt: txOutcome.dueIso,
			orderId: txOutcome.orderId,
		});
	}

	return await buildDashboardResponseAfterUpdate(
		request,
		orgId,
		appointmentId,
		txOutcome.updatedAppt,
		externalCtx?.tx,
	);
};

export const createNextStageAppointmentHandler = async (
	request: FastifyRequest,
	reply: FastifyReply,
	externalCtx?: { organizationId: string; tx: TenantDb },
) => {
	const context =
		externalCtx ??
		(await requireScheduleMutationContext(
			request,
			reply,
			"schedule appointment create next-stage",
		));
	if (!context) return reply;
	const orgId = context.organizationId;

	type NextStageOutcome =
		| { kind: "missing_parent_id" }
		| { kind: "parent_not_found" }
		| { kind: "no_active_chair" }
		| { kind: "validation_error" }
		| { kind: "lab_conflict"; dueIso: string | undefined; dueRu: string | undefined; orderId: string }
		| { kind: "created"; created: Awaited<ReturnType<typeof createAppointmentInDb>> };

	const runWrite = async (tx: TenantDb): Promise<NextStageOutcome> => {
		const appointmentId = readAppointmentIdFromParams(request.params);
		if (!appointmentId || !APPOINTMENT_ID_UUID_PATTERN.test(appointmentId)) {
			return { kind: "missing_parent_id" as const };
		}

		const parent = await getAppointmentByIdInDb(orgId, appointmentId, tx, {
			forUpdate: true,
		});
		if (!parent) {
			return { kind: "parent_not_found" as const };
		}

		const zone = (await clinicTimeZone(orgId, tx)) || DEFAULT_SCHEDULE_TIMEZONE;
		const rawBody: Record<string, unknown> = {};
		if (request.body && typeof request.body === "object" && !Array.isArray(request.body)) {
			for (const [k, v] of Object.entries(request.body)) {
				rawBody[k] = v;
			}
		}

		const mergedNextStageRaw = buildNextStageCreatePayload(parent, rawBody, zone);
		const preparedRawBody = await prepareCreateAppointmentRawBody(
			orgId,
			mergedNextStageRaw,
			tx,
			zone,
		);

		const input = parseSchedulePayload(
			createAppointmentSchema,
			preparedRawBody ?? mergedNextStageRaw,
		);
		if (!input) {
			if (preparedRawBody && isMissingOrDefaultChairId(preparedRawBody.chairId)) {
				return { kind: "no_active_chair" as const };
			}
			return { kind: "validation_error" as const };
		}
		if (
			preparedRawBody &&
			isMissingOrDefaultChairId(input.chairId) &&
			isMissingOrDefaultChairId(preparedRawBody.chairId)
		) {
			return { kind: "no_active_chair" as const };
		}

		const allowOverride = Boolean(
			input.allowLabCollisionOverride ||
				input.allowEmergencyOverride ||
				input.allowOverbooking,
		);
		const labCollisionCheck = await checkLabOrderScheduleCollision(
			orgId,
			input.patientId,
			input.startsAt,
			allowOverride,
			request.log,
			tx,
		);
		if (labCollisionCheck.hasCollision && labCollisionCheck.conflictingOrder) {
			const dueIso = labCollisionCheck.conflictingOrder.dueDate?.toISOString();
			const dueRu = labCollisionCheck.conflictingOrder.dueDate?.toLocaleDateString("ru-RU", {
				timeZone: zone,
			});
			return {
				kind: "lab_conflict" as const,
				dueIso,
				dueRu,
				orderId: labCollisionCheck.conflictingOrder.id,
			};
		}

		const identity = getRequestIdentity(request);
		const conflictContext = buildConflictContext(orgId, input);
		appointmentRejectionCtxByReply.set(reply, {
			operation: "create",
			conflictContext,
		});
		const created = await createAppointmentInDb(
			orgId,
			{
				...input,
				creatorUserId: identity.userId ?? null,
			},
			tx,
		);
		appointmentRejectionCtxByReply.delete(reply);

		try {
			await withSavepoint(tx, async (auditTx) => {
				await recordAuditEventInDb(
					orgId,
					{
						entityType: "appointment",
						entityId: created.id,
						action: "appointment_create_next_stage",
						reason: input.reason ?? null,
						actorUserId: identity.userId ?? created.doctorUserId ?? null,
					},
					auditTx,
				);
			});
		} catch (auditErr) {
			request.log.warn(
				{ err: auditErr, appointmentId: created.id, orgId },
				"[appointments] Не удалось записать событие создания след. этапа в журнал аудита",
			);
		}

		onTenantTxCommit(() => {
			const startsAtIso =
				created.startsAt instanceof Date
					? created.startsAt.toISOString()
					: String(created.startsAt);
			const endsAtIso =
				created.endsAt instanceof Date
					? created.endsAt.toISOString()
					: String(created.endsAt);
			wsBroker.broadcastToOrganization(orgId, {
				type: "APPOINTMENT_CREATED",
				payload: {
					appointmentId: created.id,
					patientId: created.patientId,
					doctorUserId: created.doctorUserId,
					chairId: created.chairId,
					startsAt: created.startsAt,
					endsAt: created.endsAt,
					status: created.status,
					parentAppointmentId: created.parentAppointmentId,
					stageIndex: created.stageIndex,
					clinicalStage: created.clinicalStage,
					treatmentPlanId: created.treatmentPlanId ?? undefined,
					stageId: created.stageId ?? undefined,
				},
			});
			void enqueuePushSlotDelta(orgId, {
				appointmentId: created.id,
				doctorUserId: created.doctorUserId ?? null,
				chairId: created.chairId ?? null,
				startsAt: startsAtIso,
				endsAt: endsAtIso,
				event: "booked",
			}).catch((deltaErr: unknown) => {
				request.log.warn(
					{ err: deltaErr, appointmentId: created.id, orgId },
					"[appointments] Не удалось поставить дельту слота для следующего этапа приёма",
				);
			});
		});

		schedulePostCommitRecallSync(request, orgId, {
			id: created.id,
			patientId: created.patientId,
			doctorUserId: created.doctorUserId,
			reason: input.reason,
		});

		return { kind: "created" as const, created };
	};

	const txOutcome = externalCtx
		? await runWrite(externalCtx.tx)
		: await withTenantWriteCtx(orgId, runWrite);

	if (txOutcome.kind === "missing_parent_id") {
		throw new AppointmentRouteOutcomeError(400, {
			code: "AppointmentValidationError",
			message: "Не указан ID родительского приёма",
		});
	}
	if (txOutcome.kind === "parent_not_found") {
		throw new AppointmentRouteOutcomeError(404, {
			code: "AppointmentNotFound",
			message: "Родительский приём не найден",
		});
	}
	if (txOutcome.kind === "no_active_chair") {
		throw new AppointmentRouteOutcomeError(409, {
			code: "NoActiveChair",
			message: "В клинике не настроены активные кабинеты. Добавьте кабинет в настройках.",
		});
	}
	if (txOutcome.kind === "validation_error") {
		throw new AppointmentRouteOutcomeError(400, {
			code: "AppointmentValidationError",
			message: appointmentCreateValidationMessage,
		});
	}
	if (txOutcome.kind === "lab_conflict") {
		throw new AppointmentRouteOutcomeError(409, {
			code: "AppointmentLabOrderConflict",
			conflictType: "lab_order_not_ready",
			message: `Заказ-наряд ЗТЛ еще не готов: плановый срок сдачи ${txOutcome.dueRu}. Выберите время позже готовности или подтвердите приём с наложением.`,
			suggestedStartsAt: txOutcome.dueIso,
			orderId: txOutcome.orderId,
		});
	}

	const dashboard = await fetchDashboardAfterNextStage(
		request,
		orgId,
		txOutcome.created.id,
		externalCtx?.tx,
	);

	return reply.code(201).send({
		success: true,
		appointment: txOutcome.created,
		dashboard: dashboard ?? undefined,
	});
};

export async function registerAppointmentsRoutes(app: FastifyInstance) {
	const authOptions = {
		requireStaffToken: true,
		distinguishExpiredClinicToken: true,
	} as const;

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/appointments",
		permission: "schedule.read",
		authOptions,
		handler: async ({ principal, organizationId, tx, request, reply }) =>
			handleGetAppointments(request, reply, { organizationId, tx, principal }),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/appointments/next-free-slots",
		permission: "schedule.read",
		authOptions,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetNextFreeSlots(request, reply, organizationId, tx),
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/appointments/:appointmentId",
		permission: "schedule.read",
		authOptions,
		handler: async ({ organizationId, tx, request, reply }) =>
			handleGetAppointmentById(request, reply, { organizationId, tx }),
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/appointments",
		permission: "schedule.write",
		authOptions,
		idempotency: "required_header",
		onHandlerError: handleAppointmentMutationError,
		handler: async ({ organizationId, tx, request, reply }) =>
			createAppointmentHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "POST",
		path: "/api/appointments/:appointmentId/next-stage",
		permission: "schedule.write",
		authOptions,
		idempotency: "required_header",
		onHandlerError: handleAppointmentMutationError,
		handler: async ({ organizationId, tx, request, reply }) =>
			createNextStageAppointmentHandler(request, reply, { organizationId, tx }),
	});
	defineTenantMutation(app, {
		method: "PATCH",
		path: "/api/appointments/:appointmentId",
		permission: "schedule.write",
		authOptions,
		idempotency: "required_header",
		onHandlerError: handleAppointmentMutationError,
		handler: async ({ organizationId, tx, request, reply }) =>
			updateAppointmentHandler(request, reply, { organizationId, tx }),
	});

	registerAppointmentStatusRoutes(
		app,
		updateAppointmentHandler,
		handleAppointmentMutationError,
	);
}
