import { and, asc, eq, gt, ilike, inArray, lt, notInArray, or } from "drizzle-orm";
import { computePayloadHash } from "@dental/shared";
import { withSavepoint } from "../../db/rls.js";
import {
	appointments,
	chairs,
	idempotencyKeys,
	organizations,
	patientArchiveReasonsAndBlacklists,
	patientConsents,
	patients,
	scheduleSlotLeases,
	users,
} from "../../db/schema.js";
import { isPatientBookingBlocked } from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import {
	acquireCanonicalScheduleAdvisoryLocks,
	findConflictingTimeReservation,
} from "../../db/appointmentsQueryModules/scheduleReservationLockHelpers.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import {
	nameFuzzySimilarity,
	nameKey,
} from "../../services/patients/duplicateDetection.js";
import { FREED_APPOINTMENT_STATUSES } from "../appointmentErrors.js";
import { normalizePortalPhoneToE164 } from "../portal/portalAuthStore.js";
import { normalizePhoneDigits as normalizeFullPhoneDigits } from "./smsVerificationAndSpamGate.js";
import { markOverlappingOffersFilledExternallyInTx } from "../../services/revenue/gapFiller/gapFillerWaveService.js";

const logger = createApiLogger("bookingMutationService");

export interface BookingMutationParams {
	organizationId: string;
	doctorId: string;
	startDate: Date;
	endDate: Date;
	patientName: string;
	patientPhone: string;
	patientId?: string | undefined;
	comment?: string | undefined;
	source?: string | undefined;
	utmSource?: string | undefined;
	utmCampaign?: string | undefined;
	utmMedium?: string | undefined;
	idempotencyKey?: string | undefined;
	status?: "planned" | "confirmed" | undefined;
	hasAgreedToPrivacy?: boolean | undefined;
	timeZone?: string | undefined;
}

export type BookingMutationResult =
	| { conflict: true }
	| {
			conflict: false;
			blocked: true;
			status: number;
			error: string;
			message: string;
	  }
	| {
			conflict: false;
			blocked?: false | undefined;
			replayed?: boolean | undefined;
			appointment: typeof appointments.$inferSelect;
			patientId?: string | undefined;
	  };

export type BookingTx =
	| Parameters<Parameters<typeof import("../../db/client.js").db.transaction>[0]>[0]
	| Parameters<Parameters<import("../../db/rls.js").TenantDb["transaction"]>[0]>[0]
	| import("../../db/rls.js").TenantDb;

/**
 * Executes the atomic booking transaction with canonical resource lock hierarchy:
 * Chair (Level 1) -> Doctor (Level 2) -> Patient (Level 3)
 */
export async function executeBookingTransaction(
	tx: BookingTx,
	params: BookingMutationParams,
): Promise<BookingMutationResult> {
	const {
		organizationId,
		doctorId,
		startDate,
		endDate,
		patientName,
		patientPhone,
		comment,
	} = params;

	// 0. DB-backed idempotency replay with strict payloadHash verification
	const phoneDigits = normalizeFullPhoneDigits(patientPhone);
	const requestPayloadHash = computePayloadHash({
		doctorId,
		startsAt: startDate.toISOString(),
		endsAt: endDate.toISOString(),
		patientPhone: phoneDigits,
	});
	const idempotencyDbKey = params.idempotencyKey
		? `public-booking:${params.idempotencyKey}`
		: null;
	if (idempotencyDbKey) {
		const [existingIdemp] = await tx
			.select({
				status: idempotencyKeys.status,
				payloadHash: idempotencyKeys.payloadHash,
				responseBody: idempotencyKeys.responseBody,
			})
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, organizationId),
					eq(idempotencyKeys.key, idempotencyDbKey),
				),
			)
			.limit(1);

		if (
			existingIdemp?.status === "completed" &&
			existingIdemp.payloadHash &&
			existingIdemp.payloadHash !== requestPayloadHash
		) {
			return {
				conflict: false as const,
				blocked: true as const,
				status: 409,
				error: "IdempotencyConflict",
				message:
					"Этот ключ запроса уже использован для другой записи. Обновите форму и попробуйте снова.",
			};
		}

		const cachedApptId =
			existingIdemp?.status === "completed" &&
			existingIdemp.responseBody &&
			typeof existingIdemp.responseBody.appointmentId === "string"
				? existingIdemp.responseBody.appointmentId
				: null;
		if (cachedApptId) {
			const [cachedAppt] = await tx
				.select()
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(appointments.id, cachedApptId),
					),
				)
				.limit(1);
			if (cachedAppt) {
				return {
					conflict: false as const,
					replayed: true as const,
					appointment: cachedAppt,
					...(cachedAppt.patientId ? { patientId: cachedAppt.patientId } : {}),
				};
			}
		}
	}

	// 0b. Perform O(N) fuzzy blacklist / archive name checks BEFORE acquiring chair advisory locks.
	// Also scan archived patients without an arbitrary LIMIT 100 truncation so archive bypass via
	// phone change is caught deterministically across the entire clinic archive.
	const normalizedIncomingName = patientName.trim().toLowerCase();
	const incomingNameKey = nameKey(patientName);

	const blockedEntries = await tx
		.select({
			id: patientArchiveReasonsAndBlacklists.id,
			patientName: patientArchiveReasonsAndBlacklists.patientName,
		})
		.from(patientArchiveReasonsAndBlacklists)
		.where(
			and(
				eq(patientArchiveReasonsAndBlacklists.organizationId, organizationId),
				eq(patientArchiveReasonsAndBlacklists.isBookingBlocked, true),
			),
		);

	const nameBlocked = blockedEntries.find((entry) => {
		if (!entry.patientName) return false;
		if (entry.patientName.trim().toLowerCase() === normalizedIncomingName) return true;
		if (nameKey(entry.patientName) === incomingNameKey) return true;
		return nameFuzzySimilarity(entry.patientName, patientName) >= 0.85;
	});
	if (nameBlocked) {
		return {
			conflict: false as const,
			blocked: true as const,
			status: 403,
			error: "BookingBlocked",
			message: "Онлайн-запись для этого пациента закрыта. Позвоните в клинику.",
		};
	}

	const ARCHIVE_SCAN_BATCH_SIZE = 500;
	let lastArchivedId: string | null = null;
	while (true) {
		const archivedRows = await tx
			.select({ id: patients.id, fullName: patients.fullName })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.status, "archived"),
					...(lastArchivedId ? [gt(patients.id, lastArchivedId)] : []),
				),
			)
			.orderBy(asc(patients.id))
			.limit(ARCHIVE_SCAN_BATCH_SIZE);

		if (archivedRows.length === 0) break;

		const archivedNameMatch = archivedRows.find((p) => {
			if (!p.fullName) return false;
			if (p.fullName.trim().toLowerCase() === normalizedIncomingName) return true;
			if (nameKey(p.fullName) === incomingNameKey) return true;
			return nameFuzzySimilarity(p.fullName, patientName) >= 0.85;
		});
		if (archivedNameMatch) {
			return {
				conflict: false as const,
				blocked: true as const,
				status: 403,
				error: "PatientArchived",
				message:
					"Запись невозможна: карта пациента находится в архиве. Пожалуйста, обратитесь в клинику по телефону.",
			};
		}

		if (archivedRows.length < ARCHIVE_SCAN_BATCH_SIZE) break;
		lastArchivedId = archivedRows[archivedRows.length - 1]?.id ?? null;
		if (!lastArchivedId) break;
	}

	// 1. Canonical Resource Lock Hierarchy: Advisory -> Chairs (all active, sorted) -> Doctor -> Patient
	// Lock all active chairs before Doctor/Patient so alternate-chair fallback never inverts lock order (40P01).
	const activeChairs = await tx
		.select({ id: chairs.id, name: chairs.name })
		.from(chairs)
		.where(
			and(
				eq(chairs.organizationId, organizationId),
				eq(chairs.isActive, true),
			),
		);

	const sortedChairs = [...activeChairs].sort((a, b) =>
		a.id.localeCompare(b.id),
	);
	await acquireCanonicalScheduleAdvisoryLocks(tx, organizationId, {
		chairIds: sortedChairs.map((c) => c.id),
		doctorUserId: doctorId,
		startsAt: startDate,
		endsAt: endDate,
		timeZone: params.timeZone,
	});

	if (sortedChairs.length > 0) {
		await tx
			.select({ id: chairs.id })
			.from(chairs)
			.where(
				and(
					eq(chairs.organizationId, organizationId),
					inArray(chairs.id, sortedChairs.map((c) => c.id)),
				),
			)
			.orderBy(chairs.id)
			.for("no key update");
	}

	const activeLeases = await tx
		.select({
			chairId: scheduleSlotLeases.chairId,
			doctorUserId: scheduleSlotLeases.doctorUserId,
		})
		.from(scheduleSlotLeases)
		.where(
			and(
				eq(scheduleSlotLeases.organizationId, organizationId),
				gt(scheduleSlotLeases.expiresAt, new Date()),
				lt(scheduleSlotLeases.startsAt, endDate),
				gt(scheduleSlotLeases.endsAt, startDate),
			),
		);

	if (activeLeases.some((l) => l.doctorUserId === doctorId)) {
		return { conflict: true as const };
	}
	const leasedChairIds = new Set(
		activeLeases.map((l) => l.chairId).filter((id): id is string => Boolean(id)),
	);

	let selectedChairId: string | null = null;
	if (sortedChairs.length > 0) {
		for (const chair of sortedChairs) {
			if (leasedChairIds.has(chair.id)) continue;
			const reserved = await findConflictingTimeReservation(tx, organizationId, {
				startsAt: startDate,
				endsAt: endDate,
				chairId: chair.id,
				chairName: chair.name,
				...(params.timeZone ? { timeZone: params.timeZone } : {}),
			});
			if (reserved) continue;

			const [occupied] = await tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, organizationId),
						eq(appointments.chairId, chair.id),
						lt(appointments.startsAt, endDate),
						gt(appointments.endsAt, startDate),
						notInArray(appointments.status, [
							...FREED_APPOINTMENT_STATUSES,
						]),
					),
				)
				.limit(1);

			if (!occupied) {
				selectedChairId = chair.id;
				break;
			}
		}

		if (!selectedChairId) {
			return { conflict: true as const };
		}
	} else {
		const reserved = await findConflictingTimeReservation(tx, organizationId, {
			startsAt: startDate,
			endsAt: endDate,
			...(params.timeZone ? { timeZone: params.timeZone } : {}),
		});
		if (reserved) {
			return { conflict: true as const };
		}
	}

	// 2. Identify and lock/create patient
	const [orgCountryRow] = await tx
		.select({ countryCode: organizations.countryCode })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const orgCountryCode = orgCountryRow?.countryCode?.trim() || "RU";
	const incomingPhoneE164 = normalizePortalPhoneToE164(patientPhone, orgCountryCode);
	const incomingFullDigits = incomingPhoneE164
		? incomingPhoneE164.replace(/\D/g, "")
		: phoneDigits;

	let patientId = params.patientId;
	let patientStatus: string | undefined;

	if (patientId) {
		const [p] = await tx
			.select({ id: patients.id, status: patients.status, phone: patients.phone })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, patientId),
				),
			)
			.limit(1);
		const existingPhoneE164 = p?.phone
			? normalizePortalPhoneToE164(p.phone, orgCountryCode)
			: null;
		const existingDigits = p?.phone ? normalizeFullPhoneDigits(p.phone) : "";
		const phoneMatches =
			!incomingFullDigits ||
			!existingDigits ||
			(incomingPhoneE164 && existingPhoneE164
				? incomingPhoneE164 === existingPhoneE164
				: incomingFullDigits === existingDigits);
		if (p && phoneMatches) {
			patientStatus = p.status;
		} else {
			patientId = undefined;
		}
	}

	if (!patientId && patientPhone.trim().length >= 5) {
		const incomingNameNormalized = patientName.trim().toLowerCase();
		const allowLegacyRuTail = Boolean(
			incomingPhoneE164?.startsWith("+7") || !patientPhone.trim().startsWith("+"),
		);
		const last10 =
			allowLegacyRuTail && incomingFullDigits.length >= 10
				? incomingFullDigits.slice(-10)
				: "";
		const candidates = await tx
			.select({ id: patients.id, fullName: patients.fullName, phone: patients.phone, status: patients.status })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					or(
						eq(patients.phone, patientPhone),
						...(incomingPhoneE164 ? [eq(patients.phone, incomingPhoneE164)] : []),
						...(incomingFullDigits.length >= 5 ? [eq(patients.phone, incomingFullDigits)] : []),
						...(last10 ? [ilike(patients.phone, `%${last10}%`)] : []),
					),
				),
			)
			.limit(25);

		const exactPhoneMatches = candidates.filter((candidate) => {
			if (!candidate.phone) return false;
			const candidateE164 = normalizePortalPhoneToE164(candidate.phone, orgCountryCode);
			if (incomingPhoneE164 && candidateE164) {
				return candidateE164 === incomingPhoneE164;
			}
			const candidateDigits = normalizeFullPhoneDigits(candidate.phone);
			return candidateDigits.length >= 5 && candidateDigits === incomingFullDigits;
		});
		// Family-shared phone safety: match existing patient only when BOTH exact phone AND fullName match
		// so a mother booking a child under her phone never merges into her own card.
		const matched = exactPhoneMatches.find(
			(candidate) => candidate.fullName?.trim().toLowerCase() === incomingNameNormalized,
		);
		if (matched) {
			patientId = matched.id;
			patientStatus = matched.status;
		}
	}

	// Охрана: если пациент найден и находится в архиве или в чёрном списке — онлайн-запись запрещена!
	if (patientId) {
		if (patientStatus === "archived") {
			return {
				conflict: false as const,
				blocked: true as const,
				status: 403,
				error: "PatientArchived",
				message: "Запись невозможна: карта пациента находится в архиве. Пожалуйста, обратитесь в клинику по телефону.",
			};
		}
		const isBlocked = await isPatientBookingBlocked(organizationId, patientId, tx);
		if (isBlocked) {
			return {
				conflict: false as const,
				blocked: true as const,
				status: 403,
				error: "BookingBlocked",
				message: "Онлайн-запись для этого пациента закрыта. Позвоните в клинику.",
			};
		}
	}

	// 3. Acquire Doctor (Level 2) -> Patient (Level 3) locks (all active chairs already locked at Level 1)
	await tx
		.select({ id: users.id })
		.from(users)
		.where(
			and(
				eq(users.organizationId, organizationId),
				eq(users.id, doctorId),
			),
		)
		.orderBy(asc(users.id))
		.limit(1)
		.for("no key update");

	if (patientId) {
		await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, patientId),
				),
			)
			.orderBy(asc(patients.id))
			.limit(1)
			.for("no key update");
	}

	// 4. Create or update patient entity (strictly AFTER resource locks are acquired)
	if (!patientId) {
		const effectiveSource = params.utmSource || params.source || "online_booking";
		const [createdPatient] = await tx
			.insert(patients)
			.values({
				organizationId,
				fullName: patientName,
				phone: phoneDigits.length >= 5 ? (incomingPhoneE164 ?? patientPhone) : null,
				status: "active",
				administrativeProfile: {
					leadSource: effectiveSource,
					utmSource: params.utmSource || null,
					utmCampaign: params.utmCampaign || null,
					utmMedium: params.utmMedium || null,
				},
			})
			.returning({ id: patients.id });
		if (!createdPatient) throw new Error("patient_insert_failed");
		patientId = createdPatient.id;
	} else if (params.utmSource || params.source) {
		// Update patient's marketing attributes if not already set
		const [existingPatient] = await tx
			.select({ administrativeProfile: patients.administrativeProfile })
			.from(patients)
			.where(and(eq(patients.organizationId, organizationId), eq(patients.id, patientId)))
			.limit(1);

		const existingProfile = existingPatient?.administrativeProfile ?? null;
		const existingUtmSource =
			existingProfile && typeof existingProfile.utmSource === "string"
				? existingProfile.utmSource
				: undefined;
		if (existingPatient && !existingUtmSource) {
			const existingLeadSource =
				existingProfile && typeof existingProfile.leadSource === "string"
					? existingProfile.leadSource
					: undefined;
			const existingUtmCampaign =
				existingProfile && typeof existingProfile.utmCampaign === "string"
					? existingProfile.utmCampaign
					: undefined;
			const existingUtmMedium =
				existingProfile && typeof existingProfile.utmMedium === "string"
					? existingProfile.utmMedium
					: undefined;
			await tx
				.update(patients)
				.set({
					administrativeProfile: {
						...(existingProfile ?? {}),
						leadSource: existingLeadSource || params.utmSource || params.source || "online_booking",
						utmSource: existingUtmSource || params.utmSource || null,
						utmCampaign: existingUtmCampaign || params.utmCampaign || null,
						utmMedium: existingUtmMedium || params.utmMedium || null,
					},
					updatedAt: new Date(),
				})
				.where(and(eq(patients.organizationId, organizationId), eq(patients.id, patientId)));
		}
	}

	// 4b. Record patient consent under 152-FZ if explicitly granted (DEF-PB-01)
	if (params.hasAgreedToPrivacy && patientId) {
		try {
			await withSavepoint(tx, async (spTx) => {
				await spTx.insert(patientConsents).values({
					organizationId,
					patientId,
					kind: "personal_data_processing",
					grantedAt: new Date(),
				});
			});
		} catch (consentErr) {
			logger.warn(
				{ err: safeLogError(consentErr), organizationId, patientId },
				"Non-blocking patient consent insert failed inside savepoint",
			);
		}
	}

	// 5. Overlap checks across Doctor, Patient, and Chair
	const resourceMatchConditions = [
		eq(appointments.doctorUserId, doctorId),
	];
	if (patientId) {
		resourceMatchConditions.push(eq(appointments.patientId, patientId));
	}
	if (selectedChairId) {
		resourceMatchConditions.push(
			eq(appointments.chairId, selectedChairId),
		);
	}

	const overlapping = await tx
		.select()
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, organizationId),
				or(...resourceMatchConditions),
				lt(appointments.startsAt, endDate),
				gt(appointments.endsAt, startDate),
				notInArray(appointments.status, [
					...FREED_APPOINTMENT_STATUSES,
				]),
			),
		)
		.limit(1);

	if (overlapping.length > 0) {
		const existing = overlapping[0];
		// Double-click guard (Mandates 8e, 8n):
		// Same patient + doctor + exact timestamp when no conflicting idempotencyKey
		if (
			existing &&
			patientId &&
			existing.patientId === patientId &&
			existing.doctorUserId === doctorId &&
			new Date(existing.startsAt).getTime() === startDate.getTime()
		) {
			return { conflict: false as const, replayed: true as const, appointment: existing, patientId };
		}

		// DEF-40-11: Проверяем, вызван ли конфликт только выбранным креслом.
		// Если врач и пациент свободны, а занято только текущее selectedChairId — перебираем другие активные кресла!
		const isDoctorConflict = existing?.doctorUserId === doctorId;
		const isPatientConflict = Boolean(patientId && existing?.patientId === patientId);

		if (!isDoctorConflict && !isPatientConflict && sortedChairs.length > 1) {
			const otherChairs = sortedChairs.filter((c) => c.id !== selectedChairId && !leasedChairIds.has(c.id));

			let alternateChairFound = false;
			for (const altChair of otherChairs) {
				const altReserved = await findConflictingTimeReservation(tx, organizationId, {
					startsAt: startDate,
					endsAt: endDate,
					chairId: altChair.id,
					chairName: altChair.name,
					...(params.timeZone ? { timeZone: params.timeZone } : {}),
				});
				if (altReserved) continue;

				const [altOccupied] = await tx
					.select({ id: appointments.id })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.chairId, altChair.id),
							lt(appointments.startsAt, endDate),
							gt(appointments.endsAt, startDate),
							notInArray(appointments.status, [...FREED_APPOINTMENT_STATUSES]),
						),
					)
					.limit(1);

				if (!altOccupied) {
					selectedChairId = altChair.id;
					alternateChairFound = true;
					break;
				}
			}

			if (!alternateChairFound) {
				return { conflict: true as const };
			}
		} else {
			return { conflict: true as const };
		}
	}

	const appointmentComment = comment
		? `[Онлайн-запись] ${comment}`
		: "Онлайн-запись через виджет на сайте";

	const [created] = await tx
		.insert(appointments)
		.values({
			organizationId,
			patientId,
			doctorUserId: doctorId,
			chairId: selectedChairId ?? null,
			status: params.status || "planned",
			startsAt: startDate,
			endsAt: endDate,
			reason: "Онлайн-запись через сайт",
			comment: appointmentComment,
		})
		.returning();
	if (!created) throw new Error("appointment_insert_failed");

	await markOverlappingOffersFilledExternallyInTx(tx, organizationId, {
		doctorUserId: created.doctorUserId,
		chairId: created.chairId,
		startsAt: created.startsAt,
		endsAt: created.endsAt,
		bookedAppointmentId: created.id,
	});

	if (idempotencyDbKey) {
		await tx
			.insert(idempotencyKeys)
			.values({
				clinicId: organizationId,
				key: idempotencyDbKey,
				status: "completed",
				payloadHash: requestPayloadHash,
				responseBody: { appointmentId: created.id },
				responseCode: 200,
			})
			.onConflictDoNothing({
				target: [idempotencyKeys.clinicId, idempotencyKeys.key],
			});
	}

	return { conflict: false as const, appointment: created, patientId };
}
