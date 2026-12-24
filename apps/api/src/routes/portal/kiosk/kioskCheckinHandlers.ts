/**
 * apps/api/src/routes/portal/kiosk/kioskCheckinHandlers.ts
 *
 * Обработка чекина пациента у терминала: обновление статуса, согласия, талон очереди
 * (Мандаты 8e: быстрый чекин без бюрократии, 8n: малая клиника, 8ap: маскирование ПДн).
 */

import { createHash } from "node:crypto";
import { escapeHtml, resolveValidIanaTimeZone, type PatientAdministrativeProfile } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz } from "@dental/shared/time/clinicTime";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	generatedDocuments,
	patientConsents,
	patientDrugAllergies,
	patients,
	portalOtpCodes,
} from "../../../db/schema.js";
import { safeLogError } from "../../../observability/logger.js";
import { verifyCredential } from "../../../utils/cryptoHelper.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { resolveClinicTimeZone } from "../../payrollModules/payrollTypesAndQueries.js";
import { checkKioskRateLimit, maskPatientName } from "./kioskRateLimiter.js";
import {
	type KioskAppointmentRecord,
	type KioskPatientRecord,
	createEmergencyAppointment,
	createFirstTimeAppointment,
	getDoctorAndCabinetInfo,
	kioskCheckinSchema,
	lookupPatient,
	lookupTodayAppointment,
	resolveOrganizationId,
} from "./kioskPatientLookupHandlers.js";

const MAX_KIOSK_OTP_ATTEMPTS = 5;
const ALLOWED_KIOSK_CONSENT_KINDS = new Set([
	"ids_treatment",
	"ids_anesthesia",
	"pd_152",
	"personal_data_processing_consent",
	"informed_consent",
	"anesthesia_consent_log",
	"procedure_specific_consent_packet",
]);

function toPlainRecord(value: unknown): Record<string, unknown> | null {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	return Object.fromEntries(Object.entries(value));
}

export async function handleKioskCheckinRequest(
	request: FastifyRequest,
	reply: FastifyReply,
	isEmergencyOverride = false,
) {
	// 0. Защита от брутфорса и перебора телефонов (без доверия сырому X-Forwarded-For)
	const clientIp = request.ip || request.socket?.remoteAddress || "127.0.0.1";
	const rateLimit = checkKioskRateLimit(clientIp);
	if (!rateLimit.allowed) {
		reply.status(429);
		return {
			success: false,
			error: "TooManyRequests",
			message: rateLimit.message,
		};
	}

	// 0a. Строгая валидация входящих параметров через Zod (Мандат 8be: предотвратить Postgres 22P02)
	const parseResult = kioskCheckinSchema.safeParse(request.body ?? {});
	if (!parseResult.success) {
		reply.status(400);
		return {
			success: false,
			error: "ValidationError",
			message: "Некорректные параметры запроса к терминалу самообслуживания.",
			details: parseResult.error.issues,
		};
	}
	const validBody = parseResult.data;

	const rawPhoneLast4 =
		typeof validBody.phoneLast4 === "string" ? validBody.phoneLast4.trim().replace(/\D/g, "") : "";
	const rawPhone =
		typeof validBody.patientPhone === "string" ? validBody.patientPhone.trim() : "";
	const rawCheckinCode =
		typeof validBody.checkinCode === "string" ? validBody.checkinCode.trim() : "";
	const rawPatientId =
		typeof validBody.patientId === "string" ? validBody.patientId.trim() : "";
	const rawOrgId =
		typeof validBody.organizationId === "string" ? validBody.organizationId.trim() : "";
	const isEmergency = isEmergencyOverride || Boolean(validBody.isEmergency);
	const isFirstTime = Boolean(validBody.isFirstTime) || validBody.kioskMode === "first_time";
	const patientFullName =
		typeof validBody.patientFullName === "string" ? validBody.patientFullName.trim() : "";
	const emergencyChiefComplaint =
		typeof validBody.emergencyChiefComplaint === "string" && validBody.emergencyChiefComplaint.trim()
			? validBody.emergencyChiefComplaint.trim()
			: "Острая зубная боль / Экстренный приём";

	const rawSignedConsents = Array.isArray(validBody.signedConsents)
		? validBody.signedConsents.filter((c): c is string => typeof c === "string")
		: [];
	const invalidConsent = rawSignedConsents.find((c) => !ALLOWED_KIOSK_CONSENT_KINDS.has(c));
	if (invalidConsent) {
		reply.status(400);
		return {
			success: false,
			error: "InvalidConsentKind",
			message: "Передан недопустимый идентификатор согласия.",
		};
	}
	const signedConsents = Array.from(new Set(rawSignedConsents)).slice(0, 10);
	const somaticProfile = toPlainRecord(validBody.somaticProfile);

	// 1. Определение клиники
	const organizationId = await resolveOrganizationId(rawOrgId);
	if (!organizationId) {
		reply.status(404);
		return {
			success: false,
			error: "OrganizationNotFound",
			message: "Клиника не найдена в системе.",
		};
	}

	// 2. Поиск или создание пациента
	const targetPatient = await lookupPatient(organizationId, {
		rawPatientId,
		rawPhone,
		rawPhoneLast4,
		isEmergency,
		emergencyChiefComplaint,
		isFirstTime,
		patientFullName,
	});

	if (!targetPatient) {
		reply.status(404);
		return {
			success: false,
			error: "PatientNotFound",
			message: "Пациент не найден в системе клиники. Пожалуйста, обратитесь к администратору на стойке регистрации.",
		};
	}

	// 3. SEV-1 BOLA & PII Protection: Верификация личности пациента
	// При частичном совпадении (только 4 цифры) данные существующего приёма (время, врач, кабинет) НЕ возвращаются.
	// Требуется подтверждение: совпадение полного номера телефона с картой пациента, либо валидный SMS-код.
	const targetPhoneDigits = (targetPatient.phone || "").replace(/\D/g, "");
	const inputPhoneDigits = rawPhone.replace(/\D/g, "");
	const isPhoneVerified = Boolean(
		inputPhoneDigits.length >= 10 &&
		targetPhoneDigits.length >= 10 &&
		(targetPhoneDigits === inputPhoneDigits || targetPhoneDigits.endsWith(inputPhoneDigits.slice(-10)))
	);

	let isCheckinCodeVerified = false;
	if (rawCheckinCode && rawCheckinCode.length >= 4 && !targetPatient.isVirtualGuest) {
		const now = new Date();
		const [activeOtp] = await withTenantReadCtx(organizationId, async (tx) => {
			return tx
				.select({
					id: portalOtpCodes.id,
					codeHash: portalOtpCodes.codeHash,
				})
				.from(portalOtpCodes)
				.where(
					and(
						eq(portalOtpCodes.organizationId, organizationId),
						eq(portalOtpCodes.patientId, targetPatient.id),
						isNull(portalOtpCodes.consumedAt),
						gte(portalOtpCodes.expiresAt, now),
					),
				)
				.orderBy(desc(portalOtpCodes.createdAt))
				.limit(1);
		});
		if (activeOtp) {
			const incremented = await withTenantWriteCtx(organizationId, async (tx) => {
				const [updated] = await tx
					.update(portalOtpCodes)
					.set({ attemptCount: sql`${portalOtpCodes.attemptCount} + 1` })
					.where(
						and(
							eq(portalOtpCodes.id, activeOtp.id),
							eq(portalOtpCodes.organizationId, organizationId),
							isNull(portalOtpCodes.consumedAt),
						),
					)
					.returning({ attemptCount: portalOtpCodes.attemptCount });
				if (updated && updated.attemptCount > MAX_KIOSK_OTP_ATTEMPTS) {
					await tx
						.update(portalOtpCodes)
						.set({ consumedAt: now })
						.where(
							and(
								eq(portalOtpCodes.id, activeOtp.id),
								eq(portalOtpCodes.organizationId, organizationId),
								isNull(portalOtpCodes.consumedAt),
							),
						);
				}
				return updated ?? null;
			});
			if (incremented && incremented.attemptCount <= MAX_KIOSK_OTP_ATTEMPTS) {
				const isMatch = await verifyCredential(rawCheckinCode, activeOtp.codeHash);
				if (isMatch) {
					const consumed = await withTenantWriteCtx(organizationId, async (tx) => {
						return tx
							.update(portalOtpCodes)
							.set({ consumedAt: now })
							.where(
								and(
									eq(portalOtpCodes.id, activeOtp.id),
									eq(portalOtpCodes.organizationId, organizationId),
									isNull(portalOtpCodes.consumedAt),
								),
							)
							.returning({ id: portalOtpCodes.id });
					});
					isCheckinCodeVerified = consumed.length === 1;
				}
			}
		}
	}

	const isPhoneOrCodeVerified = isPhoneVerified || isCheckinCodeVerified;

	// 4. Поиск приёма на сегодня в базе клиники
	let appointment: KioskAppointmentRecord | null = null;
	if (!targetPatient.isVirtualGuest) {
		appointment = await lookupTodayAppointment(organizationId, targetPatient.id);
	}

	// 4a. Если у существующего пациента найден приём на сегодня, но подтверждение личности не пройдено:
	// флаги isEmergency и isFirstTime КАТЕГОРИЧЕСКИ НЕ ИМЕЮТ ПРАВА обходить верификацию существующего приёма чужого пациента!
	if (appointment && !isPhoneOrCodeVerified) {
		return {
			success: true,
			arrived: false,
			requiresVerification: true,
			patientName: maskPatientName(targetPatient.fullName),
			message: "Для подтверждения явки введите полный номер телефона или 4-значный код записи из SMS.",
		};
	}

	// 4b. Если записи на сегодня нет — экстренное или первичное обращение
	if (!appointment && isEmergency) {
		appointment = await createEmergencyAppointment(
			organizationId,
			targetPatient.id,
			emergencyChiefComplaint,
		);
	}

	if (!appointment && isFirstTime) {
		appointment = await createFirstTimeAppointment(
			organizationId,
			targetPatient.id,
			patientFullName || targetPatient.fullName || "Первичный визит",
		);
	}

	if (!appointment) {
		reply.status(404);
		return {
			success: false,
			arrived: false,
			error: "AppointmentNotFound",
			message: "На сегодня активная запись на приём не найдена. Пожалуйста, обратитесь к администратору на стойке регистрации.",
		};
	}

	// 5. Определение кабинета, врача и локальной таймзоны клиники
	const [{ doctorName, cabinetName }, clinicTimeZone] = await Promise.all([
		getDoctorAndCabinetInfo(
			organizationId,
			appointment.doctorUserId,
			appointment.chairId,
		),
		withTenantReadCtx(organizationId, (tx) => resolveClinicTimeZone(tx, organizationId)),
	]);

	const apptTimeStr = isEmergency
		? `Экстренный приём прямо сейчас (${cabinetName})`
		: isFirstTime
			? `Первичный приём прямо сейчас (${cabinetName})`
			: `Сегодня в ${appointment.startsAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: clinicTimeZone })} (${cabinetName})`;

	// 5. Генерация талона очереди (Э-xx для острой боли, П-xx для первичных, А-xx для плановых)
	const ticketPrefix = isEmergency ? "Э" : isFirstTime ? "П" : "А";
	const ticketSuffix = appointment.id.slice(-2).toUpperCase();
	const queueTicket = `Талон № ${ticketPrefix}-${ticketSuffix}`;

	const isVirtualAppointment = appointment.id.startsWith("emg-") || appointment.id.startsWith("first-");

	// 6. Единая транзакция прихода пациента (arrived + согласия + заметка об аллергиях)
	const shouldPersistConsents =
		isPhoneOrCodeVerified && !targetPatient.isVirtualGuest && signedConsents.length > 0;
	const allergiesObj = toPlainRecord(somaticProfile?.allergies);
	const detailsStr = typeof allergiesObj?.details === "string" ? allergiesObj.details.trim() : "";
	const shouldPersistAllergies = Boolean(
		isPhoneOrCodeVerified && !targetPatient.isVirtualGuest && somaticProfile && allergiesObj?.hasAllergies && detailsStr,
	);

	if (!isVirtualAppointment || shouldPersistConsents || shouldPersistAllergies) {
		await withTenantWriteCtx(organizationId, async (tx) => {
			if (!isVirtualAppointment) {
				await tx
					.update(appointments)
					.set({ status: "arrived" })
					.where(
						and(
							eq(appointments.id, appointment.id),
							eq(appointments.organizationId, organizationId),
						),
					);
			}

			if (shouldPersistConsents) {
				await persistKioskConsentsTx(
					tx,
					organizationId,
					targetPatient,
					signedConsents,
					clientIp,
					request.headers["user-agent"] || "kiosk_tablet",
					isCheckinCodeVerified,
					clinicTimeZone,
				);
			}

			if (shouldPersistAllergies) {
				await tx.insert(patientDrugAllergies).values({
					organizationId,
					patientId: targetPatient.id,
					allergenGroup: "dental_anesthetics_or_antibiotics",
					reactionSeverity: "unverified",
					clinicalManifestations: detailsStr.slice(0, 255),
					notes: "Самочекин терминал (не подтверждено врачом)",
				});
			}
		});
	}

	try {
		wsBroker.broadcastToOrganization(organizationId, {
			type: "APPOINTMENT_UPDATED",
			payload: {
				id: appointment.id,
				patientId: targetPatient.id,
				status: "arrived",
				isEmergency,
				isFirstTime,
				chiefComplaint: isEmergency
					? emergencyChiefComplaint
					: isFirstTime
						? "Первичный визит / Осмотр и консультация"
						: undefined,
				patientMaskedName: maskPatientName(targetPatient.fullName),
				cabinetName,
				doctorName,
				queueTicket,
				updatedAt: new Date().toISOString(),
			},
		});
	} catch (wsErr) {
		request.log.warn(
			{ err: safeLogError(wsErr), organizationId },
			"Non-blocking kiosk WS broadcast failed",
		);
	}

	// SEV-2: Ноль утечки сырого patientId в клиентский ответ терминала
	return {
		success: true,
		arrived: true,
		isEmergency,
		isFirstTime,
		patientName: maskPatientName(targetPatient.fullName),
		appointmentTime: apptTimeStr,
		doctorName,
		cabinetName,
		queueTicket,
		visitStatus: isEmergency
			? "⚡ В холле / Ожидает экстренного врача"
			: isFirstTime
				? "🆕 В холле / Ожидает первичного осмотра и оформления"
				: "✓ Пациент в клинике / ожидает приёма",
	};
}

function mapConsentKindToDocumentKindAndTitle(consentKind: string): {
	kind:
		| "informed_consent"
		| "anesthesia_consent_log"
		| "personal_data_processing_consent"
		| "procedure_specific_consent_packet";
	title: string;
} {
	const normalized = consentKind.toLowerCase();
	if (normalized.includes("anest") || normalized.includes("анест")) {
		return {
			kind: "anesthesia_consent_log",
			title: "Информированное добровольное согласие на местное обезболивание",
		};
	}
	if (
		normalized.includes("pd") ||
		normalized.includes("пдн") ||
		normalized.includes("152")
	) {
		return {
			kind: "personal_data_processing_consent",
			title: "Согласие на обработку персональных данных (152-ФЗ)",
		};
	}
	if (normalized.includes("packet") || normalized.includes("пакет")) {
		return {
			kind: "procedure_specific_consent_packet",
			title: "Пакет информированных добровольных согласий на медицинские вмешательства",
		};
	}
	return {
		kind: "informed_consent",
		title: "Информированное добровольное согласие на стоматологическое лечение (ст. 20 № 323-ФЗ)",
	};
}

async function persistKioskConsentsTx(
	tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0],
	organizationId: string,
	targetPatient: KioskPatientRecord,
	signedConsents: string[],
	clientIp: string,
	userAgent: string,
	isOtpVerified: boolean,
	clinicTimeZone?: string | null,
) {
	const nowConsent = new Date();
	const nowConsentIso = nowConsent.toISOString();
	const resolvedTz = resolveValidIanaTimeZone(clinicTimeZone, DEFAULT_CLINIC_TIMEZONE);
	const formattedConsentTime = formatInClinicTz(nowConsent, resolvedTz, "DD.MM.YYYY HH:mm");
	const safeClientIp = escapeHtml(clientIp);
	const signatureMethod = isOtpVerified ? "kiosk_sms_otp_pep" : "kiosk_phone_ack";
	const signatureHeadline = isOtpVerified
		? "ПОДПИСАНО ЭЛЕКТРОННО (КОД ПОДТВЕРЖДЁН)"
		: "ПОДТВЕРЖДЕНО НА ТЕРМИНАЛЕ (БЕЗ SMS-КОДА)";

	for (const consentKind of signedConsents) {
		const docMeta = mapConsentKindToDocumentKindAndTitle(consentKind);
		const integrityHash = createHash("sha256")
			.update(`${targetPatient.id}:${consentKind}:${nowConsentIso}:${clientIp}:${signatureMethod}`)
			.digest("hex");

		const signatureSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 80" width="320" height="80"><rect width="100%" height="100%" fill="#f0fdf4" stroke="#16a34a" stroke-width="1.5" stroke-dasharray="4,4" rx="8"/><text x="160" y="30" text-anchor="middle" font-family="sans-serif" font-size="11" font-weight="bold" fill="#15803d">${signatureHeadline}</text><text x="160" y="48" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#166534">Терминал саморегистрации • IP: ${safeClientIp}</text><text x="160" y="65" text-anchor="middle" font-family="sans-serif" font-size="9" fill="#64748b">${escapeHtml(formattedConsentTime)}</text></svg>`;

		// Физическая генерация документа в таблице generated_documents
		const [createdDoc] = await tx
			.insert(generatedDocuments)
			.values({
				organizationId,
				patientId: targetPatient.id,
				kind: docMeta.kind,
				status: isOtpVerified ? "issued" : "draft",
				title: docMeta.title,
				signatureSvg,
				issuedSnapshotSha256: integrityHash,
				issuedAt: isOtpVerified ? nowConsent : null,
				issuedSnapshotCreatedAt: nowConsent,
				payloadJson: JSON.stringify({
					consentKind,
					signatureMethod,
					clientIp,
					integrityHash,
					signedAtIso: nowConsentIso,
					deviceMeta: String(userAgent).slice(0, 500),
				}),
			})
			.returning({ id: generatedDocuments.id });

		const generatedDocId = createdDoc?.id ?? null;

		const existing = await tx
			.select({ id: patientConsents.id })
			.from(patientConsents)
			.where(
				and(
					eq(patientConsents.patientId, targetPatient.id),
					eq(patientConsents.organizationId, organizationId),
					eq(patientConsents.kind, consentKind),
				),
			)
			.limit(1);

		if (existing.length > 0 && existing[0]) {
			await tx
				.update(patientConsents)
				.set({ grantedAt: nowConsent, revokedAt: null, documentId: generatedDocId })
				.where(
					and(
						eq(patientConsents.id, existing[0].id),
						eq(patientConsents.organizationId, organizationId),
					),
				);
		} else {
			await tx.insert(patientConsents).values({
				organizationId,
				patientId: targetPatient.id,
				kind: consentKind,
				grantedAt: nowConsent,
				documentId: generatedDocId,
			});
		}
	}

	// Обновление электронно-цифрового следа ПЭП в профиле
	const [patientRow] = await tx
		.select({ administrativeProfile: patients.administrativeProfile })
		.from(patients)
		.where(
			and(
				eq(patients.id, targetPatient.id),
				eq(patients.organizationId, organizationId),
			),
		)
		.limit(1);

	const currentProfile: Partial<PatientAdministrativeProfile> =
		patientRow?.administrativeProfile ?? {};
	const currentConsentSignatures = toPlainRecord(currentProfile.consentSignatures) ?? {};

	const updatedSignatures: Record<string, unknown> = { ...currentConsentSignatures };
	for (const consentKind of signedConsents) {
		const integrityHash = createHash("sha256")
			.update(`${targetPatient.id}:${consentKind}:${nowConsentIso}:${clientIp}`)
			.digest("hex");

		updatedSignatures[consentKind] = {
			consentId: consentKind,
			signatureMethod,
			clientIp,
			ipAddress: clientIp,
			integrityHash,
			signedAtIso: nowConsentIso,
			deviceMeta: String(userAgent).slice(0, 500),
		};
	}

	await tx
		.update(patients)
		.set({
			administrativeProfile: {
				...currentProfile,
				consentSignatures: updatedSignatures,
			},
			updatedAt: nowConsent,
		})
		.where(
			and(
				eq(patients.id, targetPatient.id),
				eq(patients.organizationId, organizationId),
			),
		);
}
