import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Appointment } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { createAppointmentInDb } from "../../../db/appointmentsQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	chairs,
	clinics,
	idempotencyKeys,
	organizations,
	patients,
	users,
} from "../../../db/schema.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { omnichannelBotEngine } from "../../../services/bots/OmnichannelBotEngine.js";
import { formatBotChannelLabel } from "../../../services/bots/channelLabels.js";
import type { BotChannel } from "../../../services/bots/types.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../../publicBooking/slotAvailabilityEngine.js";

export interface HandleBookAppointmentResult {
	ok: boolean;
	statusCode?: number | undefined;
	error?: string | undefined;
	message?: string | undefined;
	appointmentId?: string | undefined;
	confirmationSent?: boolean | undefined;
	confirmationError?: string | undefined;
	replayed?: boolean | undefined;
}

function readCachedBookResult(raw: unknown): HandleBookAppointmentResult | null {
	if (!isPlainRecord(raw)) return null;
	if (typeof raw.ok !== "boolean") return null;
	return {
		ok: raw.ok,
		...(typeof raw.statusCode === "number" ? { statusCode: raw.statusCode } : {}),
		...(typeof raw.error === "string" ? { error: raw.error } : {}),
		...(typeof raw.message === "string" ? { message: raw.message } : {}),
		...(typeof raw.appointmentId === "string" ? { appointmentId: raw.appointmentId } : {}),
		...(typeof raw.confirmationSent === "boolean" ? { confirmationSent: raw.confirmationSent } : {}),
		...(typeof raw.confirmationError === "string" ? { confirmationError: raw.confirmationError } : {}),
		replayed: true,
	};
}

/**
 * Создание записи на приём из чата оператора с авто-подтверждением в мессенджер.
 */
export async function handleBookAppointment(
	orgId: string,
	senderId: string,
	options: {
		channel?: BotChannel | undefined;
		patientId: string;
		doctorUserId?: string | undefined;
		startsAt: string;
		endsAt: string;
		reason?: string | undefined;
		sendConfirmationToChat?: boolean | undefined;
		operatorName?: string | undefined;
		idempotencyKey?: string | undefined;
	},
): Promise<HandleBookAppointmentResult> {
	const {
		channel = "telegram",
		patientId,
		doctorUserId,
		startsAt,
		endsAt,
		reason = "Консультация и первичный осмотр",
		sendConfirmationToChat = true,
		operatorName = "",
		idempotencyKey,
	} = options;

	if (!patientId || !startsAt || !endsAt) {
		return {
			ok: false,
			statusCode: 400,
			error: "ValidationError",
			message: "Необходимо указать patientId, startsAt и endsAt.",
		};
	}

	const startDate = new Date(startsAt);
	const endDate = new Date(endsAt);
	if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || startDate >= endDate) {
		return {
			ok: false,
			statusCode: 400,
			error: "ValidationError",
			message: "Некорректный временной интервал приёма.",
		};
	}

	const trimmedIdemKey = idempotencyKey?.trim() || "";
	const scopedIdemKey = trimmedIdemKey ? `bots_book_appt:${trimmedIdemKey}` : "";
	const payloadHash = scopedIdemKey
		? createHash("sha256")
				.update(
					JSON.stringify({
						channel,
						senderId,
						patientId,
						doctorUserId: doctorUserId ?? null,
						startsAt: startDate.toISOString(),
						endsAt: endDate.toISOString(),
						reason: reason.trim(),
						sendConfirmationToChat,
					}),
				)
				.digest("hex")
		: "";

	if (scopedIdemKey) {
		const claim = await withTenantWriteCtx(orgId, async (tx) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${`${orgId}:${scopedIdemKey}`}))`,
			);
			const [existing] = await tx
				.select()
				.from(idempotencyKeys)
				.where(
					and(
						eq(idempotencyKeys.clinicId, orgId),
						eq(idempotencyKeys.key, scopedIdemKey),
					),
				)
				.limit(1);
			if (existing) {
				if (existing.payloadHash && existing.payloadHash !== payloadHash) {
					return {
						kind: "conflict" as const,
						response: {
							ok: false,
							statusCode: 409,
							error: "IdempotencyKeyConflict",
							message: "Этот Idempotency-Key уже использован для других параметров записи.",
						},
					};
				}
				if (existing.status === "completed") {
					const cached = readCachedBookResult(existing.responseBody);
					if (cached) {
						return { kind: "replay" as const, response: cached };
					}
				}
				if (existing.status === "in_flight") {
					return {
						kind: "conflict" as const,
						response: {
							ok: false,
							statusCode: 409,
							error: "IdempotencyInFlight",
							message: "Запись по этому запросу уже выполняется.",
						},
					};
				}
			}
			await tx
				.insert(idempotencyKeys)
				.values({
					clinicId: orgId,
					key: scopedIdemKey,
					status: "in_flight",
					payloadHash,
					responseCode: 202,
					lockedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [idempotencyKeys.clinicId, idempotencyKeys.key],
					set: {
						status: "in_flight",
						payloadHash,
						lockedAt: new Date(),
					},
				});
			return { kind: "claimed" as const };
		});
		if (claim.kind !== "claimed") {
			return claim.response;
		}
	}

	const finalizeIdem = async (result: HandleBookAppointmentResult): Promise<HandleBookAppointmentResult> => {
		if (!scopedIdemKey) return result;
		const statusCode = result.statusCode ?? (result.ok ? 200 : 400);
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx
				.update(idempotencyKeys)
				.set({
					status: result.ok ? "completed" : "failed",
					responseCode: statusCode,
					responseBody: {
						ok: result.ok,
						...(result.statusCode !== undefined ? { statusCode: result.statusCode } : {}),
						...(result.error !== undefined ? { error: result.error } : {}),
						...(result.message !== undefined ? { message: result.message } : {}),
						...(result.appointmentId !== undefined ? { appointmentId: result.appointmentId } : {}),
						...(result.confirmationSent !== undefined ? { confirmationSent: result.confirmationSent } : {}),
						...(result.confirmationError !== undefined ? { confirmationError: result.confirmationError } : {}),
					},
				})
				.where(
					and(
						eq(idempotencyKeys.clinicId, orgId),
						eq(idempotencyKeys.key, scopedIdemKey),
					),
				);
		});
		return result;
	};

	try {
	const preflight = await withTenantReadCtx(orgId, async (tx) => {
		// 1. Проверяем пациента и запрет записи в архивную карту
		const [patientRow] = await tx
			.select({
				id: patients.id,
				fullName: patients.fullName,
				phone: patients.phone,
				status: patients.status,
			})
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
			.limit(1);

		if (!patientRow) {
			return {
				ok: false as const,
				response: { ok: false, statusCode: 404, error: "PatientNotFound", message: "Пациент не найден." },
			};
		}
		if (patientRow.status === "archived") {
			return {
				ok: false as const,
				response: {
					ok: false,
					statusCode: 409,
					error: "ArchivedPatientForbidden",
					message: "Нельзя записать архивного пациента на приём.",
				},
			};
		}

		// 2. Определяем врача (SSOT BOOKABLE_CLINICAL_ROLES + isBookableClinician; не автовыбираем молча при >1 врачей)
		const [orgRow] = await tx
			.select({
				clinicMode: organizations.clinicMode,
				defaultLocale: organizations.defaultLocale,
			})
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		let docId = doctorUserId;
		let docName = "";
		if (docId) {
			const [doc] = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					specialties: users.specialties,
					isMedicalWorker: users.isMedicalWorker,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, orgId),
						eq(users.id, docId),
						eq(users.isActive, true),
						inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
					),
				)
				.limit(1);
			if (
				doc &&
				doc.isMedicalWorker !== false &&
				isBookableClinician(doc.role, orgRow?.clinicMode, doc.specialties)
			) {
				docName = doc.fullName;
			} else {
				return {
					ok: false as const,
					response: {
						ok: false,
						statusCode: 400,
						error: "DoctorNotFound",
						message: "Указанный сотрудник не найден или не является лечащим врачом клиники.",
					},
				};
			}
		} else {
			const candidates = await tx
				.select({
					id: users.id,
					fullName: users.fullName,
					role: users.role,
					specialties: users.specialties,
					isMedicalWorker: users.isMedicalWorker,
				})
				.from(users)
				.where(
					and(
						eq(users.organizationId, orgId),
						eq(users.isActive, true),
						inArray(users.role, [...BOOKABLE_CLINICAL_ROLES]),
					),
				)
				.orderBy(asc(users.createdAt), asc(users.id))
				.limit(100);
			const eligible = candidates
				.filter(
					(doc) =>
						doc.isMedicalWorker !== false &&
						isBookableClinician(doc.role, orgRow?.clinicMode, doc.specialties),
				)
				.sort((a, b) => {
					const prio = (role: string): number =>
						role === "doctor" || role === "head_doctor" || role === "chief_doctor" ? 0 : 1;
					return prio(a.role) - prio(b.role);
				});
			if (eligible.length > 1) {
				return {
					ok: false as const,
					response: {
						ok: false,
						statusCode: 400,
						error: "DoctorSelectionRequired",
						message: "В клинике несколько лечащих врачей — выберите конкретного специалиста перед записью.",
					},
				};
			}
			const onlyDoc = eligible[0];
			if (onlyDoc) {
				docId = onlyDoc.id;
				docName = onlyDoc.fullName;
			}
		}

		// 3. Определяем кресло (без молчаливого выбора первого при >1 активных кресел) и локаль/таймзону клиники
		const activeChairs = await tx
			.select({ id: chairs.id })
			.from(chairs)
			.where(and(eq(chairs.organizationId, orgId), eq(chairs.isActive, true)))
			.orderBy(asc(chairs.name), asc(chairs.id))
			.limit(2);
		const resolvedChairId = activeChairs.length === 1 ? (activeChairs[0]?.id ?? null) : null;

		const [clinicMeta] = await tx
			.select({ timezone: clinics.timezone, address: clinics.address })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.limit(1);

		const rawClinicTz = clinicMeta?.timezone?.trim() ?? "";
		const clinicTz = isValidIanaTimeZone(rawClinicTz)
			? rawClinicTz
			: DEFAULT_CLINIC_TIMEZONE;
		const clinicLocale = orgRow?.defaultLocale?.trim() || "ru";

		return {
			ok: true as const,
			patient: patientRow,
			selectedDoctorId: docId,
			doctorName: docName,
			startDate,
			endDate,
			chairId: resolvedChairId,
			clinicTz,
			clinicLocale,
			clinicAddress: clinicMeta?.address?.trim() || "",
		};
	});

	if (!preflight.ok) {
		return finalizeIdem(preflight.response);
	}

	const {
		patient,
		selectedDoctorId,
		doctorName,
		chairId,
		clinicTz,
		clinicLocale,
		clinicAddress: preflightClinicAddress,
	} = preflight;

	// 4. Создаем запись через канонический SSOT createAppointmentInDb
	let createdAppt: Appointment | undefined;
	try {
		createdAppt = await createAppointmentInDb(orgId, {
			patientId: patient.id,
			doctorUserId: selectedDoctorId || null,
			chairId,
			startsAt: startDate.toISOString(),
			endsAt: endDate.toISOString(),
			status: "planned",
			reason: reason.trim(),
			comment: `Записан через омниканальный чат оператора (${formatBotChannelLabel(channel)})`,
		});
	} catch (err: unknown) {
		const msg = err instanceof Error ? err.message : String(err);
		if (
			msg.includes("overlap_excl") ||
			msg.includes("exclusion") ||
			msg.includes("conflict") ||
			msg.includes("уже занято") ||
			msg.includes("уже есть запись") ||
			msg.includes("удерживается другим пользователем") ||
			msg.includes("резервирования слота")
		) {
			return finalizeIdem({
				ok: false,
				statusCode: 409,
				error: "SlotConflict",
				message: "Выбранное время у врача, кресла или пациента уже занято другой записью или удерживается.",
			});
		}
		throw err;
	}

	if (!createdAppt) {
		return finalizeIdem({
			ok: false,
			statusCode: 500,
			error: "BookingFailed",
			message: "Не удалось создать запись на приём.",
		});
	}

	// 5. Если запрошено авто-подтверждение в чат пациенту — честно проверяем результат доставки
	let confirmationSent = false;
	let confirmationError: string | undefined;
	if (sendConfirmationToChat) {
		const formattedDate = startDate.toLocaleDateString(clinicLocale, {
			day: "numeric",
			month: "long",
			weekday: "short",
			timeZone: clinicTz,
		});
		const formattedTime = formatInClinicTz(startDate, clinicTz, "HH:mm");

		let clinicAddress = preflightClinicAddress;
		if (!clinicAddress) {
			clinicAddress = await withTenantReadCtx(orgId, async (tx) => {
				const [org] = await tx
					.select({ name: organizations.name, legalAddress: organizations.legalAddress })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				return org?.legalAddress?.trim() || "";
			});
		}

		const doctorLine = doctorName ? `\nВрач: ${doctorName}` : "";
		const addressLine = clinicAddress ? `\nАдрес: ${clinicAddress}` : "";
		const confirmText = `Здравствуйте, ${patient.fullName}! Записали вас на приём в клинику.\n\nДата: ${formattedDate}\nВремя: ${formattedTime}${doctorLine}\nПричина: ${reason}${addressLine}\n\nЕсли потребуется перенести или отменить визит, ответьте в этот чат.`;

		const sendOutcome = await omnichannelBotEngine.sendOperatorMessage({
			channel,
			organizationId: orgId,
			senderId,
			message: confirmText,
			operatorName,
			...(trimmedIdemKey ? { idempotencyKey: trimmedIdemKey } : {}),
		});
		confirmationSent = sendOutcome.ok === true;
		if (!confirmationSent) {
			confirmationError =
				sendOutcome.error || "Не удалось отправить подтверждение пациенту в чат.";
		}

		// Автоматически перехватываем чат оператором
		omnichannelBotEngine.takeoverChat(channel, orgId, senderId, operatorName);
	}

	const slotText = formatInClinicTz(startDate, clinicTz, "DD.MM.YYYY HH:mm");
	return finalizeIdem({
		ok: true,
		appointmentId: createdAppt.id,
		confirmationSent,
		...(confirmationError ? { confirmationError } : {}),
		message: sendConfirmationToChat && !confirmationSent
			? `Записали на ${slotText}, но сообщение в чат не доставлено: ${confirmationError}`
			: `Записали на ${slotText}`,
	});
	} catch (err) {
		await finalizeIdem({
			ok: false,
			statusCode: 500,
			error: "BookingFailed",
			message: "Не удалось создать запись на приём.",
		});
		throw err;
	}
}
