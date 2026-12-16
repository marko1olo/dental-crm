import {
	clinicLocaleCodeSchema,
	patientAdministrativeProfileBaseSchema,
	type PatientAdministrativeProfile,
} from "@dental/shared";

export type PatientAdministrativeProfilePatch = {
	[K in keyof PatientAdministrativeProfile]?:
		| PatientAdministrativeProfile[K]
		| undefined;
};

function isClockTime(value: unknown): value is string {
	return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function clockToMinutes(value: string): number {
	const [hours = "0", minutes = "0"] = value.split(":");
	return Number.parseInt(hours, 10) * 60 + Number.parseInt(minutes, 10);
}

function normalizeOptionalWeekdays(value: unknown): number[] {
	const rawDays = Array.isArray(value) ? value : [];
	return Array.from(
		new Set(
			rawDays
				.filter(
					(day): day is number => Number.isInteger(day) && day >= 0 && day <= 6,
				)
				.sort((left, right) => left - right),
		),
	);
}

function nullableTrimmed(value: string | null | undefined): string | null {
	const trimmed = value?.trim();
	return trimmed ? trimmed : null;
}

/**
 * Рантайм-валидация curatorPlanStages по Zod-схеме контракта (8be): форма
 * элементов stages не выводится из `typeof === "object"` — чужой JSON уходит
 * в JSONB как есть при слепом касте. Невалидная форма → null, а не garbage.
 */
function normalizeCuratorPlanStages(
	value: PatientAdministrativeProfile["curatorPlanStages"] | undefined,
): PatientAdministrativeProfile["curatorPlanStages"] {
	if (value === undefined || value === null) return null;
	const checked = patientAdministrativeProfileBaseSchema.shape.curatorPlanStages
		.safeParse(value);
	return checked.success ? checked.data : null;
}

export function normalizePatientAdministrativeProfile(
	input: PatientAdministrativeProfilePatch | null | undefined,
): PatientAdministrativeProfile | null {
	const preferredAppointmentStart = isClockTime(
		input?.preferredAppointmentStart,
	)
		? input.preferredAppointmentStart
		: null;
	const requestedPreferredAppointmentEnd = isClockTime(
		input?.preferredAppointmentEnd,
	)
		? input.preferredAppointmentEnd
		: null;
	const preferredAppointmentEnd =
		preferredAppointmentStart &&
		requestedPreferredAppointmentEnd &&
		clockToMinutes(requestedPreferredAppointmentEnd) >
			clockToMinutes(preferredAppointmentStart)
			? requestedPreferredAppointmentEnd
			: null;

	/*
	 * Уровень лояльности. БЫЛО: normalizePatientAdministrativeProfile
	 * собирал profile без loyaltyTier — даже после добавления поля в Zod
	 * schema PUT .../administrative-profile принимал tier, а normalize
	 * молча выбрасывал ключ → JSONB/in-memory без tier, после F5 UI
	 * показывал «стандарт». СТАЛО: whitelist enum + null.
	 */
	const rawTier = input?.loyaltyTier;
	const loyaltyTier =
		rawTier === "standard" ||
		rawTier === "silver" ||
		rawTier === "gold" ||
		rawTier === "platinum"
			? rawTier
			: rawTier === null
				? null
				: null;

	const parsedLocale = clinicLocaleCodeSchema.safeParse(input?.preferredLocale);
	const preferredLocale = parsedLocale.success ? parsedLocale.data : null;

	const profile: PatientAdministrativeProfile = {
		identityDocument: nullableTrimmed(input?.identityDocument),
		taxpayerInn: nullableTrimmed(input?.taxpayerInn),
		registrationAddress: nullableTrimmed(input?.registrationAddress),
		residentialAddress: nullableTrimmed(input?.residentialAddress),
		insurancePolicyNumber: nullableTrimmed(input?.insurancePolicyNumber),
		dmsInsuranceCompany: nullableTrimmed(input?.dmsInsuranceCompany),
		dmsPolicyNumber: nullableTrimmed(input?.dmsPolicyNumber),
		dmsGuaranteeLetterNumber: nullableTrimmed(input?.dmsGuaranteeLetterNumber),
		dmsCoverageLimitKopecks:
			typeof input?.dmsCoverageLimitKopecks === "number"
				? input.dmsCoverageLimitKopecks
				: null,
		// dmsCoverageLimitRub снесён (ROT-030, S54): float-рублёвый двойник рядом с
		// каноничным dmsCoverageLimitKopecks расползался в JSONB без конверсии/сверки.
		snils: nullableTrimmed(input?.snils),
		legalRepresentativeFullName: nullableTrimmed(
			input?.legalRepresentativeFullName,
		),
		legalRepresentativeRelationship: nullableTrimmed(
			input?.legalRepresentativeRelationship,
		),
		legalRepresentativeIdentityDocument: nullableTrimmed(
			input?.legalRepresentativeIdentityDocument,
		),
		legalRepresentativePhone: nullableTrimmed(input?.legalRepresentativePhone),
		preferredDocumentRecipient: nullableTrimmed(
			input?.preferredDocumentRecipient,
		),
		preferredLocale,
		preferredAppointmentWeekdays: normalizeOptionalWeekdays(
			input?.preferredAppointmentWeekdays,
		),
		preferredAppointmentStart,
		preferredAppointmentEnd,
		preferredAppointmentNote: nullableTrimmed(input?.preferredAppointmentNote),
		dataProcessingBasisNote: nullableTrimmed(input?.dataProcessingBasisNote),
		orthodonticProgress:
			typeof input?.orthodonticProgress === "object" && input?.orthodonticProgress !== null
				? input.orthodonticProgress
				: nullableTrimmed(typeof input?.orthodonticProgress === "string" ? input.orthodonticProgress : undefined),
		loyaltyTier,
		curatorId: nullableTrimmed(input?.curatorId),
		curatorFullName: nullableTrimmed(input?.curatorFullName),
		curatorAssignedAt: nullableTrimmed(input?.curatorAssignedAt),
		curatorFunnelStage: input?.curatorFunnelStage ?? null,
		curatorCommissionPercent:
			typeof input?.curatorCommissionPercent === "number"
				? input.curatorCommissionPercent
				: null,
		curatorNotes: nullableTrimmed(input?.curatorNotes),
		curatorNextContactDate: nullableTrimmed(input?.curatorNextContactDate),
		curatorStageUpdatedAt: nullableTrimmed(input?.curatorStageUpdatedAt),
		curatorPlanStages: normalizeCuratorPlanStages(input?.curatorPlanStages),
		isAnonymous: Boolean(input?.isAnonymous),
		anonymousCode: nullableTrimmed(input?.anonymousCode),
		gender: input?.gender ?? null,
		insuranceContractId: nullableTrimmed(input?.insuranceContractId),
		utmSource: nullableTrimmed(input?.utmSource),
		utmMedium: nullableTrimmed(input?.utmMedium),
		utmCampaign: nullableTrimmed(input?.utmCampaign),
		utmContent: nullableTrimmed(input?.utmContent),
		utmTerm: nullableTrimmed(input?.utmTerm),
		leadSource: nullableTrimmed(input?.leadSource),
		telegramUserId: nullableTrimmed(input?.telegramUserId),
		telegramUsername: nullableTrimmed(input?.telegramUsername),
	};

	const hasValue = Object.values(profile).some((value) =>
		Array.isArray(value) ? value.length > 0 : Boolean(value),
	);
	return hasValue ? profile : null;
}
