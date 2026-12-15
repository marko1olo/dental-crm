import { normalizePhoneValue } from "../../valueNormalize.js";
import {
	addUniqueIndex,
	getExtendedMap,
	getKindMap,
	normalizeLookupText,
	normalizeSnilsDigits,
	normalizeSortedWords,
} from "./linkResolverNormalization.pure.js";
import type {
	LinkGraphIndexes,
	RegisterChairInput,
	RegisterClinicInput,
	RegisterDoctorInput,
	RegisterFamilyGroupInput,
	RegisterPatientInput,
	RegisterServiceInput,
} from "./linkResolverTypes.js";

export function registerClinicInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterClinicInput,
): void {
	if (!indexes.defaultClinicIdValue) {
		indexes.defaultClinicIdValue = input.id;
	}
	const normName = normalizeLookupText(input.name);
	if (normName) indexes.clinicByName.set(normName, input.id);
	const phone = input.phone
		? (normalizePhoneValue(input.phone).value?.e164 ?? null)
		: null;
	if (phone) indexes.clinicByPhone.set(phone, input.id);
	if (input.externalId?.trim()) {
		getExtendedMap(indexes, "clinic").set(input.externalId.trim(), input.id);
	}
}

export function registerChairInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterChairInput,
): void {
	const normName = normalizeLookupText(input.name);
	if (!normName) return;
	if (input.clinicId) {
		indexes.chairByClinicAndName.set(`${input.clinicId}|${normName}`, input.id);
	}
	addUniqueIndex(
		indexes.chairByUniqueName,
		indexes.ambiguousChairNames,
		normName,
		input.id,
	);
}

export function registerDoctorInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterDoctorInput,
): void {
	if (input.externalId?.trim()) {
		getKindMap(indexes.linkByKind, "doctor").set(
			input.externalId.trim(),
			input.id,
		);
	}
	if (input.naturalKey?.trim()) {
		getKindMap(indexes.naturalByKind, "doctor").set(
			input.naturalKey.trim(),
			input.id,
		);
	}
	const snils = normalizeSnilsDigits(input.snils);
	if (snils) indexes.doctorBySnils.set(snils, input.id);
	const phone = input.phone
		? (normalizePhoneValue(input.phone).value?.e164 ?? null)
		: null;
	if (phone) indexes.doctorByPhone.set(phone, input.id);
	const email = normalizeLookupText(input.email);
	if (email) indexes.doctorByEmail.set(email, input.id);
	const sortedFio = normalizeSortedWords(input.fullName);
	if (sortedFio) {
		addUniqueIndex(
			indexes.doctorByUniqueFio,
			indexes.ambiguousDoctorFios,
			sortedFio,
			input.id,
		);
	}
}

export function registerServiceInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterServiceInput,
): void {
	if (input.externalId?.trim()) {
		getKindMap(indexes.linkByKind, "service").set(
			input.externalId.trim(),
			input.id,
		);
	}
	if (input.naturalKey?.trim()) {
		getKindMap(indexes.naturalByKind, "service").set(
			input.naturalKey.trim(),
			input.id,
		);
	}
	if (input.code?.trim()) {
		indexes.serviceByCode.set(normalizeLookupText(input.code), input.id);
	}
	if (input.order804nCode?.trim()) {
		indexes.serviceBy804n.set(
			normalizeLookupText(input.order804nCode),
			input.id,
		);
	}
	const normTitle = normalizeLookupText(input.title);
	if (normTitle) {
		addUniqueIndex(
			indexes.serviceByUniqueTitle,
			indexes.ambiguousServiceTitles,
			normTitle,
			input.id,
		);
	}
}

export function registerFamilyGroupInIndexes(
	indexes: LinkGraphIndexes,
	input: RegisterFamilyGroupInput,
): void {
	if (input.externalId?.trim()) {
		getExtendedMap(indexes, "family_group").set(
			input.externalId.trim(),
			input.id,
		);
	}
	const n1 = normalizeLookupText(input.name);
	if (n1) indexes.familyGroupByName.set(n1, input.id);
	const n2 = normalizeLookupText(input.groupName);
	if (n2) indexes.familyGroupByName.set(n2, input.id);
}

export function registerPatientInIndexes(
	indexes: LinkGraphIndexes,
	fastExternalIdOnly: boolean,
	input: RegisterPatientInput,
): void {
	if (input.externalId?.trim()) {
		const trimmed = input.externalId.trim();
		getKindMap(indexes.linkByKind, "patient").set(trimmed, input.id);
		if (fastExternalIdOnly) return;
		indexes.patientByLegacyExt.set(trimmed, input.id);
	}
	if (fastExternalIdOnly) return;
	if (input.naturalKey?.trim()) {
		getKindMap(indexes.naturalByKind, "patient").set(
			input.naturalKey.trim(),
			input.id,
		);
	}
	if (input.cardNumber?.trim()) {
		indexes.patientByCard.set(normalizeLookupText(input.cardNumber), input.id);
	}
	const phone = input.phone
		? (normalizePhoneValue(input.phone).value?.e164 ?? null)
		: null;
	if (phone) indexes.patientByPhone.set(phone, input.id);
	const sortedFio = normalizeSortedWords(input.fullName);
	if (sortedFio) {
		if (input.birthDate?.trim()) {
			indexes.patientByFioBirth.set(
				`${sortedFio}|${input.birthDate.trim()}`,
				input.id,
			);
		}
		addUniqueIndex(
			indexes.patientByUniqueFio,
			indexes.ambiguousPatientFios,
			sortedFio,
			input.id,
		);
	}
}
