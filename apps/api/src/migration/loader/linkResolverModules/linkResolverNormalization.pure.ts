import type { MigrationEntityKind } from "@dental/shared";
import type { ExtendedLinkPrefix } from "../batchPipeline.js";
import type { LinkGraphIndexes } from "./linkResolverTypes.js";

export function normalizeLookupText(value: string | null | undefined): string {
	if (!value) return "";
	return value
		.trim()
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/\s+/g, " ");
}

export function normalizeSortedWords(value: string | null | undefined): string {
	if (!value) return "";
	return value
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/[^\p{L}\d\s]/gu, " ")
		.split(/\s+/)
		.filter(Boolean)
		.sort()
		.join(" ");
}

export function normalizeSnilsDigits(value: string | null | undefined): string {
	if (!value) return "";
	const digits = value.replace(/\D/g, "");
	return digits.length === 11 ? digits : "";
}

export function readAdminString(
	profile: unknown,
	key: "legacyExternalId" | "legacyCardNumber",
): string | null {
	if (profile === null || typeof profile !== "object") return null;
	if (!(key in profile)) return null;
	const val = Reflect.get(profile, key);
	return typeof val === "string" && val.trim() ? val.trim() : null;
}

export function lookupLinkWithPrefix(
	map: Map<string, string>,
	rawKey: string,
): string | undefined {
	if (!rawKey) return undefined;
	const direct = map.get(rawKey);
	if (direct) return direct;
	if (!rawKey.startsWith("id:")) {
		return map.get(`id:${rawKey}`);
	}
	return map.get(rawKey.slice(3));
}

export function addUniqueIndex(
	uniqueMap: Map<string, string>,
	ambiguous: Set<string>,
	key: string,
	id: string,
): void {
	if (!key) return;
	if (ambiguous.has(key)) return;
	const existing = uniqueMap.get(key);
	if (existing && existing !== id) {
		uniqueMap.delete(key);
		ambiguous.add(key);
		return;
	}
	uniqueMap.set(key, id);
}

export function createEmptyLinkGraphIndexes(): LinkGraphIndexes {
	return {
		linkByKind: new Map(),
		naturalByKind: new Map(),
		extendedLinks: new Map(),
		patientByLegacyExt: new Map(),
		patientByCard: new Map(),
		patientByPhone: new Map(),
		patientByFioBirth: new Map(),
		patientByUniqueFio: new Map(),
		ambiguousPatientFios: new Set(),
		doctorBySnils: new Map(),
		doctorByPhone: new Map(),
		doctorByEmail: new Map(),
		doctorByUniqueFio: new Map(),
		ambiguousDoctorFios: new Set(),
		clinicByName: new Map(),
		clinicByPhone: new Map(),
		defaultClinicIdValue: null,
		chairByClinicAndName: new Map(),
		chairByUniqueName: new Map(),
		ambiguousChairNames: new Set(),
		serviceByCode: new Map(),
		serviceBy804n: new Map(),
		serviceByUniqueTitle: new Map(),
		ambiguousServiceTitles: new Set(),
		familyGroupByName: new Map(),
		appointmentByPatientStartsAt: new Map(),
		visitByAppointmentId: new Map(),
		planByPatientTitle: new Map(),
		invoiceByPatientVisit: new Map(),
		paymentByMutationId: new Map(),
	};
}

export function getKindMap(
	store: Map<MigrationEntityKind, Map<string, string>>,
	kind: MigrationEntityKind,
): Map<string, string> {
	let map = store.get(kind);
	if (!map) {
		map = new Map<string, string>();
		store.set(kind, map);
	}
	return map;
}

export function getExtendedMap(
	indexes: LinkGraphIndexes,
	prefix: ExtendedLinkPrefix,
): Map<string, string> {
	let map = indexes.extendedLinks.get(prefix);
	if (!map) {
		map = new Map<string, string>();
		indexes.extendedLinks.set(prefix, map);
	}
	return map;
}
