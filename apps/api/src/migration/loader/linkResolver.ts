/**
 * Многоключевой резолвер ссылок (D-03) между сущностями миграции 10..110.
 * Layer 2: Link Resolver (strictly via `withTenantReadCtx`).
 */

import type { MigrationEntityKind } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	familyGroups,
	migrationEntityLinks,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { normalizePhoneValue } from "../valueNormalize.js";
import {
	type ExtendedLinkPrefix,
	stripLinkPrefix,
} from "./batchPipeline.js";

function normalizeLookupText(value: string | null | undefined): string {
	if (!value) return "";
	return value
		.trim()
		.toLowerCase()
		.replace(/ё/g, "е")
		.replace(/\s+/g, " ");
}

function normalizeSortedWords(value: string | null | undefined): string {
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

function normalizeSnilsDigits(value: string | null | undefined): string {
	if (!value) return "";
	const digits = value.replace(/\D/g, "");
	return digits.length === 11 ? digits : "";
}

function readAdminString(
	profile: unknown,
	key: "legacyExternalId" | "legacyCardNumber",
): string | null {
	if (profile === null || typeof profile !== "object") return null;
	if (!(key in profile)) return null;
	const val = Reflect.get(profile, key);
	return typeof val === "string" && val.trim() ? val.trim() : null;
}

function lookupLinkWithPrefix(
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

function addUniqueIndex(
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

export interface PatientLinkLookupHint {
	ref?: string | null | undefined;
	externalId?: string | null | undefined;
	cardNumber?: string | null | undefined;
	phone?: string | null | undefined;
	fullName?: string | null | undefined;
	birthDate?: string | null | undefined;
}

export interface DoctorLinkLookupHint {
	ref?: string | null | undefined;
	externalId?: string | null | undefined;
	snils?: string | null | undefined;
	phone?: string | null | undefined;
	email?: string | null | undefined;
	fullName?: string | null | undefined;
}

export interface ResolvedPatientMatch {
	id: string;
	matchedBy:
		| "entity_link"
		| "natural_key"
		| "external_id"
		| "card_number"
		| "phone"
		| "fio_birthdate"
		| "unique_fio";
}

export interface ResolvedDoctorMatch {
	id: string;
	matchedBy:
		| "entity_link"
		| "natural_key"
		| "snils"
		| "phone"
		| "email"
		| "unique_fio";
}

export class MigrationLinkResolver {
	private readonly organizationId: string;
	private readonly sourceSystem: string;

	private readonly linkByKind = new Map<
		MigrationEntityKind,
		Map<string, string>
	>();
	private readonly naturalByKind = new Map<
		MigrationEntityKind,
		Map<string, string>
	>();
	private readonly extendedLinks = new Map<
		ExtendedLinkPrefix,
		Map<string, string>
	>();

	private readonly patientByLegacyExt = new Map<string, string>();
	private readonly patientByCard = new Map<string, string>();
	private readonly patientByPhone = new Map<string, string>();
	private readonly patientByFioBirth = new Map<string, string>();
	private readonly patientByUniqueFio = new Map<string, string>();
	private readonly ambiguousPatientFios = new Set<string>();

	private readonly doctorBySnils = new Map<string, string>();
	private readonly doctorByPhone = new Map<string, string>();
	private readonly doctorByEmail = new Map<string, string>();
	private readonly doctorByUniqueFio = new Map<string, string>();
	private readonly ambiguousDoctorFios = new Set<string>();

	private readonly clinicByName = new Map<string, string>();
	private readonly clinicByPhone = new Map<string, string>();
	private defaultClinicIdValue: string | null = null;

	private readonly chairByClinicAndName = new Map<string, string>();
	private readonly chairByUniqueName = new Map<string, string>();
	private readonly ambiguousChairNames = new Set<string>();

	private readonly serviceByCode = new Map<string, string>();
	private readonly serviceBy804n = new Map<string, string>();
	private readonly serviceByUniqueTitle = new Map<string, string>();
	private readonly ambiguousServiceTitles = new Set<string>();

	private readonly familyGroupByName = new Map<string, string>();
	private readonly appointmentByPatientStartsAt = new Map<string, string>();
	private readonly visitByAppointmentId = new Map<string, string>();
	private readonly planByPatientTitle = new Map<string, string>();
	private readonly invoiceByPatientVisit = new Map<string, string>();
	private readonly paymentByMutationId = new Map<string, string>();

	private readonly fastExternalIdOnly: boolean;

	private constructor(
		organizationId: string,
		sourceSystem: string,
		fastExternalIdOnly = false,
	) {
		this.organizationId = organizationId;
		this.sourceSystem = sourceSystem;
		this.fastExternalIdOnly = fastExternalIdOnly;
	}

	static async create(
		organizationId: string,
		sourceSystem: string,
		options?: { fastExternalIdOnly?: boolean | undefined },
	): Promise<MigrationLinkResolver> {
		const resolver = new MigrationLinkResolver(
			organizationId,
			sourceSystem,
			options?.fastExternalIdOnly ?? false,
		);
		await resolver.hydrate();
		return resolver;
	}

	private getKindMap(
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

	private getExtendedMap(prefix: ExtendedLinkPrefix): Map<string, string> {
		let map = this.extendedLinks.get(prefix);
		if (!map) {
			map = new Map<string, string>();
			this.extendedLinks.set(prefix, map);
		}
		return map;
	}

	/** Проверяет в памяти наличие хотя бы одной сохранённой ссылки без запроса к БД. */
	hasAnyEntityLink(
		entityKind: MigrationEntityKind,
		sourceEntityIds: readonly string[],
	): boolean {
		const map = this.linkByKind.get(entityKind);
		if (!map || map.size === 0) return false;
		for (const id of sourceEntityIds) {
			if (map.has(id)) return true;
		}
		return false;
	}

	private async hydrate(): Promise<void> {
		await withTenantReadCtx(this.organizationId, async (tx) => {
			const [
				linkRows,
				clinicRows,
				chairRows,
				userRows,
				serviceRows,
				familyRows,
				patientRows,
				appointmentRows,
				visitRows,
				planRows,
				invoiceRows,
				paymentRows,
			] = await Promise.all([
				tx
					.select({
						entityKind: migrationEntityLinks.entityKind,
						sourceEntityId: migrationEntityLinks.sourceEntityId,
						naturalKey: migrationEntityLinks.naturalKey,
						targetEntityId: migrationEntityLinks.targetEntityId,
					})
					.from(migrationEntityLinks)
					.where(
						and(
							eq(migrationEntityLinks.organizationId, this.organizationId),
							eq(migrationEntityLinks.sourceSystem, this.sourceSystem),
						),
					),
				tx
					.select({
						id: clinics.id,
						name: clinics.name,
						phone: clinics.phone,
					})
					.from(clinics)
					.where(eq(clinics.organizationId, this.organizationId)),
				tx
					.select({
						id: chairs.id,
						clinicId: chairs.clinicId,
						name: chairs.name,
					})
					.from(chairs)
					.where(eq(chairs.organizationId, this.organizationId)),
				tx
					.select({
						id: users.id,
						fullName: users.fullName,
						phone: users.phone,
						email: users.email,
						snils: users.snils,
					})
					.from(users)
					.where(eq(users.organizationId, this.organizationId)),
				tx
					.select({
						id: serviceCatalogItems.id,
						code: serviceCatalogItems.code,
						order804nCode: serviceCatalogItems.order804nCode,
						title: serviceCatalogItems.title,
					})
					.from(serviceCatalogItems)
					.where(eq(serviceCatalogItems.organizationId, this.organizationId)),
				tx
					.select({
						id: familyGroups.id,
						name: familyGroups.name,
						groupName: familyGroups.groupName,
					})
					.from(familyGroups)
					.where(eq(familyGroups.organizationId, this.organizationId)),
				tx
					.select({
						id: patients.id,
						fullName: patients.fullName,
						phone: patients.phone,
						birthDate: patients.birthDate,
						administrativeProfile: patients.administrativeProfile,
					})
					.from(patients)
					.where(eq(patients.organizationId, this.organizationId)),
				tx
					.select({
						id: appointments.id,
						patientId: appointments.patientId,
						startsAt: appointments.startsAt,
					})
					.from(appointments)
					.where(eq(appointments.organizationId, this.organizationId)),
				tx
					.select({
						id: visits.id,
						appointmentId: visits.appointmentId,
					})
					.from(visits)
					.where(eq(visits.organizationId, this.organizationId)),
				tx
					.select({
						id: treatmentPlans.id,
						patientId: treatmentPlans.patientId,
						title: treatmentPlans.title,
					})
					.from(treatmentPlans)
					.where(eq(treatmentPlans.organizationId, this.organizationId)),
				tx
					.select({
						id: patientInvoices.id,
						patientId: patientInvoices.patientId,
						visitId: patientInvoices.visitId,
					})
					.from(patientInvoices)
					.where(eq(patientInvoices.organizationId, this.organizationId)),
				tx
					.select({
						id: payments.id,
						clientMutationId: payments.clientMutationId,
					})
					.from(payments)
					.where(eq(payments.organizationId, this.organizationId)),
			]);

			const extendedPrefixes: ExtendedLinkPrefix[] = [
				"clinic",
				"branch",
				"family_group",
				"invoice",
				"inventory_item",
				"imaging_study",
			];
			for (const row of linkRows) {
				this.getKindMap(this.linkByKind, row.entityKind).set(
					row.sourceEntityId,
					row.targetEntityId,
				);
				if (row.naturalKey) {
					this.getKindMap(this.naturalByKind, row.entityKind).set(
						row.naturalKey,
						row.targetEntityId,
					);
				}
				if (row.entityKind === "unknown") {
					for (const prefix of extendedPrefixes) {
						if (row.sourceEntityId.startsWith(`${prefix}:`)) {
							this.getExtendedMap(prefix).set(
								stripLinkPrefix(prefix, row.sourceEntityId),
								row.targetEntityId,
							);
						}
					}
				}
			}

			if (clinicRows.length === 1 && clinicRows[0]) {
				this.defaultClinicIdValue = clinicRows[0].id;
			}
			for (const c of clinicRows) {
				this.registerClinic({ id: c.id, name: c.name, phone: c.phone });
			}
			for (const ch of chairRows) {
				this.registerChair(ch);
			}
			for (const u of userRows) {
				this.registerDoctor({
					id: u.id,
					fullName: u.fullName,
					phone: u.phone,
					email: u.email,
					snils: u.snils,
				});
			}
			for (const s of serviceRows) {
				this.registerService(s);
			}
			for (const fg of familyRows) {
				this.registerFamilyGroup({
					id: fg.id,
					name: fg.name ?? fg.groupName,
					groupName: fg.groupName,
				});
			}
			for (const p of patientRows) {
				this.registerPatient({
					id: p.id,
					fullName: p.fullName,
					phone: p.phone,
					birthDate: p.birthDate,
					externalId: readAdminString(p.administrativeProfile, "legacyExternalId"),
					cardNumber: readAdminString(p.administrativeProfile, "legacyCardNumber"),
				});
			}
			for (const a of appointmentRows) {
				this.registerAppointment({
					id: a.id,
					patientId: a.patientId,
					startsAt: a.startsAt,
				});
			}
			for (const v of visitRows) {
				if (v.appointmentId) {
					this.visitByAppointmentId.set(v.appointmentId, v.id);
				}
			}
			for (const tp of planRows) {
				this.registerTreatmentPlan({
					id: tp.id,
					patientId: tp.patientId,
					title: tp.title,
				});
			}
			for (const inv of invoiceRows) {
				this.registerInvoice({
					id: inv.id,
					patientId: inv.patientId,
					visitId: inv.visitId,
				});
			}
			for (const pay of paymentRows) {
				if (pay.clientMutationId) {
					this.paymentByMutationId.set(pay.clientMutationId, pay.id);
				}
			}
		});
	}

	getDefaultClinicId(): string | null {
		return this.defaultClinicIdValue;
	}

	registerClinic(input: {
		id: string;
		name: string;
		phone?: string | null | undefined;
		externalId?: string | null | undefined;
	}): void {
		if (!this.defaultClinicIdValue) {
			this.defaultClinicIdValue = input.id;
		}
		const normName = normalizeLookupText(input.name);
		if (normName) this.clinicByName.set(normName, input.id);
		const phone = input.phone
			? (normalizePhoneValue(input.phone).value?.e164 ?? null)
			: null;
		if (phone) this.clinicByPhone.set(phone, input.id);
		if (input.externalId?.trim()) {
			this.getExtendedMap("clinic").set(input.externalId.trim(), input.id);
		}
	}

	registerChair(input: {
		id: string;
		clinicId: string | null;
		name: string;
	}): void {
		const normName = normalizeLookupText(input.name);
		if (!normName) return;
		if (input.clinicId) {
			this.chairByClinicAndName.set(`${input.clinicId}|${normName}`, input.id);
		}
		addUniqueIndex(
			this.chairByUniqueName,
			this.ambiguousChairNames,
			normName,
			input.id,
		);
	}

	registerDoctor(input: {
		id: string;
		fullName: string;
		snils?: string | null | undefined;
		phone?: string | null | undefined;
		email?: string | null | undefined;
		externalId?: string | null | undefined;
		naturalKey?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getKindMap(this.linkByKind, "doctor").set(
				input.externalId.trim(),
				input.id,
			);
		}
		if (input.naturalKey?.trim()) {
			this.getKindMap(this.naturalByKind, "doctor").set(
				input.naturalKey.trim(),
				input.id,
			);
		}
		const snils = normalizeSnilsDigits(input.snils);
		if (snils) this.doctorBySnils.set(snils, input.id);
		const phone = input.phone
			? (normalizePhoneValue(input.phone).value?.e164 ?? null)
			: null;
		if (phone) this.doctorByPhone.set(phone, input.id);
		const email = normalizeLookupText(input.email);
		if (email) this.doctorByEmail.set(email, input.id);
		const sortedFio = normalizeSortedWords(input.fullName);
		if (sortedFio) {
			addUniqueIndex(
				this.doctorByUniqueFio,
				this.ambiguousDoctorFios,
				sortedFio,
				input.id,
			);
		}
	}

	registerService(input: {
		id: string;
		title: string;
		code?: string | null | undefined;
		order804nCode?: string | null | undefined;
		externalId?: string | null | undefined;
		naturalKey?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getKindMap(this.linkByKind, "service").set(
				input.externalId.trim(),
				input.id,
			);
		}
		if (input.naturalKey?.trim()) {
			this.getKindMap(this.naturalByKind, "service").set(
				input.naturalKey.trim(),
				input.id,
			);
		}
		if (input.code?.trim()) {
			this.serviceByCode.set(normalizeLookupText(input.code), input.id);
		}
		if (input.order804nCode?.trim()) {
			this.serviceBy804n.set(
				normalizeLookupText(input.order804nCode),
				input.id,
			);
		}
		const normTitle = normalizeLookupText(input.title);
		if (normTitle) {
			addUniqueIndex(
				this.serviceByUniqueTitle,
				this.ambiguousServiceTitles,
				normTitle,
				input.id,
			);
		}
	}

	registerFamilyGroup(input: {
		id: string;
		name: string;
		groupName?: string | null | undefined;
		externalId?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getExtendedMap("family_group").set(
				input.externalId.trim(),
				input.id,
			);
		}
		const n1 = normalizeLookupText(input.name);
		if (n1) this.familyGroupByName.set(n1, input.id);
		const n2 = normalizeLookupText(input.groupName);
		if (n2) this.familyGroupByName.set(n2, input.id);
	}

	registerPatient(input: {
		id: string;
		fullName: string;
		phone?: string | null | undefined;
		birthDate?: string | null | undefined;
		externalId?: string | null | undefined;
		cardNumber?: string | null | undefined;
		naturalKey?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			const trimmed = input.externalId.trim();
			this.getKindMap(this.linkByKind, "patient").set(trimmed, input.id);
			if (this.fastExternalIdOnly) return;
			this.patientByLegacyExt.set(trimmed, input.id);
		}
		if (this.fastExternalIdOnly) return;
		if (input.naturalKey?.trim()) {
			this.getKindMap(this.naturalByKind, "patient").set(
				input.naturalKey.trim(),
				input.id,
			);
		}
		if (input.cardNumber?.trim()) {
			this.patientByCard.set(
				normalizeLookupText(input.cardNumber),
				input.id,
			);
		}
		const phone = input.phone
			? (normalizePhoneValue(input.phone).value?.e164 ?? null)
			: null;
		if (phone) this.patientByPhone.set(phone, input.id);
		const sortedFio = normalizeSortedWords(input.fullName);
		if (sortedFio) {
			if (input.birthDate?.trim()) {
				this.patientByFioBirth.set(
					`${sortedFio}|${input.birthDate.trim()}`,
					input.id,
				);
			}
			addUniqueIndex(
				this.patientByUniqueFio,
				this.ambiguousPatientFios,
				sortedFio,
				input.id,
			);
		}
	}

	registerAppointment(input: {
		id: string;
		patientId?: string | null | undefined;
		startsAt: Date;
		externalId?: string | null | undefined;
		naturalKey?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getKindMap(this.linkByKind, "appointment").set(
				input.externalId.trim(),
				input.id,
			);
		}
		if (input.naturalKey?.trim()) {
			this.getKindMap(this.naturalByKind, "appointment").set(
				input.naturalKey.trim(),
				input.id,
			);
		}
		if (input.patientId) {
			this.appointmentByPatientStartsAt.set(
				`${input.patientId}|${input.startsAt.toISOString()}`,
				input.id,
			);
		}
	}

	registerVisit(input: {
		id: string;
		appointmentId?: string | null | undefined;
		externalId?: string | null | undefined;
		naturalKey?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getKindMap(this.linkByKind, "visit").set(
				input.externalId.trim(),
				input.id,
			);
		}
		if (this.fastExternalIdOnly) return;
		if (input.naturalKey?.trim()) {
			this.getKindMap(this.naturalByKind, "visit").set(
				input.naturalKey.trim(),
				input.id,
			);
		}
		if (input.appointmentId) {
			this.visitByAppointmentId.set(input.appointmentId, input.id);
		}
	}

	registerTreatmentPlan(input: {
		id: string;
		patientId: string;
		title: string;
		externalId?: string | null | undefined;
		naturalKey?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getKindMap(this.linkByKind, "treatment_plan").set(
				input.externalId.trim(),
				input.id,
			);
		}
		if (input.naturalKey?.trim()) {
			this.getKindMap(this.naturalByKind, "treatment_plan").set(
				input.naturalKey.trim(),
				input.id,
			);
		}
		const titleKey = normalizeLookupText(input.title);
		if (titleKey) {
			this.planByPatientTitle.set(`${input.patientId}|${titleKey}`, input.id);
		}
	}

	registerInvoice(input: {
		id: string;
		patientId?: string | null | undefined;
		visitId?: string | null | undefined;
		externalId?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getExtendedMap("invoice").set(input.externalId.trim(), input.id);
		}
		if (input.patientId && input.visitId) {
			this.invoiceByPatientVisit.set(
				`${input.patientId}|${input.visitId}`,
				input.id,
			);
		}
	}

	registerPayment(input: {
		id: string;
		externalId?: string | null | undefined;
		clientMutationId?: string | null | undefined;
	}): void {
		if (input.externalId?.trim()) {
			this.getKindMap(this.linkByKind, "payment").set(
				input.externalId.trim(),
				input.id,
			);
		}
		if (input.clientMutationId?.trim()) {
			this.paymentByMutationId.set(input.clientMutationId.trim(), input.id);
		}
	}

	/** 5-ключевой каскад поиска пациента (D-03): link -> card -> phone -> (fio+dob) -> unique fio. */
	resolvePatient(hint: PatientLinkLookupHint): ResolvedPatientMatch | null {
		const patientLinks = this.getKindMap(this.linkByKind, "patient");
		const patientNatural = this.getKindMap(this.naturalByKind, "patient");

		const refTrimmed = hint.ref?.trim() ?? "";
		const extTrimmed = hint.externalId?.trim() ?? "";
		const cardTrimmed = hint.cardNumber?.trim() ?? "";

		const extId = lookupLinkWithPrefix(patientLinks, extTrimmed);
		if (extId) return { id: extId, matchedBy: "entity_link" };
		const refId = lookupLinkWithPrefix(patientLinks, refTrimmed);
		if (refId) return { id: refId, matchedBy: "entity_link" };
		const natId = lookupLinkWithPrefix(patientNatural, refTrimmed);
		if (natId) return { id: natId, matchedBy: "natural_key" };
		if (extTrimmed && this.patientByLegacyExt.has(extTrimmed)) {
			const id = this.patientByLegacyExt.get(extTrimmed);
			if (id) return { id, matchedBy: "external_id" };
		}
		if (refTrimmed && this.patientByLegacyExt.has(refTrimmed)) {
			const id = this.patientByLegacyExt.get(refTrimmed);
			if (id) return { id, matchedBy: "external_id" };
		}

		const cardKey = normalizeLookupText(cardTrimmed || refTrimmed);
		if (cardKey && this.patientByCard.has(cardKey)) {
			const id = this.patientByCard.get(cardKey);
			if (id) return { id, matchedBy: "card_number" };
		}

		const phoneCandidate = hint.phone ?? refTrimmed;
		const normalizedPhone = phoneCandidate
			? (normalizePhoneValue(phoneCandidate).value?.e164 ?? null)
			: null;
		if (normalizedPhone && this.patientByPhone.has(normalizedPhone)) {
			const id = this.patientByPhone.get(normalizedPhone);
			if (id) return { id, matchedBy: "phone" };
		}

		const fioSource = hint.fullName?.trim() || refTrimmed;
		const sortedFio = normalizeSortedWords(fioSource);
		if (sortedFio && hint.birthDate?.trim()) {
			const id = this.patientByFioBirth.get(
				`${sortedFio}|${hint.birthDate.trim()}`,
			);
			if (id) return { id, matchedBy: "fio_birthdate" };
		}
		if (sortedFio && this.patientByUniqueFio.has(sortedFio)) {
			const id = this.patientByUniqueFio.get(sortedFio);
			if (id) return { id, matchedBy: "unique_fio" };
		}

		return null;
	}

	resolveDoctor(hint: DoctorLinkLookupHint): ResolvedDoctorMatch | null {
		const doctorLinks = this.getKindMap(this.linkByKind, "doctor");
		const doctorNatural = this.getKindMap(this.naturalByKind, "doctor");

		const refTrimmed = hint.ref?.trim() ?? "";
		const extTrimmed = hint.externalId?.trim() ?? "";

		const extDocId = lookupLinkWithPrefix(doctorLinks, extTrimmed);
		if (extDocId) return { id: extDocId, matchedBy: "entity_link" };
		const refDocId = lookupLinkWithPrefix(doctorLinks, refTrimmed);
		if (refDocId) return { id: refDocId, matchedBy: "entity_link" };
		const natDocId = lookupLinkWithPrefix(doctorNatural, refTrimmed);
		if (natDocId) return { id: natDocId, matchedBy: "natural_key" };

		const snils = normalizeSnilsDigits(hint.snils ?? refTrimmed);
		if (snils && this.doctorBySnils.has(snils)) {
			const id = this.doctorBySnils.get(snils);
			if (id) return { id, matchedBy: "snils" };
		}

		const phoneRaw = hint.phone ?? refTrimmed;
		const phone = phoneRaw
			? (normalizePhoneValue(phoneRaw).value?.e164 ?? null)
			: null;
		if (phone && this.doctorByPhone.has(phone)) {
			const id = this.doctorByPhone.get(phone);
			if (id) return { id, matchedBy: "phone" };
		}

		const email = normalizeLookupText(hint.email ?? refTrimmed);
		if (email && this.doctorByEmail.has(email)) {
			const id = this.doctorByEmail.get(email);
			if (id) return { id, matchedBy: "email" };
		}

		const sortedFio = normalizeSortedWords(hint.fullName ?? refTrimmed);
		if (sortedFio && this.doctorByUniqueFio.has(sortedFio)) {
			const id = this.doctorByUniqueFio.get(sortedFio);
			if (id) return { id, matchedBy: "unique_fio" };
		}
		return null;
	}

	resolveClinicId(ref: string | null | undefined): string | null {
		const trimmed = ref?.trim() ?? "";
		if (!trimmed) return this.defaultClinicIdValue;
		const clinicLinks = this.getExtendedMap("clinic");
		const byExt = clinicLinks.get(trimmed);
		if (byExt) return byExt;
		const branchLinks = this.getExtendedMap("branch");
		const byBranch = branchLinks.get(trimmed);
		if (byBranch) return byBranch;
		const norm = normalizeLookupText(trimmed);
		const byName = this.clinicByName.get(norm);
		if (byName) return byName;
		const phone = normalizePhoneValue(trimmed).value?.e164 ?? null;
		if (phone && this.clinicByPhone.has(phone)) {
			return this.clinicByPhone.get(phone) ?? null;
		}
		return null;
	}

	resolveChairId(
		ref: string | null | undefined,
		clinicId?: string | null | undefined,
	): string | null {
		const norm = normalizeLookupText(ref);
		if (!norm) return null;
		if (clinicId) {
			const scoped = this.chairByClinicAndName.get(`${clinicId}|${norm}`);
			if (scoped) return scoped;
		}
		return this.chairByUniqueName.get(norm) ?? null;
	}

	resolveServiceId(hint: {
		ref?: string | null | undefined;
		code?: string | null | undefined;
		code804n?: string | null | undefined;
		title?: string | null | undefined;
	}): string | null {
		const serviceLinks = this.getKindMap(this.linkByKind, "service");
		const refTrimmed = hint.ref?.trim() ?? "";
		const byLink = lookupLinkWithPrefix(serviceLinks, refTrimmed);
		if (byLink) return byLink;
		const codeKey = normalizeLookupText(hint.code ?? refTrimmed);
		if (codeKey && this.serviceByCode.has(codeKey)) {
			return this.serviceByCode.get(codeKey) ?? null;
		}
		const code804nKey = normalizeLookupText(hint.code804n ?? refTrimmed);
		if (code804nKey && this.serviceBy804n.has(code804nKey)) {
			return this.serviceBy804n.get(code804nKey) ?? null;
		}
		const titleKey = normalizeLookupText(hint.title ?? refTrimmed);
		if (titleKey && this.serviceByUniqueTitle.has(titleKey)) {
			return this.serviceByUniqueTitle.get(titleKey) ?? null;
		}
		return null;
	}

	resolveFamilyGroupId(ref: string | null | undefined): string | null {
		const trimmed = ref?.trim() ?? "";
		if (!trimmed) return null;
		const byExt = this.getExtendedMap("family_group").get(trimmed);
		if (byExt) return byExt;
		return this.familyGroupByName.get(normalizeLookupText(trimmed)) ?? null;
	}

	resolveAppointmentId(hint: {
		ref?: string | null | undefined;
		patientId?: string | null | undefined;
		startsAt?: Date | null | undefined;
	}): string | null {
		const apptLinks = this.getKindMap(this.linkByKind, "appointment");
		const trimmed = hint.ref?.trim() ?? "";
		const byApptLink = lookupLinkWithPrefix(apptLinks, trimmed);
		if (byApptLink) return byApptLink;
		if (hint.patientId && hint.startsAt) {
			return (
				this.appointmentByPatientStartsAt.get(
					`${hint.patientId}|${hint.startsAt.toISOString()}`,
				) ?? null
			);
		}
		return null;
	}

	resolveVisitId(hint: {
		ref?: string | null | undefined;
		appointmentId?: string | null | undefined;
	}): string | null {
		const visitLinks = this.getKindMap(this.linkByKind, "visit");
		const trimmed = hint.ref?.trim() ?? "";
		const byVisitLink = lookupLinkWithPrefix(visitLinks, trimmed);
		if (byVisitLink) return byVisitLink;
		if (hint.appointmentId && this.visitByAppointmentId.has(hint.appointmentId)) {
			return this.visitByAppointmentId.get(hint.appointmentId) ?? null;
		}
		return null;
	}

	resolveTreatmentPlanId(hint: {
		ref?: string | null | undefined;
		patientId?: string | null | undefined;
		title?: string | null | undefined;
	}): string | null {
		const planLinks = this.getKindMap(this.linkByKind, "treatment_plan");
		const trimmed = hint.ref?.trim() ?? "";
		const byPlanLink = lookupLinkWithPrefix(planLinks, trimmed);
		if (byPlanLink) return byPlanLink;
		if (hint.patientId) {
			const titleKey = normalizeLookupText(hint.title ?? trimmed);
			if (titleKey) {
				return (
					this.planByPatientTitle.get(`${hint.patientId}|${titleKey}`) ?? null
				);
			}
		}
		return null;
	}

	resolveInvoiceId(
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
			return this.getExtendedMap("invoice").get(trimmed) ?? null;
		}
		const trimmed = refOrHint.ref?.trim() ?? "";
		if (trimmed) {
			const byExt = this.getExtendedMap("invoice").get(trimmed);
			if (byExt) return byExt;
		}
		if (refOrHint.patientId && refOrHint.visitId) {
			return (
				this.invoiceByPatientVisit.get(
					`${refOrHint.patientId}|${refOrHint.visitId}`,
				) ?? null
			);
		}
		return null;
	}

	resolvePaymentId(hint: {
		ref?: string | null | undefined;
		clientMutationId?: string | null | undefined;
	}): string | null {
		const payLinks = this.getKindMap(this.linkByKind, "payment");
		const trimmed = hint.ref?.trim() ?? "";
		const byPayLink = lookupLinkWithPrefix(payLinks, trimmed);
		if (byPayLink) return byPayLink;
		if (hint.clientMutationId) {
			return this.paymentByMutationId.get(hint.clientMutationId) ?? null;
		}
		return null;
	}

	getExtendedLinkMap(prefix: ExtendedLinkPrefix): Map<string, string> {
		return this.getExtendedMap(prefix);
	}
}
