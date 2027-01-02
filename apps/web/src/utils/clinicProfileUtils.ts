import type {
	ClinicProfile,
	DentalSpecialty,
	Patient,
	PatientAdministrativeProfile,
	StaffRole,
	StaffWorkingHours,
	UpdateClinicProfileInput,
	UpdatePatientAdministrativeProfileInput,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
} from "@dental/shared/time/clinicTime";
import { mapUiDocTypeToFnsCode } from "@dental/shared";
import type { PatientAdministrativeProfileDraft } from "../constants/onboardingConstants";
import { specialtyLabels, staffRoleLabels } from "../workspaceUiLabels";
import {
	fromDateTimeLocalValue,
	normalizeClockTime,
	weekdayFromDateInput,
} from "./dateTimeUtils";
import { toDateTimeLocalValue } from "./dateUtils";
import { isRecordKey } from "./typeGuards";

export const clinicProfileEndpoint = "/api/settings/clinic/profile";
export * from "./dateUtils";
export * from "./dateTimeUtils";
export * from "./browserScanUtils";
export * from "./localStorageHelpers";

export function isDentalSpecialty(value: unknown): value is DentalSpecialty {
	return typeof value === "string" && value in specialtyLabels;
}

export function isStaffRole(value: unknown): value is StaffRole {
	return isRecordKey(value, staffRoleLabels);
}

export function normalizedStaffRole(value: unknown): StaffRole {
	return isStaffRole(value) ? value : "doctor";
}

export function normalizedDentalSpecialty(value: unknown): DentalSpecialty {
	return isDentalSpecialty(value) ? value : "therapist";
}

export function staffWorkingHoursFromSimpleDraft(
	startValue: string,
	endValue: string,
	workingDayValue: readonly number[] | undefined,
): StaffWorkingHours {
	const start = normalizeClockTime(startValue, "09:00");
	const end = normalizeClockTime(endValue, "18:00");
	const workingDays = normalizeWorkingDaysDraft(workingDayValue);
	return Array.from({ length: 7 }, (_, weekday) => ({
		weekday,
		enabled: workingDays.includes(weekday),
		start,
		end,
	}));
}

export function staffScheduleDraftFromWorkingHours(
	workingHours: StaffWorkingHours | null | undefined,
): StaffScheduleDraft {
	const enabledDays = (workingHours ?? []).filter((day) => day.enabled);
	const firstEnabledDay = enabledDays[0] ?? workingHours?.[0];
	const fallbackPerDay = staffWorkingHoursFromSimpleDraft(
		firstEnabledDay?.start ?? "09:00",
		firstEnabledDay?.end ?? "18:00",
		enabledDays.map((day) => day.weekday),
	);
	const perDay = Array.from({ length: 7 }, (_, weekday) => {
		const configured = workingHours?.find((day) => day.weekday === weekday);
		return (
			configured ??
			fallbackPerDay[weekday] ?? {
				weekday,
				enabled: defaultWorkingDays.includes(weekday),
				start: "09:00",
				end: "18:00",
			}
		);
	});
	return {
		start: firstEnabledDay?.start ?? "09:00",
		end: firstEnabledDay?.end ?? "18:00",
		workingDays: normalizeWorkingDaysDraft(
			enabledDays.map((day) => day.weekday),
		),
		perDay,
	};
}

export function defaultAppointmentStartLocal(
	profile?: Partial<ClinicProfile> | null,
): string {
	const schedule = profile?.scheduleDefaults ?? {
		workdayStart: "09:00",
		workdayEnd: "18:00",
		workingDays: [1, 2, 3, 4, 5],
		appointmentBufferMinutes: 10,
	};
	const timezone = profile?.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	const now = new Date();
	for (let offset = 0; offset < 21; offset += 1) {
		const candidateDate = new Date(now.getTime() + offset * 86_400_000);
		const datePart = toDateTimeLocalValue(
			candidateDate.toISOString(),
			timezone,
		).slice(0, 10);
		if (!schedule.workingDays.includes(weekdayFromDateInput(datePart)))
			continue;
		const candidate = `${datePart}T${schedule.workdayStart}`;
		if (
			Date.parse(fromDateTimeLocalValue(candidate, timezone)) >
			now.getTime() + 30 * 60_000
		)
			return candidate;
	}
	return `${toDateTimeLocalValue(new Date(now.getTime() + 86_400_000).toISOString(), timezone).slice(0, 10)}T${schedule.workdayStart}`;
}

export function staffWorkingHoursFromDraft(
	draft: StaffScheduleDraft,
): StaffWorkingHours {
	const start = normalizeClockTime(draft.start, "09:00");
	const end = normalizeClockTime(draft.end, "18:00");
	const workingDays = normalizeWorkingDaysDraft(draft.workingDays);
	const perDay =
		draft.perDay ?? staffWorkingHoursFromSimpleDraft(start, end, workingDays);
	return Array.from({ length: 7 }, (_, weekday) => ({
		weekday,
		enabled: workingDays.includes(weekday),
		start: normalizeClockTime(perDay[weekday]?.start ?? start, start),
		end: normalizeClockTime(perDay[weekday]?.end ?? end, end),
	}));
}

export function staffScheduleDraftSignature(draft: StaffScheduleDraft): string {
	return JSON.stringify(staffWorkingHoursFromDraft(draft));
}

export function defaultStaffScheduleDraft(): StaffScheduleDraft {
	return staffScheduleDraftFromWorkingHours(null);
}

export function emptyClinicProfileDraft(): ClinicProfileDraft {
	return {
		clinicName: "",
		legalName: "",
		inn: "",
		kpp: "",
		ogrn: "",
		address: "",
		phone: "",
		email: "",
		website: "",
		medicalLicenseNumber: "",
		medicalLicenseIssuedAt: "",
		medicalLicenseIssuer: "",
		bankDetails: "",
		signatoryName: "",
		signatoryTitle: "",
		timezone: DEFAULT_CLINIC_TIMEZONE,
		defaultVisitMinutes: "45",
		workdayStart: "09:00",
		workdayEnd: "18:00",
		workingDays: defaultWorkingDays,
		appointmentBufferMinutes: "10",
		egiszEnabled: false,
		egiszAutonomousMode: true,
	};
}

export function clinicProfileDraftFromProfile(
	profile: ClinicProfile,
): ClinicProfileDraft {
	const schedule = profile.scheduleDefaults ?? {
		workdayStart: "09:00",
		workdayEnd: "18:00",
		workingDays: defaultWorkingDays,
		appointmentBufferMinutes: 10,
	};
	return {
		clinicName: profile.clinicName ?? "",
		legalName: profile.legalName ?? "",
		inn: profile.inn ?? "",
		kpp: profile.kpp ?? "",
		ogrn: profile.ogrn ?? "",
		address: profile.address ?? "",
		phone: profile.phone ?? "",
		email: profile.email ?? "",
		website: profile.website ?? "",
		medicalLicenseNumber: profile.medicalLicenseNumber ?? "",
		medicalLicenseIssuedAt: profile.medicalLicenseIssuedAt ?? "",
		medicalLicenseIssuer: profile.medicalLicenseIssuer ?? "",
		bankDetails: profile.bankDetails ?? "",
		signatoryName: profile.signatoryName ?? "",
		signatoryTitle: profile.signatoryTitle ?? "",
		timezone: profile.timezone?.trim() || DEFAULT_CLINIC_TIMEZONE,
		defaultVisitMinutes: String(profile.defaultVisitMinutes ?? 45),
		workdayStart: schedule.workdayStart ?? "09:00",
		workdayEnd: schedule.workdayEnd ?? "18:00",
		workingDays: normalizeWorkingDaysDraft(schedule.workingDays),
		appointmentBufferMinutes: String(schedule.appointmentBufferMinutes ?? 10),
		egiszEnabled: profile.egiszEnabled ?? false,
		egiszAutonomousMode: profile.egiszAutonomousMode ?? !(profile.egiszEnabled ?? false),
		...(profile.mode !== undefined ? { mode: profile.mode } : {}),
	};
}

export function nullableClinicDraftValue(value: string): string | null {
	const trimmed = value.trim();
	return trimmed ? trimmed : null;
}

function safeProfileString(value: unknown): string {
	return typeof value === "string" ? value : "";
}

export function patientAdministrativeProfileDraftFromPatient(
	patient: Patient | null,
): PatientAdministrativeProfileDraft {
	const profile = patient?.administrativeProfile;
	const loyaltyTier = profile?.loyaltyTier;
	return {
		identityDocument: safeProfileString(profile?.identityDocument),
		identityDocumentType: safeProfileString(profile?.identityDocumentType),
		taxpayerInn: safeProfileString(profile?.taxpayerInn),
		registrationAddress: safeProfileString(profile?.registrationAddress),
		residentialAddress: safeProfileString(profile?.residentialAddress),
		insurancePolicyNumber: safeProfileString(profile?.insurancePolicyNumber),
		snils: safeProfileString(profile?.snils),
		legalRepresentativeFullName: safeProfileString(profile?.legalRepresentativeFullName),
		legalRepresentativeRelationship: safeProfileString(profile?.legalRepresentativeRelationship),
		legalRepresentativeIdentityDocument: safeProfileString(profile?.legalRepresentativeIdentityDocument),
		legalRepresentativePhone: safeProfileString(profile?.legalRepresentativePhone),
		preferredDocumentRecipient: safeProfileString(profile?.preferredDocumentRecipient),
		preferredAppointmentWeekdays: normalizeOptionalWorkingDaysDraft(
			Array.isArray(profile?.preferredAppointmentWeekdays) ? profile.preferredAppointmentWeekdays : [],
		),
		preferredAppointmentStart: safeProfileString(profile?.preferredAppointmentStart),
		preferredAppointmentEnd: safeProfileString(profile?.preferredAppointmentEnd),
		preferredAppointmentNote: safeProfileString(profile?.preferredAppointmentNote),
		dataProcessingBasisNote: safeProfileString(profile?.dataProcessingBasisNote),
		orthodonticProgress: safeProfileString(profile?.orthodonticProgress),
		loyaltyTier:
			loyaltyTier === "silver" ||
			loyaltyTier === "gold" ||
			loyaltyTier === "platinum" ||
			loyaltyTier === "standard"
				? loyaltyTier
				: "standard",
		curatorId: safeProfileString(profile?.curatorId),
		curatorFullName: safeProfileString(profile?.curatorFullName),
		curatorAssignedAt: safeProfileString(profile?.curatorAssignedAt),
		curatorFunnelStage: safeProfileString(profile?.curatorFunnelStage),
		curatorCommissionPercent:
			typeof profile?.curatorCommissionPercent === "number"
				? String(profile.curatorCommissionPercent)
				: safeProfileString(profile?.curatorCommissionPercent),
		curatorNextContactDate: safeProfileString(profile?.curatorNextContactDate),
		curatorNotes: safeProfileString(profile?.curatorNotes),
		isAnonymous: profile?.isAnonymous === true,
		anonymousCode: typeof profile?.anonymousCode === "string" ? profile.anonymousCode : null,
		gender: safeProfileString(profile?.gender),
		insuranceContractId: safeProfileString(profile?.insuranceContractId),
		utmSource: safeProfileString(profile?.utmSource),
		utmMedium: safeProfileString(profile?.utmMedium),
		utmCampaign: safeProfileString(profile?.utmCampaign),
		dmsInsuranceCompany: safeProfileString(profile?.dmsInsuranceCompany),
		dmsPolicyNumber: safeProfileString(profile?.dmsPolicyNumber),
		dmsGuaranteeLetterNumber: safeProfileString(profile?.dmsGuaranteeLetterNumber),
		dmsCoverageLimitKopecks:
			typeof profile?.dmsCoverageLimitKopecks === "number"
				? profile.dmsCoverageLimitKopecks
				: null,
		leadSource: safeProfileString(profile?.leadSource),
		advertisingSource: safeProfileString(profile?.advertisingSource),
		telegramUserId: typeof profile?.telegramUserId === "string" ? profile.telegramUserId : null,
		telegramUsername: typeof profile?.telegramUsername === "string" ? profile.telegramUsername : null,
		familyRelation: safeProfileString(profile?.familyRelation),
		legacyExternalId: safeProfileString(profile?.legacyExternalId),
		legacyCardNumber: safeProfileString(profile?.legacyCardNumber),
		legacyMetadata:
			profile?.legacyMetadata && typeof profile.legacyMetadata === "object" && !Array.isArray(profile.legacyMetadata)
				? Object.fromEntries(
						Object.entries(profile.legacyMetadata).filter(
							(entry): entry is [string, string] => typeof entry[1] === "string",
						),
					)
				: null,
		discountPercent:
			typeof profile?.discountPercent === "number" ? profile.discountPercent : null,
		referralSource: safeProfileString(profile?.referralSource),
		allergies: safeProfileString(profile?.allergies),
		chronicConditions: safeProfileString(profile?.chronicConditions),
		needsProfileCompletion: profile?.needsProfileCompletion ?? null,
		...(profile?.preferredLocale !== undefined
			? { preferredLocale: profile.preferredLocale }
			: {}),
	};
}



export function patientAdministrativeProfileTimeWarning(
	draft: PatientAdministrativeProfileDraft,
): string | null {
	if (draft.preferredAppointmentStart && !draft.preferredAppointmentEnd) {
		return "Укажите конец удобного времени приема или очистите начало.";
	}
	if (!draft.preferredAppointmentStart && draft.preferredAppointmentEnd) {
		return "Укажите начало удобного времени приема или очистите конец.";
	}
	if (
		draft.preferredAppointmentStart &&
		draft.preferredAppointmentEnd &&
		draft.preferredAppointmentEnd <= draft.preferredAppointmentStart
	) {
		return "Конец удобного времени приема должен быть позже начала.";
	}
	return null;
}

export function buildPatientAdministrativeProfilePayload(
	draft: PatientAdministrativeProfileDraft,
): UpdatePatientAdministrativeProfileInput {
	const rawStart = nullablePatientDraftValue(draft.preferredAppointmentStart);
	const rawEnd = nullablePatientDraftValue(draft.preferredAppointmentEnd);
	let preferredAppointmentStart: string | null = rawStart;
	let preferredAppointmentEnd: string | null = rawEnd;
	if (
		(rawStart && !rawEnd) ||
		(!rawStart && rawEnd) ||
		(rawStart && rawEnd && rawEnd <= rawStart)
	) {
		preferredAppointmentStart = null;
		preferredAppointmentEnd = null;
	}

	const rawInn = nullablePatientDraftValue(draft.taxpayerInn);
	// По 54-ФЗ и Mandate 8e: если ИНН физлица указан не по формату 10/12 цифр, санируем в null чтобы не блокировать сохранение паспорта и СНИЛС
	const taxpayerInn =
		rawInn && /^\d{10}$|^\d{12}$/.test(rawInn) ? rawInn : null;

	const repFullName = nullablePatientDraftValue(draft.legalRepresentativeFullName);
	const repRel = nullablePatientDraftValue(draft.legalRepresentativeRelationship);
	// МАНДАТЫ 8e, 8n: Если представитель заполнен лишь частично (например, нажат чип родства без ФИО),
	// санируем в null чтобы бэкенд не возвращал 400 и не блокировал сохранение паспорта и СНИЛС пациента.
	const hasCompleteRepresentative = Boolean(repFullName && repRel);
	const legalRepresentativeFullName = hasCompleteRepresentative ? repFullName : null;
	const legalRepresentativeRelationship = hasCompleteRepresentative ? repRel : null;
	const legalRepresentativeIdentityDocument = hasCompleteRepresentative
		? nullablePatientDraftValue(draft.legalRepresentativeIdentityDocument)
		: null;
	const legalRepresentativePhone = hasCompleteRepresentative
		? nullablePatientDraftValue(draft.legalRepresentativePhone)
		: null;

	let preferredDocumentRecipient = nullablePatientDraftValue(
		draft.preferredDocumentRecipient,
	);
	if (
		!hasCompleteRepresentative &&
		preferredDocumentRecipient &&
		/представител|опекун|родител|довер/i.test(preferredDocumentRecipient)
	) {
		preferredDocumentRecipient = null;
	}

	const rawIdentityDocType = nullablePatientDraftValue(
		draft.identityDocumentType,
	);
	const identityDocumentType = rawIdentityDocType
		? mapUiDocTypeToFnsCode(rawIdentityDocType)
		: null;

	return {
		identityDocument: nullablePatientDraftValue(draft.identityDocument),
		...(draft.identityDocumentType !== undefined
			? { identityDocumentType }
			: {}),
		taxpayerInn,
		registrationAddress: nullablePatientDraftValue(draft.registrationAddress),
		residentialAddress: nullablePatientDraftValue(draft.residentialAddress),
		insurancePolicyNumber: nullablePatientDraftValue(
			draft.insurancePolicyNumber,
		),
		snils: nullablePatientDraftValue(draft.snils),
		legalRepresentativeFullName,
		legalRepresentativeRelationship,
		legalRepresentativeIdentityDocument,
		legalRepresentativePhone,
		preferredDocumentRecipient,
		preferredAppointmentWeekdays: draft.preferredAppointmentWeekdays,
		preferredAppointmentStart,
		preferredAppointmentEnd,
		preferredAppointmentNote: nullablePatientDraftValue(
			draft.preferredAppointmentNote,
		),
		dataProcessingBasisNote: nullablePatientDraftValue(
			draft.dataProcessingBasisNote,
		),
		orthodonticProgress: nullablePatientDraftValue(draft.orthodonticProgress),
		loyaltyTier:
			draft.loyaltyTier === "silver" || draft.loyaltyTier === "gold" || draft.loyaltyTier === "platinum" || draft.loyaltyTier === "standard"
				? draft.loyaltyTier
				: "standard",
		gender:
			draft.gender === "male" || draft.gender === "female" || draft.gender === "other"
				? draft.gender
				: null,
		isAnonymous: draft.isAnonymous === true,
		anonymousCode: draft.isAnonymous === true ? nullablePatientDraftValue(draft.anonymousCode ?? "") : null,
		leadSource: nullablePatientDraftValue(draft.leadSource),
		advertisingSource: nullablePatientDraftValue(draft.advertisingSource),
		telegramUserId: nullablePatientDraftValue(draft.telegramUserId),
		telegramUsername: nullablePatientDraftValue(draft.telegramUsername),
		insuranceContractId: (() => {
			const raw = nullablePatientDraftValue(draft.insuranceContractId);
			return raw && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw) ? raw : null;
		})(),
		...(draft.preferredLocale !== undefined
			? { preferredLocale: draft.preferredLocale }
			: {}),
	};
}

export function patientAdministrativeProfileDraftSignature(
	draft: PatientAdministrativeProfileDraft,
): string {
	return JSON.stringify(buildPatientAdministrativeProfilePayload(draft));
}

export function patientAdministrativeProfileDraftIssue(
	draft: PatientAdministrativeProfileDraft,
): string | null {
	// МАНДАТ 8e, 8n: Валидация формата ИНН и окон приема не должна блокировать сохранение паспорта и СНИЛС.
	// Они санируются в null в payload автоматически, обеспечивая полную автономию сохранения данных пациента.
	return null;
}

export function buildClinicProfileUpdatePayload(
	draft: ClinicProfileDraft,
): UpdateClinicProfileInput {
	const defaultVisitMinutes = Number.parseInt(draft.defaultVisitMinutes, 10);
	const appointmentBufferMinutes = Number.parseInt(
		draft.appointmentBufferMinutes,
		10,
	);
	const rawInn = nullableClinicDraftValue(draft.inn);
	const inn = rawInn && /^\d{10}$|^\d{12}$/.test(rawInn) ? rawInn : null;

	const rawKpp = nullableClinicDraftValue(draft.kpp);
	const kpp = rawKpp && /^\d{9}$/.test(rawKpp) ? rawKpp : null;

	const rawOgrn = nullableClinicDraftValue(draft.ogrn);
	const ogrn = rawOgrn && /^\d{13}$|^\d{15}$/.test(rawOgrn) ? rawOgrn : null;

	const rawEmail = nullableClinicDraftValue(draft.email);
	const email =
		rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null;

	return {
		clinicName: draft.clinicName.trim(),
		legalName: nullableClinicDraftValue(draft.legalName),
		inn,
		kpp,
		ogrn,
		address: nullableClinicDraftValue(draft.address),
		phone: nullableClinicDraftValue(draft.phone),
		email,
		website: nullableClinicDraftValue(draft.website),
		medicalLicenseNumber: nullableClinicDraftValue(draft.medicalLicenseNumber),
		medicalLicenseIssuedAt: nullableClinicDraftValue(
			draft.medicalLicenseIssuedAt,
		),
		medicalLicenseIssuer: nullableClinicDraftValue(draft.medicalLicenseIssuer),
		bankDetails: nullableClinicDraftValue(draft.bankDetails),
		signatoryName: nullableClinicDraftValue(draft.signatoryName),
		signatoryTitle: nullableClinicDraftValue(draft.signatoryTitle),
		timezone: draft.timezone.trim() || DEFAULT_CLINIC_TIMEZONE,
		defaultVisitMinutes: Number.isFinite(defaultVisitMinutes)
			? Math.max(5, Math.min(defaultVisitMinutes, 480))
			: 45,
		scheduleDefaults: {
			workdayStart: normalizeClockTime(draft.workdayStart, "09:00"),
			workdayEnd: normalizeClockTime(draft.workdayEnd, "18:00"),
			workingDays: normalizeWorkingDaysDraft(draft.workingDays),
			appointmentBufferMinutes: Number.isFinite(appointmentBufferMinutes)
				? Math.max(0, Math.min(appointmentBufferMinutes, 180))
				: 10,
		},
		egiszEnabled: draft.egiszEnabled,
		egiszAutonomousMode: draft.egiszAutonomousMode,
	};
}

export function clinicProfileDraftSignature(draft: ClinicProfileDraft): string {
	return JSON.stringify(buildClinicProfileUpdatePayload(draft));
}

export function clinicLegalMissingFields(
	profile?: ClinicProfile | null,
): string[] {
	if (!profile)
		return [
			"Юр. лицо",
			"ИНН",
			"Адрес",
			"Телефон",
			"Номер лицензии",
			"Дата лицензии",
			"Кем выдана лицензия",
		];

	const required: Array<[string, string | null | undefined]> = [
		["Юр. лицо", profile.legalName],
		["ИНН", profile.inn],
		["Адрес", profile.address],
		["Телефон", profile.phone],
		["Номер лицензии", profile.medicalLicenseNumber],
		["Дата лицензии", profile.medicalLicenseIssuedAt],
		["Кем выдана лицензия", profile.medicalLicenseIssuer],
	];
	return required.filter(([, value]) => !value?.trim()).map(([label]) => label);
}

export function clinicLegalReadinessPercent(
	profile?: ClinicProfile | null,
): number {
	const missing = clinicLegalMissingFields(profile).length;
	return Math.round(((7 - missing) / 7) * 100);
}

export const roleFocusOrder: StaffRole[] = [
	"doctor",
	"administrator",
	"assistant",
	"manager",
	"owner",
];

export type StaffScheduleDraft = {
	start: string;
	end: string;
	workingDays: number[];
	perDay: StaffWorkingHours;
};

export function normalizeWorkingDaysDraft(
	value: readonly number[] | undefined,
): number[] {
	// БЫЛО: пустой массив приравнивался к "не задано" и подменялся на Пн–Пт.
	// Администратор снимал все галочки, чтобы отправить врача в отпуск или вывести
	// кресло из строя, — галочки возвращались на Пн–Пт и сохранялись в базу.
	// Отсутствующий врач оставался доступным для записи.
	// Теперь Пн–Пт подставляются только когда значение вообще не задано.
	if (value === undefined || value === null) return [...defaultWorkingDays];
	return Array.from(
		new Set(
			value.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
		),
	).sort((left, right) => left - right);
}

export const defaultWorkingDays = [1, 2, 3, 4, 5];

export type ClinicProfileDraft = {
	clinicName: string;
	legalName: string;
	inn: string;
	kpp: string;
	ogrn: string;
	address: string;
	phone: string;
	email: string;
	website: string;
	medicalLicenseNumber: string;
	medicalLicenseIssuedAt: string;
	medicalLicenseIssuer: string;
	bankDetails: string;
	signatoryName: string;
	signatoryTitle: string;
	timezone: string;
	defaultVisitMinutes: string;
	workdayStart: string;
	workdayEnd: string;
	workingDays: number[];
	appointmentBufferMinutes: string;
	egiszEnabled: boolean;
	egiszAutonomousMode?: boolean;
	mode?: ClinicProfile["mode"] | undefined;
};

export function normalizeOptionalWorkingDaysDraft(
	value: readonly number[] | undefined,
): number[] {
	return Array.from(
		new Set(
			(value ?? []).filter(
				(day) => Number.isInteger(day) && day >= 0 && day <= 6,
			),
		),
	).sort((left, right) => left - right);
}

export type { PatientAdministrativeProfileDraft } from "../constants/onboardingConstants";

export function nullablePatientDraftValue(
	value: string | undefined | null,
): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed ? trimmed : null;
}
