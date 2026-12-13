/**
 * aggregatorSlotCoordinator.ts — Единый координатор слотов и броней агрегаторов (W50 / H-24).
 *
 * Инварианты:
 * - Нулевые двойные записи: атомарный захват через executeBookingTransaction + 409 SLOT_TAKEN
 * - Детерминированный расчёт окон строго в IANA таймзоне клиники (без toISOString().slice(0, 10))
 * - Zero-PHI в публичных слотах (0 ФИО/телефонов/диагнозов пациентов)
 * - TX-split на всех внешних вызовах: короткая Write TX -> внешний HTTP (AbortController <= 10s) -> короткая Write TX
 */

import {
	computePayloadHash,
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	shiftCalendarDay,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import {
	formatInClinicTz,
	getClinicDayBoundsUtc,
	getClinicTodayYmd,
} from "@dental/shared/time/clinicTime";
import { and, asc, eq, gt, ilike, lt, ne, notInArray, or, sql } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { isReservationMatchingChair } from "../../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { onTenantTxCommit, withSavepoint, type TenantDb } from "../../../db/rls.js";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	crmLeadStageHistory,
	crmLeads,
	externalBookingLinks,
	externalScheduleActionLogs,
	idempotencyKeys,
	medflexDoctorMappings,
	organizations,
	patients,
	scheduleSlotLeases,
	scheduleTimeReservations,
	serviceCatalogItems,
	users,
} from "../../../db/schema.js";
import { safeLogError } from "../../../observability/logger.js";
import { clinicTimeZone as loadClinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { executeBookingTransaction } from "../../publicBooking/bookingMutationService.js";
import { DENTAL_SPECIALTIES_RU, isInternalTechnicalPosition } from "../prodoctorov/index.js";
import {
	aggregatorSettingKey,
	computeExpectedCommissionBigInt,
	loadAggregatorConfigInTx,
	mapAggregatorToBookingChannelCode,
	resolveClinicPrimaryIdInTx,
} from "./aggregatorConfigService.js";
import { getAggregatorAdapter } from "./aggregatorRegistry.js";
import { isPlainRecord } from "./aggregatorTransport.js";
import {
	AGGREGATOR_DISPLAY_NAMES_RU,
	type AggregatorChannel,
	type AggregatorNormalizedWebhookEvent,
	type AggregatorOutboundResult,
	type AggregatorPublicDoctorSlots,
	type AggregatorPublicSlotItem,
	type AggregatorPublicSlotsResult,
	type AggregatorResolvedConfig,
	type AggregatorServiceDeps,
	type AggregatorSlotsQuery,
	type AggregatorStatusSyncBody,
	type AggregatorTxRunner,
	type SlotClickedBody,
} from "./aggregatorTypes.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FREED_STATUSES = ["cancelled", "no_show"] as const;

function escapeLikePattern(raw: string): string {
	return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function defaultFallbackTimeZoneForChannel(channel: AggregatorChannel): string {
	if (channel === "idoctor_kz") return "Asia/Almaty";
	if (channel === "one_zero_three_by") return "Europe/Minsk";
	return "Europe/Samara";
}

function toBigIntKopecks(price: number | bigint | null | undefined, base: number | bigint | null | undefined): bigint {
	const p = typeof price === "bigint" ? price : BigInt(Math.trunc(price ?? 0));
	if (p > 0n) return p;
	const b = typeof base === "bigint" ? base : BigInt(Math.trunc(base ?? 0));
	return b > 0n ? b : 0n;
}

function extractWorkingWindowForDay(
	workingHours: unknown,
	clinicSchedule: unknown,
	isoWeekday: number,
): { readonly enabled: boolean; readonly startMin: number; readonly endMin: number } {
	// 1. Проверка расписания конкретного врача (users.workingHours)
	if (Array.isArray(workingHours) && workingHours.length > 0) {
		for (const rawItem of workingHours) {
			if (!isPlainRecord(rawItem)) continue;
			if (Number(rawItem.weekday) !== isoWeekday) continue;
			const enabled = Boolean(rawItem.enabled);
			if (!enabled) return { enabled: false, startMin: 0, endMin: 0 };
			const startStr = typeof rawItem.start === "string" ? rawItem.start : "09:00";
			const endStr = typeof rawItem.end === "string" ? rawItem.end : "20:00";
			const [sh = 9, sm = 0] = startStr.split(":").map(Number);
			const [eh = 20, em = 0] = endStr.split(":").map(Number);
			if (Number.isFinite(sh) && Number.isFinite(sm) && Number.isFinite(eh) && Number.isFinite(em)) {
				const startMin = sh * 60 + sm;
				const endMin = eh * 60 + em;
				return { enabled: endMin > startMin, startMin, endMin };
			}
		}
	}

	// 2. График клиники из organizations.clinicSchedule
	if (isPlainRecord(clinicSchedule)) {
		const weekdayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
		const jsDay = isoWeekday === 7 ? 0 : isoWeekday;
		const key = weekdayNames[jsDay];
		const dayObj = key && isPlainRecord(clinicSchedule[key]) ? clinicSchedule[key] : null;
		if (dayObj) {
			if (dayObj.isWorking === false) {
				return { enabled: false, startMin: 0, endMin: 0 };
			}
			const sStr = typeof dayObj.startsAt === "string" ? dayObj.startsAt : "09:00";
			const eStr = typeof dayObj.endsAt === "string" ? dayObj.endsAt : "20:00";
			const [sh = 9, sm = 0] = sStr.split(":").map(Number);
			const [eh = 20, em = 0] = eStr.split(":").map(Number);
			if (Number.isFinite(sh) && Number.isFinite(sm) && Number.isFinite(eh) && Number.isFinite(em)) {
				return { enabled: eh * 60 + em > sh * 60 + sm, startMin: sh * 60 + sm, endMin: eh * 60 + em };
			}
		}
	}

	if (isoWeekday === 6) return { enabled: true, startMin: 10 * 60, endMin: 18 * 60 };
	if (isoWeekday === 7) return { enabled: true, startMin: 10 * 60, endMin: 16 * 60 };
	return { enabled: true, startMin: 9 * 60, endMin: 20 * 60 };
}

function eventIdempKey(
	channel: AggregatorChannel,
	externalBookingId: string,
	eventType: string,
): string {
	return `aggregator-evt:${channel}:${externalBookingId}:${eventType}`;
}

export async function calculatePublicSlotsForAggregatorInTx(
	tx: TenantDb,
	params: {
		readonly organizationId: string;
		readonly channel: AggregatorChannel;
		readonly query: AggregatorSlotsQuery;
		readonly now?: Date | undefined;
	},
): Promise<AggregatorPublicSlotsResult> {
	const { organizationId, channel, query } = params;
	const now = params.now ?? new Date();

	const [{ clinicId, timezone: clinicRowTz }, rawClinicTz, orgRow] = await Promise.all([
		resolveClinicPrimaryIdInTx(tx, organizationId),
		loadClinicTimeZone(organizationId, tx),
		tx
			.select({ clinicSchedule: organizations.clinicSchedule })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1)
			.then((rows) => rows[0] ?? null),
	]);

	const tz = resolveValidIanaTimeZone(
		rawClinicTz ?? clinicRowTz,
		defaultFallbackTimeZoneForChannel(channel),
	);

	const todayYmd = getClinicTodayYmd(tz, now);
	const effectiveStartYmd = query.startDate ?? todayYmd;
	const maxEndYmd = shiftCalendarDay(effectiveStartYmd, 30);
	const defaultEndYmd = shiftCalendarDay(effectiveStartYmd, 7);
	let effectiveEndYmd = query.endDate ?? defaultEndYmd;
	if (effectiveEndYmd > maxEndYmd) effectiveEndYmd = maxEndYmd;
	if (effectiveEndYmd < effectiveStartYmd) effectiveEndYmd = effectiveStartYmd;

	// Резолюция врача (только role="doctor" без утечки администраторов/пациентов)
	let resolvedDoctorId: string | undefined;
	let requestedDoctorNotFound = false;
	if (query.doctorId) {
		const [mapped] = await tx
			.select({ staffId: medflexDoctorMappings.staffId })
			.from(medflexDoctorMappings)
			.where(
				and(
					eq(medflexDoctorMappings.organizationId, organizationId),
					eq(medflexDoctorMappings.externalDoctorId, query.doctorId),
					eq(medflexDoctorMappings.isSyncEnabled, true),
				),
			)
			.limit(1);
		if (mapped) {
			resolvedDoctorId = mapped.staffId;
		} else if (UUID_RE.test(query.doctorId)) {
			resolvedDoctorId = query.doctorId;
		} else {
			requestedDoctorNotFound = true;
		}
	}

	const doctorConditions = [
		eq(users.organizationId, organizationId),
		eq(users.isActive, true),
		eq(users.role, "doctor"),
	];
	if (resolvedDoctorId) {
		doctorConditions.push(eq(users.id, resolvedDoctorId));
	}

	const activeDoctors = requestedDoctorNotFound
		? []
		: await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					specialties: users.specialties,
					workingHours: users.workingHours,
				})
				.from(users)
				.where(and(...doctorConditions))
				.orderBy(asc(users.id))
				.limit(100);

	const startBounds = getClinicDayBoundsUtc(effectiveStartYmd, tz);
	const endBounds = getClinicDayBoundsUtc(effectiveEndYmd, tz);

	const [activeChairs, busyAppts, activeLeases, reservations, catalogItems] = await Promise.all([
		tx
			.select({ id: chairs.id, name: chairs.name })
			.from(chairs)
			.where(and(eq(chairs.organizationId, organizationId), eq(chairs.isActive, true)))
			.orderBy(asc(chairs.id))
			.limit(100),
		tx
			.select({
				doctorUserId: appointments.doctorUserId,
				chairId: appointments.chairId,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					notInArray(appointments.status, [...FREED_STATUSES]),
					lt(appointments.startsAt, endBounds.endUtc),
					gt(appointments.endsAt, startBounds.startUtc),
				),
			)
			.limit(2000),
		tx
			.select({
				doctorUserId: scheduleSlotLeases.doctorUserId,
				chairId: scheduleSlotLeases.chairId,
				startsAt: scheduleSlotLeases.startsAt,
				endsAt: scheduleSlotLeases.endsAt,
			})
			.from(scheduleSlotLeases)
			.where(
				and(
					eq(scheduleSlotLeases.organizationId, organizationId),
					gt(scheduleSlotLeases.expiresAt, now),
					lt(scheduleSlotLeases.startsAt, endBounds.endUtc),
					gt(scheduleSlotLeases.endsAt, startBounds.startUtc),
				),
			)
			.limit(500),
		tx
			.select({
				chairName: scheduleTimeReservations.chairName,
				startTime: scheduleTimeReservations.startTime,
				endTime: scheduleTimeReservations.endTime,
			})
			.from(scheduleTimeReservations)
			.where(
				and(
					eq(scheduleTimeReservations.organizationId, organizationId),
					eq(scheduleTimeReservations.bookingLocked, true),
				),
			)
			.limit(500),
		tx
			.select({
				title: serviceCatalogItems.title,
				category: serviceCatalogItems.category,
				specialty: serviceCatalogItems.specialty,
				priceKopecks: serviceCatalogItems.priceKopecks,
				basePriceKopecks: serviceCatalogItems.basePriceKopecks,
				code: serviceCatalogItems.code,
			})
			.from(serviceCatalogItems)
			.where(
				and(
					eq(serviceCatalogItems.organizationId, organizationId),
					eq(serviceCatalogItems.isActive, true),
				),
			)
			.orderBy(asc(serviceCatalogItems.id))
			.limit(200),
	]);

	const clinicalServices = catalogItems.filter(
		(s) => !isInternalTechnicalPosition(s) && toBigIntKopecks(s.priceKopecks, s.basePriceKopecks) > 0n,
	);
	const defaultConsultation =
		clinicalServices.find((s) => s.category === "consultation") ?? clinicalServices[0] ?? null;

	const durationMinutes = query.durationMinutes;
	const durationMs = durationMinutes * 60_000;
	const minFutureMs = now.getTime() + 15 * 60_000;

	const doctorsOut: AggregatorPublicDoctorSlots[] = [];
	let totalAvailableSlots = 0;

	for (const doctor of activeDoctors) {
		const rawSpecs = Array.isArray(doctor.specialties)
			? doctor.specialties.filter((s): s is string => typeof s === "string")
			: [];
		const specCode = rawSpecs[0] ?? "universal";
		const specialtyRu = DENTAL_SPECIALTIES_RU[specCode] ?? "Врач-стоматолог";

		const matchedService =
			clinicalServices.find(
				(s) => s.category === "consultation" && s.specialty === specCode,
			) ?? defaultConsultation;

		const servicePriceKopecks = matchedService
			? toBigIntKopecks(matchedService.priceKopecks, matchedService.basePriceKopecks).toString()
			: "0";
		const serviceTitle = matchedService?.title ?? "Первичная консультация стоматолога";

		const slots: AggregatorPublicSlotItem[] = [];
		let dayKey = effectiveStartYmd;

		for (let dayGuard = 0; dayGuard <= 31 && dayKey <= effectiveEndYmd; dayGuard += 1) {
			const middayUtc = wallClockToUtcInTimeZone(dayKey, 12, 0, tz);
			const weekdayJs = middayUtc
				? new Date(middayUtc.getTime()).getUTCDay()
				: new Date(`${dayKey}T12:00:00Z`).getUTCDay();
			const isoWeekday = weekdayJs === 0 ? 7 : weekdayJs;

			const window = extractWorkingWindowForDay(
				doctor.workingHours,
				orgRow?.clinicSchedule,
				isoWeekday,
			);

			if (window.enabled && window.endMin - window.startMin >= durationMinutes) {
				for (
					let slotMin = window.startMin;
					slotMin + durationMinutes <= window.endMin;
					slotMin += durationMinutes
				) {
					const hour = Math.floor(slotMin / 60);
					const minute = slotMin % 60;
					const slotStart = wallClockToUtcInTimeZone(dayKey, hour, minute, tz);
					if (!slotStart) continue;
					const slotEnd = new Date(slotStart.getTime() + durationMs);

					if (slotStart.getTime() <= minFutureMs) continue;

					const docBusy =
						busyAppts.some(
							(a) =>
								a.doctorUserId === doctor.id &&
								a.startsAt < slotEnd &&
								a.endsAt > slotStart,
						) ||
						activeLeases.some(
							(l) =>
								l.doctorUserId === doctor.id &&
								l.startsAt < slotEnd &&
								l.endsAt > slotStart,
						);
					if (docBusy) continue;

					let chairFree = true;
					if (activeChairs.length > 0) {
						chairFree = activeChairs.some((ch) => {
							const chairApptBusy = busyAppts.some(
								(a) => a.chairId === ch.id && a.startsAt < slotEnd && a.endsAt > slotStart,
							);
							if (chairApptBusy) return false;

							const chairLeaseBusy = activeLeases.some(
								(l) => l.chairId === ch.id && l.startsAt < slotEnd && l.endsAt > slotStart,
							);
							if (chairLeaseBusy) return false;

							const chairReserved = reservations.some((r) => {
								if (!isReservationMatchingChair(r.chairName, ch.name)) return false;
								const rStart = Date.parse(r.startTime);
								const rEnd = Date.parse(r.endTime);
								return Number.isFinite(rStart) && Number.isFinite(rEnd)
									? rStart < slotEnd.getTime() && rEnd > slotStart.getTime()
									: false;
							});
							return !chairReserved;
						});
					}

					if (!chairFree) continue;

					slots.push({
						startsAt: slotStart.toISOString(),
						endsAt: slotEnd.toISOString(),
						startsAtClinicLocal: formatInClinicTz(slotStart, tz, "ISO_LOCAL"),
						endsAtClinicLocal: formatInClinicTz(slotEnd, tz, "ISO_LOCAL"),
						durationMinutes,
						clinicTimeZone: tz,
					});
				}
			}

			dayKey = shiftCalendarDay(dayKey, 1);
		}

		totalAvailableSlots += slots.length;
		doctorsOut.push({
			clinicId,
			doctorId: doctor.id,
			doctorName: doctor.fullName,
			specialty: specialtyRu,
			servicePriceKopecks,
			serviceTitle,
			clinicTimeZone: tz,
			availableSlotsCount: slots.length,
			slots,
		});
	}

	return {
		success: true,
		channel,
		clinicId,
		clinicTimeZone: tz,
		startDate: effectiveStartYmd,
		endDate: effectiveEndYmd,
		totalAvailableSlots,
		doctors: doctorsOut,
	};
}

async function resolveDoctorForWebhookInTx(
	tx: TenantDb,
	organizationId: string,
	rawDoctorId: string | undefined,
): Promise<{ ok: true; doctorId: string } | { ok: false; statusCode: number; error: string; message: string }> {
	if (rawDoctorId) {
		const [mapping] = await tx
			.select({ staffId: medflexDoctorMappings.staffId })
			.from(medflexDoctorMappings)
			.where(
				and(
					eq(medflexDoctorMappings.organizationId, organizationId),
					eq(medflexDoctorMappings.externalDoctorId, rawDoctorId),
					eq(medflexDoctorMappings.isSyncEnabled, true),
				),
			)
			.limit(1);
		if (mapping) {
			return { ok: true, doctorId: mapping.staffId };
		}

		if (UUID_RE.test(rawDoctorId)) {
			const [doc] = await tx
				.select({ id: users.id })
				.from(users)
				.where(
					and(
						eq(users.organizationId, organizationId),
						eq(users.id, rawDoctorId),
						eq(users.isActive, true),
					),
				)
				.limit(1);
			if (doc) {
				return { ok: true, doctorId: doc.id };
			}
		}

		return {
			ok: false,
			statusCode: 404,
			error: "DoctorNotFound",
			message: `Врач с идентификатором '${rawDoctorId}' не найден в клинике.`,
		};
	}

	// Соло-врач без явного doctorId допустим строго если в клинике ровно 1 активный врач
	const doctors = await tx
		.select({ id: users.id })
		.from(users)
		.where(
			and(
				eq(users.organizationId, organizationId),
				eq(users.isActive, true),
				eq(users.role, "doctor"),
			),
		)
		.orderBy(asc(users.id))
		.limit(2);

	if (doctors.length === 1 && doctors[0]) {
		return { ok: true, doctorId: doctors[0].id };
	}

	return {
		ok: false,
		statusCode: 400,
		error: "MissingDoctorId",
		message: "В запросе на бронирование необходимо указать doctorId.",
	};
}

export async function handleAggregatorWebhookInTx(
	tx: TenantDb,
	req: FastifyRequest,
	params: {
		readonly organizationId: string;
		readonly event: AggregatorNormalizedWebhookEvent;
		readonly config: AggregatorResolvedConfig;
	},
): Promise<{ readonly statusCode: number; readonly body: Record<string, unknown> }> {
	const { organizationId, event, config } = params;

	if (!event.externalBookingId) {
		return {
			statusCode: 400,
			body: {
				error: "MissingExternalBookingId",
				message: "Вебхук должен содержать externalBookingId или bookingId.",
			},
		};
	}

	// 1. Дедупликация по idempotency_keys
	const evtKey = eventIdempKey(event.channel, event.externalBookingId, event.eventType);
	const [existingIdemp] = await tx
		.select({
			status: idempotencyKeys.status,
			responseCode: idempotencyKeys.responseCode,
			responseBody: idempotencyKeys.responseBody,
		})
		.from(idempotencyKeys)
		.where(
			and(
				eq(idempotencyKeys.clinicId, organizationId),
				eq(idempotencyKeys.key, evtKey),
			),
		)
		.limit(1);

	if (existingIdemp && existingIdemp.status === "completed") {
		return {
			statusCode: 200,
			body: {
				...(isPlainRecord(existingIdemp.responseBody) ? existingIdemp.responseBody : {}),
				success: true,
				duplicate: true,
				acquisitionChannel: event.acquisitionChannel,
			},
		};
	}

	// 2. Событие slot_clicked (обязательно для Яндекс Карт с апреля 2025 г.)
	if (event.eventType === "slot_clicked") {
		const payload: Record<string, unknown> = {
			success: true,
			channel: event.channel,
			eventType: "slot_clicked",
			externalBookingId: event.externalBookingId,
			clickId: event.clickId ?? event.externalBookingId,
			acquisitionChannel: event.acquisitionChannel,
			yandexBusinessPaidContract: Boolean(
				event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
			),
			occurredAtIso: new Date().toISOString(),
		};

		await tx.insert(externalScheduleActionLogs).values({
			organizationId,
			externalProvider: event.channel,
			actionType: "slot_clicked",
			patientName: "Zero-PHI",
			appointmentSlot: event.startsAtIso ?? new Date().toISOString(),
			status: "success",
		});

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: evtKey,
				status: "completed",
				payloadHash: computePayloadHash({
					channel: event.channel,
					externalBookingId: event.externalBookingId,
					eventType: "slot_clicked",
				}),
				responseCode: 200,
				responseBody: payload,
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			});

		return { statusCode: 200, body: payload };
	}

	// 3. Обработка отмены / неявки / визита / подтверждения по externalBookingId
	if (
		event.eventType === "canceled" ||
		event.eventType === "no_show" ||
		event.eventType === "visited" ||
		event.eventType === "confirmed"
	) {
		const escapedRef = escapeLikePattern(`${event.channel}:${event.externalBookingId}`);
		const [targetAppt] = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				status: appointments.status,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					ilike(appointments.comment, `%[${escapedRef}]%`),
				),
			)
			.limit(1);

		if (!targetAppt) {
			return {
				statusCode: 200,
				body: {
					success: true,
					ignored: true,
					channel: event.channel,
					eventType: event.eventType,
					externalBookingId: event.externalBookingId,
					message: "Связанная запись для обновления статуса не найдена.",
				},
			};
		}

		const dbStatus =
			event.eventType === "canceled"
				? "cancelled"
				: event.eventType === "no_show"
					? "no_show"
					: event.eventType === "visited"
						? "completed"
						: "confirmed";

		await tx
			.update(appointments)
			.set({
				status: dbStatus,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(appointments.id, targetAppt.id),
					eq(appointments.organizationId, organizationId),
				),
			);

		const mappedChannel = mapAggregatorToBookingChannelCode(event.channel);
		if (mappedChannel) {
			await withSavepoint(tx, async (spTx) => {
				await spTx
					.update(externalBookingLinks)
					.set({
						lastSyncedStatus: event.eventType,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(externalBookingLinks.organizationId, organizationId),
							eq(externalBookingLinks.channelCode, mappedChannel),
							eq(externalBookingLinks.externalBookingId, event.externalBookingId),
						),
					);
			});
		}

		const expectedComm = computeExpectedCommissionBigInt(
			config,
			event.servicePriceKopecks ?? 0n,
		);
		const savedComm =
			event.eventType === "canceled" || event.eventType === "no_show"
				? expectedComm
				: 0n;

		const responsePayload: Record<string, unknown> = {
			success: true,
			channel: event.channel,
			eventType: event.eventType,
			externalBookingId: event.externalBookingId,
			appointmentId: targetAppt.id,
			appointmentStatus: dbStatus,
			acquisitionChannel: event.acquisitionChannel,
			yandexBusinessPaidContract: Boolean(
				event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
			),
			commissionWaived:
				event.eventType === "canceled" || event.eventType === "no_show",
			commissionSavedKopecks: savedComm.toString(),
		};

		await tx.insert(externalScheduleActionLogs).values({
			organizationId,
			externalProvider: event.channel,
			actionType: event.eventType,
			patientName: event.patientName,
			appointmentSlot: `${targetAppt.startsAt.toISOString()} - ${targetAppt.endsAt.toISOString()}`,
			status: "success",
		});

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: evtKey,
				status: "completed",
				payloadHash: computePayloadHash(responsePayload),
				responseCode: 200,
				responseBody: responsePayload,
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			});

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, {
				type: dbStatus === "cancelled" ? "APPOINTMENT_CANCELLED" : "APPOINTMENT_UPDATED",
				payload: {
					appointmentId: targetAppt.id,
					status: dbStatus,
					channel: event.channel,
				},
			});
		});

		return { statusCode: 200, body: responsePayload };
	}

	// 4. Сценарий создания бронирования (`booked`)
	if (!event.patientPhone) {
		return {
			statusCode: 400,
			body: {
				error: "MissingPatientPhone",
				message: "Для создания записи агрегатором требуется телефон пациента.",
			},
		};
	}

	if (!event.startsAtIso) {
		return {
			statusCode: 400,
			body: {
				error: "MissingStartsAt",
				message: "Не указано время начала приёма (startsAt).",
			},
		};
	}

	const startsAt = new Date(event.startsAtIso);
	if (Number.isNaN(startsAt.getTime())) {
		return {
			statusCode: 400,
			body: {
				error: "InvalidStartsAt",
				message: "Некорректный формат времени начала приёма (startsAt).",
			},
		};
	}

	const endsAt = event.endsAtIso
		? new Date(event.endsAtIso)
		: new Date(startsAt.getTime() + event.durationMinutes * 60_000);
	if (Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
		return {
			statusCode: 400,
			body: {
				error: "InvalidEndsAt",
				message: "Время окончания приёма должно быть позже времени начала.",
			},
		};
	}

	const doctorRes = await resolveDoctorForWebhookInTx(
		tx,
		organizationId,
		event.doctorId,
	);
	if (!doctorRes.ok) {
		return {
			statusCode: doctorRes.statusCode,
			body: {
				error: doctorRes.error,
				message: doctorRes.message,
			},
		};
	}

	// Проверка повторного вебхука по маркеру в комментариях appointments
	const bookingMarker = `[${event.channel}:${event.externalBookingId}]`;
	const escapedMarker = escapeLikePattern(bookingMarker);
	const [existingByMarker] = await tx
		.select({
			id: appointments.id,
			patientId: appointments.patientId,
			doctorUserId: appointments.doctorUserId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				ilike(appointments.comment, `%${escapedMarker}%`),
			),
		)
		.limit(1);

	if (existingByMarker) {
		return {
			statusCode: 200,
			body: {
				success: true,
				duplicate: true,
				channel: event.channel,
				acquisitionChannel: event.acquisitionChannel,
				appointmentId: existingByMarker.id,
				patientId: existingByMarker.patientId,
				doctorId: existingByMarker.doctorUserId,
				startsAt: existingByMarker.startsAt.toISOString(),
				endsAt: existingByMarker.endsAt.toISOString(),
			},
		};
	}

	const bookingComment = [
		bookingMarker,
		event.reason ?? `Запись через ${AGGREGATOR_DISPLAY_NAMES_RU[event.channel]}`,
		event.comment ?? "",
	]
		.filter(Boolean)
		.join(" ");

	// 5. Атомарное бронирование через канонический executeBookingTransaction
	// (Chair -> Doctor -> Patient advisory + row FOR UPDATE locks ORDER BY id ASC)
	const bookingResult = await executeBookingTransaction(tx, {
		organizationId,
		doctorId: doctorRes.doctorId,
		startDate: startsAt,
		endDate: endsAt,
		patientName: event.patientName,
		patientPhone: event.patientPhone,
		comment: bookingComment,
		source: event.acquisitionChannel,
		utmSource: event.utmSource,
		...(event.utmCampaign ? { utmCampaign: event.utmCampaign } : {}),
		...(event.utmMedium ? { utmMedium: event.utmMedium } : {}),
		status: config.autoConfirmBookings ? "confirmed" : "planned",
		idempotencyKey: `${event.channel}:${event.externalBookingId}`,
	});

	if (bookingResult.conflict) {
		return {
			statusCode: 409,
			body: {
				error: "SLOT_TAKEN",
				message: "Выбранное время уже занято другой записью (защита от двойной записи).",
			},
		};
	}

	if (bookingResult.blocked) {
		return {
			statusCode: bookingResult.status,
			body: {
				error: bookingResult.error,
				message: bookingResult.message,
			},
		};
	}

	const createdAppointment = bookingResult.appointment;
	const resolvedPatientId = bookingResult.patientId;

	// Защита от ложного срабатывания double-click guard для разных externalBookingId
	if (!(createdAppointment.comment ?? "").includes(bookingMarker)) {
		return {
			statusCode: 409,
			body: {
				error: "SLOT_TAKEN",
				message: "Выбранное время уже занято другой записью.",
			},
		};
	}

	// Фиксация acquisitionChannel на записи и карточке пациента
	await tx
		.update(appointments)
		.set({
			attributionReason: `acquisitionChannel=${event.acquisitionChannel}`,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(appointments.id, createdAppointment.id),
				eq(appointments.organizationId, organizationId),
			),
		);

	if (resolvedPatientId) {
		const [patRow] = await tx
			.select({ administrativeProfile: patients.administrativeProfile })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, resolvedPatientId),
				),
			)
			.limit(1);
		const prevProfile = isPlainRecord(patRow?.administrativeProfile)
			? patRow.administrativeProfile
			: {};
		await tx
			.update(patients)
			.set({
				administrativeProfile: {
					...prevProfile,
					leadSource: event.acquisitionChannel,
					advertisingSource:
						event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract
							? `${event.acquisitionChannel}:paid_contract`
							: event.acquisitionChannel,
					utmSource: event.utmSource,
					...(event.utmCampaign ? { utmCampaign: event.utmCampaign } : {}),
					...(event.utmMedium ? { utmMedium: event.utmMedium } : {}),
				},
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, resolvedPatientId),
				),
			);
	}

	const expectedCommission = computeExpectedCommissionBigInt(
		config,
		event.servicePriceKopecks ?? 0n,
	);

	// Связь в external_booking_links для поддерживаемых enum CHECK значений
	const mappedChannel = mapAggregatorToBookingChannelCode(event.channel);
	if (mappedChannel) {
		await withSavepoint(tx, async (spTx) => {
			await spTx
				.insert(externalBookingLinks)
				.values({
					organizationId,
					channelCode: mappedChannel,
					externalBookingId: event.externalBookingId,
					appointmentId: createdAppointment.id,
					attributedCommissionKopecks: Number(expectedCommission),
					lastSyncedStatus: "booked",
				})
				.onConflictDoNothing({
					target: [
						externalBookingLinks.organizationId,
						externalBookingLinks.channelCode,
						externalBookingLinks.externalBookingId,
					],
				});
		});
	}

	// Автосоздание CRM-лида внутри savepoint
	try {
		await withSavepoint(tx, async (spTx) => {
			const now = new Date();
			const [createdLead] = await spTx
				.insert(crmLeads)
				.values({
					organizationId,
					name: event.patientName,
					patientName: event.patientName,
					phone: event.patientPhone,
					source: event.acquisitionChannel,
					status: "consult_booked",
					notes: `Агрегатор ${AGGREGATOR_DISPLAY_NAMES_RU[event.channel]} (ID: ${event.externalBookingId})`,
					assignedDoctorId: doctorRes.doctorId,
					priority: "high",
					stageEnteredAt: now,
				})
				.returning({ id: crmLeads.id });

			if (createdLead) {
				await spTx.insert(crmLeadStageHistory).values({
					organizationId,
					leadId: createdLead.id,
					fromStage: null,
					toStage: "consult_booked",
					changedByUserId: null,
					durationSeconds: 0,
					createdAt: now,
				});
			}
		});
	} catch (leadErr: unknown) {
		req.log.warn(
			{ err: safeLogError(leadErr), organizationId, channel: event.channel },
			"Failed to create CRM lead from aggregator booking",
		);
	}

	await tx.insert(externalScheduleActionLogs).values({
		organizationId,
		externalProvider: event.channel,
		actionType: "booked",
		patientName: event.patientName,
		appointmentSlot: `${startsAt.toISOString()} - ${endsAt.toISOString()}`,
		status: "success",
	});

	const paidContract = Boolean(
		event.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract,
	);
	const responsePayload: Record<string, unknown> = {
		success: true,
		channel: event.channel,
		eventType: "booked",
		externalBookingId: event.externalBookingId,
		appointmentId: createdAppointment.id,
		patientId: resolvedPatientId ?? null,
		doctorId: doctorRes.doctorId,
		startsAt: startsAt.toISOString(),
		endsAt: endsAt.toISOString(),
		acquisitionChannel: event.acquisitionChannel,
		yandexBusinessPaidContract: paidContract,
		expectedCommissionKopecks: expectedCommission.toString(),
	};

	await tx
		.insert(idempotencyKeys)
		.values({
			clinicId: organizationId,
			key: evtKey,
			status: "completed",
			payloadHash: computePayloadHash(responsePayload),
			responseCode: 201,
			responseBody: responsePayload,
		})
		.onConflictDoNothing({
			target: [idempotencyKeys.clinicId, idempotencyKeys.key],
		});

	onTenantTxCommit(() => {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "APPOINTMENT_CREATED",
			payload: {
				appointmentId: createdAppointment.id,
				patientId: resolvedPatientId ?? null,
				doctorUserId: doctorRes.doctorId,
				startsAt: startsAt.toISOString(),
				endsAt: endsAt.toISOString(),
				channel: event.acquisitionChannel,
			},
		});
	});

	return { statusCode: 201, body: responsePayload };
}

export async function recordSlotClickedWithTxSplit(
	txRunner: AggregatorTxRunner,
	params: {
		readonly organizationId: string;
		readonly body: SlotClickedBody;
	},
	deps: AggregatorServiceDeps = {},
): Promise<{
	readonly recorded: true;
	readonly duplicate: boolean;
	readonly channel: AggregatorChannel;
	readonly clickId: string;
	readonly yandexBusinessPaidContract: boolean;
	readonly outboundResult: AggregatorOutboundResult | null;
}> {
	const { organizationId, body } = params;
	const evtKey = eventIdempKey(body.channel, body.clickId, "slot_clicked");

	// TX 1: короткая Write TX для идемпотентной записи факта нажатия
	const txState = await txRunner.runWriteTx(async (tx) => {
		const config = await loadAggregatorConfigInTx(tx, organizationId, body.channel, true);
		const paidContract =
			body.yandexBusinessPaidContract ?? config.yandexBusinessPaidContract;

		const [existing] = await tx
			.select({ status: idempotencyKeys.status })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, organizationId),
					eq(idempotencyKeys.key, evtKey),
				),
			)
			.limit(1);

		if (existing && existing.status === "completed") {
			return { duplicate: true, paidContract, config };
		}

		const storedPayload: Record<string, unknown> = {
			channel: body.channel,
			eventType: "slot_clicked",
			clickId: body.clickId,
			externalBookingId: body.clickId,
			doctorId: body.doctorId ?? null,
			serviceId: body.serviceId ?? null,
			slotStartsAt: body.slotStartsAt,
			acquisitionChannel: body.channel,
			yandexBusinessPaidContract: paidContract,
			occurredAtIso: new Date().toISOString(),
		};

		await tx.insert(externalScheduleActionLogs).values({
			organizationId,
			externalProvider: body.channel,
			actionType: "slot_clicked",
			patientName: "Zero-PHI",
			appointmentSlot: body.slotStartsAt,
			status: "success",
		});

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: evtKey,
				status: "completed",
				payloadHash: computePayloadHash(storedPayload),
				responseCode: 200,
				responseBody: storedPayload,
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			});

		return { duplicate: false, paidContract, config };
	});

	// Внешний HTTP-вызов строго ПОСЛЕ закрытия PG TX
	let outboundResult: AggregatorOutboundResult | null = null;
	const adapter = getAggregatorAdapter(body.channel);
	if (!txState.duplicate && adapter.pushClickEvent) {
		outboundResult = await adapter.pushClickEvent(
			{
				organizationId,
				clickId: body.clickId,
				doctorId: body.doctorId,
				serviceId: body.serviceId,
				slotStartsAt: body.slotStartsAt,
				yandexBusinessPaidContract: txState.paidContract,
				config: txState.config,
			},
			{
				...deps.transport,
				allowTestLoopback:
					deps.transport?.allowTestLoopback ??
					txState.config.allowTestLoopback ??
					false,
			},
		);
	}

	return {
		recorded: true,
		duplicate: txState.duplicate,
		channel: body.channel,
		clickId: body.clickId,
		yandexBusinessPaidContract: txState.paidContract,
		outboundResult,
	};
}

export async function syncAppointmentStatusWithTxSplit(
	txRunner: AggregatorTxRunner,
	params: {
		readonly organizationId: string;
		readonly channel: AggregatorChannel;
		readonly body: AggregatorStatusSyncBody;
	},
	deps: AggregatorServiceDeps = {},
): Promise<{
	readonly ok: boolean;
	readonly statusCode: number;
	readonly channel: AggregatorChannel;
	readonly externalBookingId: string;
	readonly appointmentId: string;
	readonly status: AggregatorStatusSyncBody["status"];
	readonly commissionWaived: boolean;
	readonly commissionSavedKopecks: string;
	readonly outboundResult: AggregatorOutboundResult;
}> {
	const { organizationId, channel, body } = params;

	// TX 1: короткая Write TX — обновление статуса в БД и снятие конфига до HTTP-вызова
	const preSync = await txRunner.runWriteTx(async (tx) => {
		const [config, rawClinicTz, clinicPrimary] = await Promise.all([
			loadAggregatorConfigInTx(tx, organizationId, channel, true),
			loadClinicTimeZone(organizationId, tx),
			resolveClinicPrimaryIdInTx(tx, organizationId),
		]);

		const tz = resolveValidIanaTimeZone(
			rawClinicTz ?? clinicPrimary.timezone,
			defaultFallbackTimeZoneForChannel(channel),
		);

		const escapedRef = escapeLikePattern(`${channel}:${body.externalBookingId}`);
		const apptMatchCondition = body.appointmentId
			? eq(appointments.id, body.appointmentId)
			: ilike(appointments.comment, `%[${escapedRef}]%`);

		const [targetAppt] = await tx
			.select({
				id: appointments.id,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					apptMatchCondition,
				),
			)
			.limit(1);

		if (!targetAppt) {
			return { found: false as const };
		}

		const dbStatus =
			body.status === "visited"
				? "completed"
				: body.status === "canceled"
					? "cancelled"
					: body.status === "no_show"
						? "no_show"
						: "confirmed";

		await tx
			.update(appointments)
			.set({
				status: dbStatus,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(appointments.id, targetAppt.id),
					eq(appointments.organizationId, organizationId),
				),
			);

		const mappedChannel = mapAggregatorToBookingChannelCode(channel);
		if (mappedChannel) {
			await withSavepoint(tx, async (spTx) => {
				await spTx
					.update(externalBookingLinks)
					.set({
						lastSyncedStatus: body.status,
						updatedAt: new Date(),
					})
					.where(
						and(
							eq(externalBookingLinks.organizationId, organizationId),
							eq(externalBookingLinks.channelCode, mappedChannel),
							eq(externalBookingLinks.externalBookingId, body.externalBookingId),
						),
					);
			});
		}

		const expectedCommission = computeExpectedCommissionBigInt(config, 0n);
		const savedCommission =
			body.status === "canceled" || body.status === "no_show"
				? expectedCommission
				: 0n;

		const evtKey = eventIdempKey(channel, body.externalBookingId, body.status);
		const storedBody: Record<string, unknown> = {
			channel,
			eventType: body.status,
			externalBookingId: body.externalBookingId,
			appointmentId: targetAppt.id,
			acquisitionChannel: channel,
			yandexBusinessPaidContract: config.yandexBusinessPaidContract,
			commissionSavedKopecks: savedCommission.toString(),
			occurredAtIso: new Date().toISOString(),
		};

		await tx.insert(externalScheduleActionLogs).values({
			organizationId,
			externalProvider: channel,
			actionType: body.status,
			patientName: "StatusSync",
			appointmentSlot: `${targetAppt.startsAt.toISOString()} - ${targetAppt.endsAt.toISOString()}`,
			status: "pending",
		});

		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: evtKey,
				status: "completed",
				payloadHash: computePayloadHash(storedBody),
				responseCode: 200,
				responseBody: storedBody,
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			});

		return {
			found: true as const,
			appointmentId: targetAppt.id,
			config,
			tz,
			commissionSavedKopecks: savedCommission.toString(),
		};
	});

	if (!preSync.found) {
		return {
			ok: false,
			statusCode: 404,
			channel,
			externalBookingId: body.externalBookingId,
			appointmentId: body.appointmentId ?? "",
			status: body.status,
			commissionWaived: false,
			commissionSavedKopecks: "0",
			outboundResult: {
				ok: false,
				statusCode: 404,
				latencyMs: 0,
				errorCode: "APPOINTMENT_NOT_FOUND",
				humanMessageRu: "Связанная запись агрегатора не найдена.",
			},
		};
	}

	// Внешний HTTP-вызов строго ВНЕ PG-транзакции (TX-split)
	const adapter = getAggregatorAdapter(channel);
	const mergedTransport = {
		...deps.transport,
		allowTestLoopback:
			body.allowTestLoopback ??
			deps.transport?.allowTestLoopback ??
			preSync.config.allowTestLoopback ??
			false,
	};

	const outboundResult = await adapter.syncBookingStatus(
		{
			organizationId,
			channel,
			externalBookingId: body.externalBookingId,
			appointmentId: preSync.appointmentId,
			status: body.status,
			reason: body.reason,
			yandexBusinessPaidContract: preSync.config.yandexBusinessPaidContract,
			clinicTimeZone: preSync.tz,
			occurredAtIso: new Date().toISOString(),
			config: preSync.config,
		},
		mergedTransport,
	);

	// TX 2: короткая Write TX — фиксация итога обратной синхронизации
	await txRunner.runWriteTx(async (tx) => {
		const now = new Date();
		const syncMetaKey = `${aggregatorSettingKey(channel)}.last_status_sync`;
		await tx
			.insert(clinicSettingsV2)
			.values({
				organizationId,
				scopeType: "org",
				scopeId: organizationId,
				settingKey: syncMetaKey,
				valueJson: {
					externalBookingId: body.externalBookingId,
					status: body.status,
					ok: outboundResult.ok,
					statusCode: outboundResult.statusCode,
					syncedAtIso: now.toISOString(),
				},
				valueVersion: 1,
				createdAt: now,
				updatedAt: now,
			})
			.onConflictDoUpdate({
				target: [
					clinicSettingsV2.organizationId,
					clinicSettingsV2.scopeType,
					clinicSettingsV2.scopeId,
					clinicSettingsV2.settingKey,
				],
				set: {
					valueJson: {
						externalBookingId: body.externalBookingId,
						status: body.status,
						ok: outboundResult.ok,
						statusCode: outboundResult.statusCode,
						syncedAtIso: now.toISOString(),
					},
					updatedAt: now,
				},
			});
	});

	return {
		ok: outboundResult.ok,
		statusCode: outboundResult.ok ? 200 : 502,
		channel,
		externalBookingId: body.externalBookingId,
		appointmentId: preSync.appointmentId,
		status: body.status,
		commissionWaived:
			body.status === "canceled" || body.status === "no_show",
		commissionSavedKopecks: preSync.commissionSavedKopecks,
		outboundResult,
	};
}

export function formatBookingChannelLabel(channel: AggregatorChannel): string {
	return AGGREGATOR_DISPLAY_NAMES_RU[channel];
}
