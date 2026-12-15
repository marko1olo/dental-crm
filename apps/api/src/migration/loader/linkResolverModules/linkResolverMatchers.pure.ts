import { normalizePhoneValue } from "../../valueNormalize.js";
import {
	getExtendedMap,
	getKindMap,
	lookupLinkWithPrefix,
	normalizeLookupText,
	normalizeSnilsDigits,
	normalizeSortedWords,
} from "./linkResolverNormalization.pure.js";
import type {
	DoctorLinkLookupHint,
	LinkGraphIndexes,
	PatientLinkLookupHint,
	ResolvedDoctorMatch,
	ResolvedPatientMatch,
} from "./linkResolverTypes.js";

/** 5-ключевой каскад поиска пациента (D-03): link -> card -> phone -> (fio+dob) -> unique fio. */
export function matchPatientInIndexes(
	indexes: LinkGraphIndexes,
	hint: PatientLinkLookupHint,
): ResolvedPatientMatch | null {
	const patientLinks = getKindMap(indexes.linkByKind, "patient");
	const patientNatural = getKindMap(indexes.naturalByKind, "patient");

	const refTrimmed = hint.ref?.trim() ?? "";
	const extTrimmed = hint.externalId?.trim() ?? "";
	const cardTrimmed = hint.cardNumber?.trim() ?? "";

	const extId = lookupLinkWithPrefix(patientLinks, extTrimmed);
	if (extId) return { id: extId, matchedBy: "entity_link" };
	const refId = lookupLinkWithPrefix(patientLinks, refTrimmed);
	if (refId) return { id: refId, matchedBy: "entity_link" };
	const natId = lookupLinkWithPrefix(patientNatural, refTrimmed);
	if (natId) return { id: natId, matchedBy: "natural_key" };
	if (extTrimmed && indexes.patientByLegacyExt.has(extTrimmed)) {
		const id = indexes.patientByLegacyExt.get(extTrimmed);
		if (id) return { id, matchedBy: "external_id" };
	}
	if (refTrimmed && indexes.patientByLegacyExt.has(refTrimmed)) {
		const id = indexes.patientByLegacyExt.get(refTrimmed);
		if (id) return { id, matchedBy: "external_id" };
	}

	const cardKey = normalizeLookupText(cardTrimmed || refTrimmed);
	if (cardKey && indexes.patientByCard.has(cardKey)) {
		const id = indexes.patientByCard.get(cardKey);
		if (id) return { id, matchedBy: "card_number" };
	}

	const phoneCandidate = hint.phone ?? refTrimmed;
	const normalizedPhone = phoneCandidate
		? (normalizePhoneValue(phoneCandidate).value?.e164 ?? null)
		: null;
	if (normalizedPhone && indexes.patientByPhone.has(normalizedPhone)) {
		const id = indexes.patientByPhone.get(normalizedPhone);
		if (id) return { id, matchedBy: "phone" };
	}

	const fioSource = hint.fullName?.trim() || refTrimmed;
	const sortedFio = normalizeSortedWords(fioSource);
	if (sortedFio && hint.birthDate?.trim()) {
		const id = indexes.patientByFioBirth.get(
			`${sortedFio}|${hint.birthDate.trim()}`,
		);
		if (id) return { id, matchedBy: "fio_birthdate" };
	}
	if (sortedFio && indexes.patientByUniqueFio.has(sortedFio)) {
		const id = indexes.patientByUniqueFio.get(sortedFio);
		if (id) return { id, matchedBy: "unique_fio" };
	}

	return null;
}

/** Многоключевой поиск врача: entity_link -> natural_key -> СНИЛС -> телефон -> email -> уникальное ФИО. */
export function matchDoctorInIndexes(
	indexes: LinkGraphIndexes,
	hint: DoctorLinkLookupHint,
): ResolvedDoctorMatch | null {
	const doctorLinks = getKindMap(indexes.linkByKind, "doctor");
	const doctorNatural = getKindMap(indexes.naturalByKind, "doctor");

	const refTrimmed = hint.ref?.trim() ?? "";
	const extTrimmed = hint.externalId?.trim() ?? "";

	const extDocId = lookupLinkWithPrefix(doctorLinks, extTrimmed);
	if (extDocId) return { id: extDocId, matchedBy: "entity_link" };
	const refDocId = lookupLinkWithPrefix(doctorLinks, refTrimmed);
	if (refDocId) return { id: refDocId, matchedBy: "entity_link" };
	const natDocId = lookupLinkWithPrefix(doctorNatural, refTrimmed);
	if (natDocId) return { id: natDocId, matchedBy: "natural_key" };

	const snils = normalizeSnilsDigits(hint.snils ?? refTrimmed);
	if (snils && indexes.doctorBySnils.has(snils)) {
		const id = indexes.doctorBySnils.get(snils);
		if (id) return { id, matchedBy: "snils" };
	}

	const phoneRaw = hint.phone ?? refTrimmed;
	const phone = phoneRaw
		? (normalizePhoneValue(phoneRaw).value?.e164 ?? null)
		: null;
	if (phone && indexes.doctorByPhone.has(phone)) {
		const id = indexes.doctorByPhone.get(phone);
		if (id) return { id, matchedBy: "phone" };
	}

	const email = normalizeLookupText(hint.email ?? refTrimmed);
	if (email && indexes.doctorByEmail.has(email)) {
		const id = indexes.doctorByEmail.get(email);
		if (id) return { id, matchedBy: "email" };
	}

	const sortedFio = normalizeSortedWords(hint.fullName ?? refTrimmed);
	if (sortedFio && indexes.doctorByUniqueFio.has(sortedFio)) {
		const id = indexes.doctorByUniqueFio.get(sortedFio);
		if (id) return { id, matchedBy: "unique_fio" };
	}
	return null;
}

export function matchClinicIdInIndexes(
	indexes: LinkGraphIndexes,
	ref: string | null | undefined,
): string | null {
	const trimmed = ref?.trim() ?? "";
	if (!trimmed) return indexes.defaultClinicIdValue;
	const byExt = getExtendedMap(indexes, "clinic").get(trimmed);
	if (byExt) return byExt;
	const byBranch = getExtendedMap(indexes, "branch").get(trimmed);
	if (byBranch) return byBranch;
	const norm = normalizeLookupText(trimmed);
	const byName = indexes.clinicByName.get(norm);
	if (byName) return byName;
	const phone = normalizePhoneValue(trimmed).value?.e164 ?? null;
	if (phone && indexes.clinicByPhone.has(phone)) {
		return indexes.clinicByPhone.get(phone) ?? null;
	}
	return null;
}

export function matchChairIdInIndexes(
	indexes: LinkGraphIndexes,
	ref: string | null | undefined,
	clinicId?: string | null | undefined,
): string | null {
	const norm = normalizeLookupText(ref);
	if (!norm) return null;
	if (clinicId) {
		const scoped = indexes.chairByClinicAndName.get(`${clinicId}|${norm}`);
		if (scoped) return scoped;
	}
	return indexes.chairByUniqueName.get(norm) ?? null;
}

export function matchServiceIdInIndexes(
	indexes: LinkGraphIndexes,
	hint: {
		ref?: string | null | undefined;
		code?: string | null | undefined;
		code804n?: string | null | undefined;
		title?: string | null | undefined;
	},
): string | null {
	const serviceLinks = getKindMap(indexes.linkByKind, "service");
	const refTrimmed = hint.ref?.trim() ?? "";
	const byLink = lookupLinkWithPrefix(serviceLinks, refTrimmed);
	if (byLink) return byLink;
	const codeKey = normalizeLookupText(hint.code ?? refTrimmed);
	if (codeKey && indexes.serviceByCode.has(codeKey)) {
		return indexes.serviceByCode.get(codeKey) ?? null;
	}
	const code804nKey = normalizeLookupText(hint.code804n ?? refTrimmed);
	if (code804nKey && indexes.serviceBy804n.has(code804nKey)) {
		return indexes.serviceBy804n.get(code804nKey) ?? null;
	}
	const titleKey = normalizeLookupText(hint.title ?? refTrimmed);
	if (titleKey && indexes.serviceByUniqueTitle.has(titleKey)) {
		return indexes.serviceByUniqueTitle.get(titleKey) ?? null;
	}
	return null;
}

export function matchFamilyGroupIdInIndexes(
	indexes: LinkGraphIndexes,
	ref: string | null | undefined,
): string | null {
	const trimmed = ref?.trim() ?? "";
	if (!trimmed) return null;
	const byExt = getExtendedMap(indexes, "family_group").get(trimmed);
	if (byExt) return byExt;
	return indexes.familyGroupByName.get(normalizeLookupText(trimmed)) ?? null;
}

export function matchAppointmentIdInIndexes(
	indexes: LinkGraphIndexes,
	hint: {
		ref?: string | null | undefined;
		patientId?: string | null | undefined;
		startsAt?: Date | null | undefined;
	},
): string | null {
	const apptLinks = getKindMap(indexes.linkByKind, "appointment");
	const trimmed = hint.ref?.trim() ?? "";
	const byApptLink = lookupLinkWithPrefix(apptLinks, trimmed);
	if (byApptLink) return byApptLink;
	if (hint.patientId && hint.startsAt) {
		return (
			indexes.appointmentByPatientStartsAt.get(
				`${hint.patientId}|${hint.startsAt.toISOString()}`,
			) ?? null
		);
	}
	return null;
}

export function matchVisitIdInIndexes(
	indexes: LinkGraphIndexes,
	hint: {
		ref?: string | null | undefined;
		appointmentId?: string | null | undefined;
	},
): string | null {
	const visitLinks = getKindMap(indexes.linkByKind, "visit");
	const trimmed = hint.ref?.trim() ?? "";
	const byVisitLink = lookupLinkWithPrefix(visitLinks, trimmed);
	if (byVisitLink) return byVisitLink;
	if (hint.appointmentId && indexes.visitByAppointmentId.has(hint.appointmentId)) {
		return indexes.visitByAppointmentId.get(hint.appointmentId) ?? null;
	}
	return null;
}

export function matchTreatmentPlanIdInIndexes(
	indexes: LinkGraphIndexes,
	hint: {
		ref?: string | null | undefined;
		patientId?: string | null | undefined;
		title?: string | null | undefined;
	},
): string | null {
	const planLinks = getKindMap(indexes.linkByKind, "treatment_plan");
	const trimmed = hint.ref?.trim() ?? "";
	const byPlanLink = lookupLinkWithPrefix(planLinks, trimmed);
	if (byPlanLink) return byPlanLink;
	if (hint.patientId) {
		const titleKey = normalizeLookupText(hint.title ?? trimmed);
		if (titleKey) {
			return (
				indexes.planByPatientTitle.get(`${hint.patientId}|${titleKey}`) ?? null
			);
		}
	}
	return null;
}

export function matchInvoiceIdInIndexes(
	indexes: LinkGraphIndexes,
	refOrHint:
		| string
		| null
		| undefined
		| {
				ref?: string | null | undefined;
				patientId?: string | null | undefined;
				visitId?: string | null | undefined;
		  },
): string | null {
	if (typeof refOrHint === "string" || refOrHint == null) {
		const trimmed = refOrHint?.trim() ?? "";
		if (!trimmed) return null;
		return getExtendedMap(indexes, "invoice").get(trimmed) ?? null;
	}
	const trimmed = refOrHint.ref?.trim() ?? "";
	if (trimmed) {
		const byExt = getExtendedMap(indexes, "invoice").get(trimmed);
		if (byExt) return byExt;
	}
	if (refOrHint.patientId && refOrHint.visitId) {
		return (
			indexes.invoiceByPatientVisit.get(
				`${refOrHint.patientId}|${refOrHint.visitId}`,
			) ?? null
		);
	}
	return null;
}

export function matchPaymentIdInIndexes(
	indexes: LinkGraphIndexes,
	hint: {
		ref?: string | null | undefined;
		clientMutationId?: string | null | undefined;
	},
): string | null {
	const payLinks = getKindMap(indexes.linkByKind, "payment");
	const trimmed = hint.ref?.trim() ?? "";
	const byPayLink = lookupLinkWithPrefix(payLinks, trimmed);
	if (byPayLink) return byPayLink;
	if (hint.clientMutationId) {
		return indexes.paymentByMutationId.get(hint.clientMutationId) ?? null;
	}
	return null;
}
