import { and, asc, eq, inArray } from "drizzle-orm";
import type { Appointment } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { createAppointmentInDb } from "../../../db/appointmentsQuery.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import {
	chairs,
	clinics,
	organizations,
	patients,
	users,
} from "../../../db/schema.js";
import { omnichannelBotEngine } from "../../../services/bots/OmnichannelBotEngine.js";
import { formatBotChannelLabel } from "../../../services/bots/channelLabels.js";
import type { BotChannel } from "../../../services/bots/types.js";
import {
	BOOKABLE_CLINICAL_ROLES,
	isBookableClinician,
} from "../../publicBooking/slotAvailabilityEngine.js";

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
	},
): Promise<{
	ok: boolean;
	statusCode?: number | undefined;
	error?: string | undefined;
	message?: string | undefined;
	appointmentId?: string | undefined;
}> {
	const {
		channel = "telegram",
		patientId,
		doctorUserId,
		startsAt,
		endsAt,
		reason = "Консультация и первичный осмотр",
		sendConfirmationToChat = true,
		operatorName = "",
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

	const preflight = await withTenantReadCtx(orgId, async (tx) => {
		// 1. Проверяем пациента
		const [patientRow] = await tx
			.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone })
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.id, patientId)))
			.limit(1);

		if (!patientRow) {
			return {
				ok: false as const,
				response: { ok: false, statusCode: 404, error: "PatientNotFound", message: "Пациент не найден." },
			};
		}

		// 2. Определяем врача (SSOT BOOKABLE_CLINICAL_ROLES + isBookableClinician; solo_doctor owner допустим, неврачебный персонал исключён)
		const [orgRow] = await tx
			.select({ clinicMode: organizations.clinicMode })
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
			const firstDoc = eligible[0];
			if (firstDoc) {
				docId = firstDoc.id;
				docName = firstDoc.fullName;
			}
		}

		// 3. Определяем кресло и часовой пояс клиники
		const [chairRow] = await tx
			.select({ id: chairs.id })
			.from(chairs)
			.where(and(eq(chairs.organizationId, orgId), eq(chairs.isActive, true)))
			.orderBy(asc(chairs.name), asc(chairs.id))
			.limit(1);

		const [clinicMeta] = await tx
			.select({ timezone: clinics.timezone, address: clinics.address })
			.from(clinics)
			.where(eq(clinics.organizationId, orgId))
			.limit(1);

		const rawClinicTz = clinicMeta?.timezone?.trim() ?? "";
		const clinicTz = isValidIanaTimeZone(rawClinicTz)
			? rawClinicTz
			: DEFAULT_CLINIC_TIMEZONE;

		return {
			ok: true as const,
			patient: patientRow,
			selectedDoctorId: docId,
			doctorName: docName,
			startDate,
			endDate,
			chairId: chairRow?.id || null,
			clinicTz,
			clinicAddress: clinicMeta?.address?.trim() || "",
		};
	});

	if (!preflight.ok) {
		return preflight.response;
	}

	const {
		patient,
		selectedDoctorId,
		doctorName,
		chairId,
		clinicTz,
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
			return {
				ok: false,
				statusCode: 409,
				error: "SlotConflict",
				message: "Выбранное время у врача, кресла или пациента уже занято другой записью или удерживается.",
			};
		}
		throw err;
	}

	if (!createdAppt) {
		return { ok: false, statusCode: 500, error: "BookingFailed", message: "Не удалось создать запись на приём." };
	}

	// 5. Если запрошено авто-подтверждение в чат пациенту
	if (sendConfirmationToChat) {
		const formattedDate = startDate.toLocaleDateString("ru-RU", {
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

		await omnichannelBotEngine.sendOperatorMessage({
			channel,
			organizationId: orgId,
			senderId,
			message: confirmText,
			operatorName,
		});

		// Автоматически перехватываем чат оператором
		omnichannelBotEngine.takeoverChat(channel, orgId, senderId, operatorName);
	}

	return {
		ok: true,
		appointmentId: createdAppt.id,
		message: `Записали на ${formatInClinicTz(startDate, clinicTz, "DD.MM.YYYY HH:mm")}`,
	};
}
